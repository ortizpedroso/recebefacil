import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { planPriceCents, PLAN_CODES, type PlanPrices } from "./billing";
import { formatDateBR, shiftDays } from "./dates";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { discountedCents, type Discount, type Offer } from "./offer";
import { courtesies, platformInvoices, promotions, subscriptions } from "./schema";

export type Courtesy = typeof courtesies.$inferSelect;
export type Promotion = typeof promotions.$inferSelect;

// O Asaas recusa cobrança abaixo de R$ 5,00. A campanha não pode deixar a mensalidade menor que isso.
export const ASAAS_MIN_CENTS = 500;
export const MAX_PERCENT_OFF = 90;

export const courtesyActive = (courtesy: Pick<Courtesy, "endsOn"> | null | undefined, today: string): boolean => Boolean(courtesy) && (!courtesy?.endsOn || today <= courtesy.endsOn);

export async function activeCourtesy(db: DB, organizationId: string, today: string): Promise<Courtesy | null> {
  const [row] = await db.select().from(courtesies).where(eq(courtesies.organizationId, organizationId));
  return row && courtesyActive(row, today) ? row : null;
}

export async function paidInvoiceCount(db: DB, subscriptionId: string): Promise<number> {
  const [row] = await db.select({ total: count() }).from(platformInvoices).where(and(eq(platformInvoices.subscriptionId, subscriptionId), eq(platformInvoices.status, "paga")));
  return Number(row?.total ?? 0);
}

// Cliente novo é a empresa que nunca pagou mensalidade. Fatura estornada conta como paga: ela já foi cliente.
export async function neverPaid(db: DB, organizationId: string): Promise<boolean> {
  const [row] = await db
    .select({ total: count() })
    .from(platformInvoices)
    .where(and(eq(platformInvoices.organizationId, organizationId), inArray(platformInvoices.status, ["paga", "estornada"])));
  return Number(row?.total ?? 0) === 0;
}

const signupsOf = async (db: DB, promotionId: string) => Number((await db.select({ total: count() }).from(subscriptions).where(eq(subscriptions.promotionId, promotionId)))[0]?.total ?? 0);

export type PromotionView = Promotion & { signups: number; spotsLeft: number | null; running: boolean };

async function viewOf(db: DB, promotion: Promotion, today: string): Promise<PromotionView> {
  const signups = await signupsOf(db, promotion.id);
  const spotsLeft = promotion.maxSignups === null ? null : Math.max(0, promotion.maxSignups - signups);
  return { ...promotion, signups, spotsLeft, running: promotion.startsOn <= today && today <= promotion.endsOn };
}

// A campanha em andamento hoje, com vaga sobrando. Só existe uma por vez.
export async function currentPromotion(db: DB, today: string): Promise<PromotionView | null> {
  const [row] = await db.select().from(promotions).where(and(lte(promotions.startsOn, today), gte(promotions.endsOn, today))).orderBy(asc(promotions.startsOn)).limit(1);
  if (!row) return null;
  const view = await viewOf(db, row, today);
  return view.spotsLeft === 0 ? null : view;
}

// Para a tela Plataforma: a campanha de agora e as agendadas.
export async function pendingPromotions(db: DB, today: string): Promise<PromotionView[]> {
  const rows = await db.select().from(promotions).where(gte(promotions.endsOn, today)).orderBy(asc(promotions.startsOn));
  return Promise.all(rows.map((row) => viewOf(db, row, today)));
}

export const promotionOffer = (promotion: PromotionView): Offer => ({
  promotionId: promotion.id,
  name: promotion.name,
  percentOff: promotion.percentOff,
  months: promotion.months,
  endsOn: promotion.endsOn,
  spotsLeft: promotion.spotsLeft,
});

// O desconto que esta empresa leva se contratar agora. Quem já tem desconto gravado e ainda não pagou nada mantém o seu.
export async function offerFor(db: DB, organizationId: string, subscription: Discount | null, today: string): Promise<Offer | null> {
  if (await activeCourtesy(db, organizationId, today)) return null;
  if (!(await neverPaid(db, organizationId))) return null;
  if (subscription && subscription.discountPercent > 0) return { promotionId: null, name: "Seu desconto", percentOff: subscription.discountPercent, months: subscription.discountMonths, endsOn: null, spotsLeft: null };
  const promotion = await currentPromotion(db, today);
  return promotion ? promotionOffer(promotion) : null;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe as datas de início e fim.");

const promotionSchema = z
  .object({
    name: z.string().trim().min(3, "Dê um nome à campanha.").max(60, "Nome muito longo."),
    percentOff: z.coerce.number().int("Use um número inteiro.").min(1, "O desconto vai de 1% a 90%.").max(MAX_PERCENT_OFF, "O desconto vai de 1% a 90%. Para não cobrar nada, use a cortesia."),
    months: z.coerce.number().int("Use um número inteiro.").min(1, "De 1 a 36 mensalidades.").max(36, "De 1 a 36 mensalidades."),
    startsOn: isoDate,
    endsOn: isoDate,
    maxSignups: z.preprocess((value) => (value === "" || value === null || value === undefined ? null : value), z.coerce.number().int("Use um número inteiro.").min(1, "O limite de vagas precisa ser de pelo menos 1.").nullable()),
  })
  .refine((input) => input.endsOn >= input.startsOn, { message: "O fim precisa ser no mesmo dia do início ou depois.", path: ["endsOn"] });

export type PromotionInput = z.infer<typeof promotionSchema>;

export function parsePromotionForm(raw: Record<string, unknown>): PromotionInput {
  const parsed = promotionSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]?.message ?? "Revise os dados da campanha.");
  return parsed.data;
}

export async function createPromotion(db: DB, input: PromotionInput, prices: PlanPrices, today: string, now: Date = new Date()): Promise<string> {
  if (input.endsOn < today) throw new DomainError("A campanha precisa terminar hoje ou depois.");
  for (const code of PLAN_CODES) {
    if (discountedCents(planPriceCents(prices, code), input.percentOff) < ASAAS_MIN_CENTS) throw new DomainError("Com esse desconto a mensalidade fica abaixo de R$ 5,00, o mínimo do Asaas. Use um desconto menor.");
  }
  const clash = (await pendingPromotions(db, today)).find((other) => other.startsOn <= input.endsOn && input.startsOn <= other.endsOn);
  if (clash) throw new DomainError(`Já existe a campanha "${clash.name}" de ${formatDateBR(clash.startsOn)} a ${formatDateBR(clash.endsOn)}. Só uma campanha vale por vez.`);
  const id = randomUUID();
  await db.insert(promotions).values({ id, ...input, createdAt: now.toISOString() });
  return id;
}

// Encerrar não mexe em quem já contratou: o desconto gravado na assinatura continua até acabar.
// Campanha sem nenhuma adesão some; com adesões, fica no histórico terminando ontem.
export async function endPromotion(db: DB, id: string, today: string): Promise<void> {
  const [row] = await db.select().from(promotions).where(eq(promotions.id, id));
  if (!row) throw new DomainError("Campanha não encontrada.");
  if (row.startsOn > today || (await signupsOf(db, id)) === 0) {
    await db.delete(promotions).where(eq(promotions.id, id));
    return;
  }
  const yesterday = shiftDays(today, -1);
  await db.update(promotions).set({ endsOn: yesterday, startsOn: row.startsOn > yesterday ? yesterday : row.startsOn }).where(eq(promotions.id, id));
}
