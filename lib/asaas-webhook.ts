import { eq } from "drizzle-orm";
import { z } from "zod";
import { ACCOUNT_STATUS_EVENTS, AsaasError, stageOf, type AsaasClient, type AsaasPayment, type AsaasSubscription } from "./asaas";
import { forgetLink, settleFromAsaas, undoFromAsaas } from "./asaas-settle";
import type { DB } from "./db";
import { logError, logWarning } from "./log";
import { notePlatformEntry } from "./platform-revenue";
import { checkWebhookToken, loadPlatformSettings, platformClientFor } from "./platform-settings";
import { asaasWebhookEvents } from "./schema";
import { processPaymentEmails } from "./payment-email";
import { sendQuoteMails } from "./quote-notify";
import { sendWelcome } from "./welcome";
import { settlePlanPrice } from "./subscription";
import { applyPlatformChargePayment, PLATFORM_CHARGE_PREFIX } from "./platform-billing";
import { subscriptionRoute } from "./subscription-webhook";
import { applyAccountStatusEvent } from "./subaccount";

export const MAX_WEBHOOK_BYTES = 512 * 1024;

// O que cada evento de cobrança faz. As cobranças dos lojistas só reagem a settle, undo e forget. A fatura do plano também lê o overdue.
export type PaymentEffect = "settle" | "undo" | "forget" | "overdue";

export const PAYMENT_EVENTS: Record<string, PaymentEffect> = {
  PAYMENT_RECEIVED: "settle",
  PAYMENT_CONFIRMED: "settle",
  PAYMENT_REFUNDED: "undo",
  PAYMENT_CHARGEBACK_REQUESTED: "undo",
  PAYMENT_CHARGEBACK_DISPUTE: "undo",
  PAYMENT_AWAITING_CHARGEBACK_REVERSAL: "undo",
  PAYMENT_RECEIVED_IN_CASH_UNDONE: "undo",
  PAYMENT_DELETED: "forget",
  PAYMENT_OVERDUE: "overdue",
};

// A assinatura acabou: apagada por quem cancelou ou inativada pelo Asaas.
export const SUBSCRIPTION_EVENTS: readonly string[] = ["SUBSCRIPTION_DELETED", "SUBSCRIPTION_INACTIVATED"];

// A tela do dono mostra esta lista: são os eventos que precisam ser ligados no Asaas.
export const WEBHOOK_EVENTS_TO_ENABLE: string[] = [...Object.keys(PAYMENT_EVENTS), ...SUBSCRIPTION_EVENTS, ...ACCOUNT_STATUS_EVENTS];

export type PaymentContext = {
  kind: "payment";
  db: DB;
  effect: PaymentEffect;
  event: string;
  paymentId: string;
  // Lida de novo no Asaas para settle e undo (e para overdue de fatura do plano). O corpo do webhook nunca decide o que foi pago.
  remote: AsaasPayment | null;
  now: Date;
};

export type SubscriptionContext = {
  kind: "subscription";
  db: DB;
  event: string;
  subscriptionId: string;
  // Nula quando o Asaas já não conhece a assinatura.
  remote: AsaasSubscription | null;
  now: Date;
};

export type WebhookContext = PaymentContext | SubscriptionContext;

// Cada rota cuida de um tipo de cobrança, escolhido pelo começo do externalReference.
export type PaymentRoute = { prefix: string | null; handle(context: WebhookContext): Promise<void> };

export const RESERVED_PREFIXES = ["sub:", PLATFORM_CHARGE_PREFIX];

export const chargeRoute: PaymentRoute = {
  prefix: null,
  async handle(context) {
    if (context.kind !== "payment") return;
    const { db, effect, paymentId, remote, now } = context;
    if (effect === "settle" && remote && stageOf(remote.status) === "paid") await settleFromAsaas(db, remote, now);
    if (effect === "undo" && remote) await undoFromAsaas(db, remote);
    if (effect === "forget") await forgetLink(db, paymentId);
  },
};

const SUBSCRIPTION_PREFIX = "sub:";

// Volta ao preço cheio depois da última mensalidade com desconto. Fica fora da transação: uma falha aqui não desfaz o pagamento, e o agendador tenta de novo.
async function settlePlanPriceQuietly(db: DB, organizationId: string, deps: { fetch?: typeof fetch; now?: Date }) {
  try {
    await settlePlanPrice(db, organizationId, deps);
  } catch (error) {
    logWarning("assinatura.preco", error);
  }
}

async function welcomeQuietly(db: DB, organizationId: string, deps: { now?: Date }) {
  try {
    await sendWelcome(db, organizationId, { now: deps.now });
  } catch (error) {
    logWarning("assinatura.boas_vindas", error);
  }
}

// Cobrança da plataforma ao lojista (créditos, Automação, mínimo): settle libera,
// undo/overdue marcam sem liberar nada. O corpo do webhook nunca decide: remote relido.
export const platformChargeRoute: PaymentRoute = {
  prefix: PLATFORM_CHARGE_PREFIX,
  async handle(context) {
    if (context.kind !== "payment" || !context.remote) return;
    const chargeId = (context.remote.externalReference ?? "").slice(PLATFORM_CHARGE_PREFIX.length);
    if (chargeId) await applyPlatformChargePayment(context.db, chargeId, context.remote, context.now);
  },
};

export const PAYMENT_ROUTES: PaymentRoute[] = [chargeRoute, subscriptionRoute, platformChargeRoute];

export function routeFor(reference: string | null | undefined): PaymentRoute | null {
  const prefixed = PAYMENT_ROUTES.find((route) => route.prefix !== null && (reference ?? "").startsWith(route.prefix));
  if (prefixed) return prefixed;
  if (RESERVED_PREFIXES.some((prefix) => (reference ?? "").startsWith(prefix))) return null;
  return PAYMENT_ROUTES.find((route) => route.prefix === null) ?? null;
}

const bodySchema = z.object({
  id: z.string().min(1).max(200),
  event: z.string().min(1).max(100),
  payment: z.object({ id: z.string().min(1), externalReference: z.string().nullish() }).optional(),
  subscription: z.object({ id: z.string().min(1), externalReference: z.string().nullish() }).optional(),
  // Situação cadastral da subconta (ACCOUNT_STATUS_*): conta dona e situação geral atual.
  account: z.object({ id: z.string().min(1) }).optional(),
  accountStatus: z
    .object({ general: z.string().nullish(), commercialInfo: z.string().nullish(), bankAccountInfo: z.string().nullish(), documentation: z.string().nullish() })
    .optional(),
});

const reply = (status: number, body: Record<string, string>) => Response.json(body, { status });

async function readCapped(request: Request, max: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export type WebhookDeps = { db: DB; fetch?: typeof fetch; now?: Date; quoteMails?: (db: DB) => Promise<unknown>; paymentEmails?: (db: DB) => Promise<unknown> };

const QUOTE_MAIL_WAIT_MS = 4000;

// Quem pagou uma cobrança de orçamento recebe a confirmação já, sem esperar o agendador. O Asaas não espera e-mail: passado o prazo a resposta sai, e o que falhar o agendador tenta de novo.
async function quoteMailsQuietly(db: DB, deps: WebhookDeps) {
  try {
    const wait = new Promise<void>((resolve) => setTimeout(resolve, QUOTE_MAIL_WAIT_MS).unref());
    await Promise.race([(deps.quoteMails ?? ((target: DB) => sendQuoteMails(target, { now: deps.now })))(db), wait]);
  } catch (error) {
    logWarning("orcamento.email", error);
  }
}

// Confirmação do pagamento por e-mail próprio já no webhook; o que não sair
// no prazo continua no outbox e o agendador tenta de novo com espera.
async function paymentEmailsQuietly(db: DB, deps: WebhookDeps) {
  try {
    const wait = new Promise<void>((resolve) => setTimeout(resolve, QUOTE_MAIL_WAIT_MS).unref());
    await Promise.race([(deps.paymentEmails ?? ((target: DB) => processPaymentEmails(target, { now: deps.now })))(db), wait]);
  } catch (error) {
    logWarning("pagamento.email", error);
  }
}

// Ordem de defesa: token (sem ler o corpo), tamanho, formato, duplicidade. O evento só é gravado junto com o efeito dele, na mesma transação.
export async function handleAsaasWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  const { db } = deps;
  const settings = await loadPlatformSettings(db);
  const check = checkWebhookToken(settings, request.headers.get("asaas-access-token") ?? "");
  if (check === "unconfigured") return reply(503, { error: "Webhook não configurado." });
  if (check === "mismatch") return reply(401, { error: "Token inválido." });

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_WEBHOOK_BYTES) return reply(413, { error: "Corpo grande demais." });
  const raw = await readCapped(request, MAX_WEBHOOK_BYTES);
  if (raw === null) return reply(413, { error: "Corpo grande demais." });

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(JSON.parse(raw));
  } catch {
    return reply(400, { error: "Corpo inválido." });
  }

  const effect = PAYMENT_EVENTS[parsed.event];
  const paymentEvent = effect && parsed.payment ? { effect, payment: parsed.payment } : null;
  const subscriptionEvent = SUBSCRIPTION_EVENTS.includes(parsed.event) && parsed.subscription ? { subscription: parsed.subscription } : null;
  const accountEvent = ACCOUNT_STATUS_EVENTS.includes(parsed.event) && parsed.account ? { accountId: parsed.account.id, general: parsed.accountStatus?.general ?? null } : null;
  if (!paymentEvent && !subscriptionEvent && !accountEvent) return reply(200, { status: "ignorado" });

  const [seen] = await db.select({ id: asaasWebhookEvents.id }).from(asaasWebhookEvents).where(eq(asaasWebhookEvents.id, parsed.id));
  if (seen) return reply(200, { status: "duplicado" });

  const now = deps.now ?? new Date();
  try {
    const asaas = (): AsaasClient => platformClientFor(settings, deps.fetch);
    let remotePayment: AsaasPayment | null = null;
    let remoteSubscription: AsaasSubscription | null = null;
    let reference: string | null | undefined;
    if (paymentEvent) {
      const bodyReference = paymentEvent.payment.externalReference;
      // Vencida só importa para a fatura do plano: ler o Asaas a cada cobrança vencida de lojista seria trabalho à toa.
      const reads = paymentEvent.effect === "settle" || paymentEvent.effect === "undo" || (paymentEvent.effect === "overdue" && RESERVED_PREFIXES.some((prefix) => (bodyReference ?? "").startsWith(prefix)));
      if (reads) {
        try {
          remotePayment = await asaas().getPayment(paymentEvent.payment.id);
        } catch (error) {
          if (error instanceof AsaasError && error.kind === "notfound") return reply(200, { status: "ignorado" });
          throw error;
        }
      }
      reference = remotePayment?.externalReference ?? bodyReference;
    } else if (subscriptionEvent) {
      try {
        remoteSubscription = await asaas().getSubscription(subscriptionEvent.subscription.id);
      } catch (error) {
        if (!(error instanceof AsaasError && error.kind === "notfound")) throw error;
      }
      reference = remoteSubscription?.externalReference ?? subscriptionEvent.subscription.externalReference;
    }
    const route = accountEvent ? null : routeFor(reference);
    if (!accountEvent && !route) return reply(200, { status: "ignorado" });
    const outcome = await db.transaction(async (transaction) => {
      const tx = transaction as DB;
      const [inserted] = await tx
        .insert(asaasWebhookEvents)
        .values({ id: parsed.id, event: parsed.event, paymentId: parsed.payment?.id ?? null, receivedAt: now.toISOString(), processedAt: null })
        .onConflictDoNothing()
        .returning({ id: asaasWebhookEvents.id });
      if (!inserted) return "duplicado";
      if (accountEvent) {
        await applyAccountStatusEvent(tx, accountEvent.accountId, parsed.event, accountEvent.general);
      } else if (paymentEvent && route) {
        await route.handle({ kind: "payment", db: tx, effect: paymentEvent.effect, event: parsed.event, paymentId: paymentEvent.payment.id, remote: remotePayment, now });
        if (remotePayment && (paymentEvent.effect === "settle" || paymentEvent.effect === "undo")) await notePlatformEntry(tx, paymentEvent.effect, remotePayment, now);
      } else if (subscriptionEvent && route) {
        await route.handle({ kind: "subscription", db: tx, event: parsed.event, subscriptionId: subscriptionEvent.subscription.id, remote: remoteSubscription, now });
      }
      await tx.update(asaasWebhookEvents).set({ processedAt: new Date().toISOString() }).where(eq(asaasWebhookEvents.id, parsed.id));
      return "ok";
    });
    if (outcome === "ok" && paymentEvent?.effect === "settle" && reference?.startsWith(SUBSCRIPTION_PREFIX)) {
      await settlePlanPriceQuietly(db, reference.slice(SUBSCRIPTION_PREFIX.length), deps);
      await welcomeQuietly(db, reference.slice(SUBSCRIPTION_PREFIX.length), deps);
    }
    if (outcome === "ok" && paymentEvent?.effect === "settle" && route?.prefix === null) {
      await quoteMailsQuietly(db, deps);
      await paymentEmailsQuietly(db, deps);
    }
    return reply(200, { status: outcome });
  } catch (error) {
    // A transação desfeita leva o registro do evento junto, então o Asaas reenvia e o evento é processado do zero.
    await logError(db, null, "webhook.asaas", error);
    return reply(503, { error: "Não foi possível processar agora. Tente de novo." });
  }
}
