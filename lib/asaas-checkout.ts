import { and, eq, isNull } from "drizzle-orm";
import { AsaasError, customerContact, isAsaasUrl, stageOf, type AsaasClient, type AsaasPayment, type SplitShare } from "./asaas";
import { NO_LINK } from "./asaas-link";
import { settleOrDrop } from "./asaas-settle";
import { onlineAllowed } from "./billing";
import { shiftDays, todayIn } from "./dates";
import type { DB } from "./db";
import { documentKind, onlyDigits } from "./documents";
import { DomainError } from "./errors";
import { marginForSale, quoteFees } from "./fees";
import { chargeTitle } from "./labels";
import { collapseLinkSaleToAvista, linkSaleAvistaTotal } from "./ledger";
import { lateCharges } from "./late";
import { logWarning } from "./log";
import { maskDocument } from "./masks";
import { cents } from "./money";
import { isIntegrated, loadPlatformSettings, platformClientFor, type PlatformSettingsRow } from "./platform-settings";
import { activeCourtesy } from "./promotions";
import { assertCardAllowed, assertSaleAllowed } from "./risk";
import { charges, clients, organizations, sales } from "./schema";
import { isOpen } from "./status";

export const PAY_METHODS = ["pix", "boleto", "cartao"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export function isPayMethod(value: unknown): value is PayMethod {
  return (PAY_METHODS as readonly unknown[]).includes(value);
}

// Checkout v1: link de produto aceita Pix, boleto e cartão hospedado, na mesma cobrança e com o mesmo split.
export const LINK_PAY_METHODS: readonly PayMethod[] = ["pix", "boleto", "cartao"];

export function payMethodsFor(link: boolean): readonly PayMethod[] {
  return link ? LINK_PAY_METHODS : PAY_METHODS;
}

export async function isLinkCharge(db: DB, charge: { organizationId: string; saleId: string | null }): Promise<boolean> {
  if (!charge.saleId) return false;
  const [sale] = await db.select({ source: sales.source }).from(sales).where(and(eq(sales.organizationId, charge.organizationId), eq(sales.id, charge.saleId)));
  return sale?.source === "link";
}

// Cartão comum usa UNDEFINED: o pagador escolhe e digita o cartão na página do Asaas, nunca na nossa. No link de produto o cartão é CREDIT_CARD.
function billingOf(method: PayMethod, link: boolean): "PIX" | "BOLETO" | "CREDIT_CARD" | "UNDEFINED" {
  if (method === "pix") return "PIX";
  if (method === "boleto") return "BOLETO";
  return link ? "CREDIT_CARD" : "UNDEFINED";
}
const BOLETO_DAYS = 3;
const MAX_ATTEMPTS = 3;

export class NeedsDocumentError extends DomainError {}

export type CheckoutView =
  | { kind: "pix"; image: string; payload: string; expiresAt: string | null; valueCents: number }
  | { kind: "boleto"; identificationField: string | null; bankSlipUrl: string | null; dueOn: string | null; valueCents: number }
  | { kind: "card"; url: string; valueCents: number }
  | { kind: "paid" };

export type StartPaymentResult = { ok: true; view: CheckoutView } | { ok: false; error: string; needsDocument?: boolean };

export type CheckoutDeps = { fetch?: typeof fetch; now?: Date };

// A conta da plataforma recebe o pagamento, paga a taxa do Asaas e fica com a margem. O lojista recebe em valor fixo
// o que sobra: o valor pago menos a taxa do Asaas e menos a margem (fixo + percentual no cartão), igual ao simulador.
// Cartão parcelado: o valor fixo é o total das parcelas (totalFixedValue), e o Asaas o reparte entre elas.
export function splitFor(walletId: string, input: { grossCents: number; method: PayMethod; installments?: number; marginBp: number; marginFixedCents: number; affiliate?: { walletId: string; commissionBp: number } | null }): SplitShare[] {
  // Parcelado: o acréscimo do comprador já cobre a antecipação, então ela sai da parte do lojista (líquido igual ao à vista).
  const anticipate = input.method === "cartao" && (input.installments ?? 1) > 1;
  const net = quoteFees({ grossCents: input.grossCents, method: input.method, installments: input.installments, anticipate, marginBp: input.marginBp, marginFixedCents: input.marginFixedCents }).netCents;
  const share = (centsValue: number, wallet: string): SplitShare => {
    const value = Number((centsValue / 100).toFixed(2));
    return { walletId: wallet, ...((input.installments ?? 1) > 1 ? { totalFixedValue: value } : { fixedValue: value }) };
  };
  if (!input.affiliate || input.affiliate.commissionBp <= 0) return [share(net, walletId)];
  // Comissão sobre o líquido; lojista fica com o resto. Plataforma fica com a margem fora do split.
  const affiliateCents = Math.floor((net * Math.min(9000, input.affiliate.commissionBp)) / 10000);
  return [share(net - affiliateCents, walletId), share(affiliateCents, input.affiliate.walletId)];
}

async function payerDocument(db: DB, client: typeof clients.$inferSelect, given: string | undefined): Promise<string> {
  if (documentKind(client.document)) return client.document;
  const typed = (given ?? "").trim();
  const kind = documentKind(typed);
  if (!kind) throw new NeedsDocumentError(typed ? "CPF ou CNPJ inválido. Confira os números." : "Informe seu CPF ou CNPJ para gerar o pagamento.");
  const document = maskDocument(typed, kind);
  await db.update(clients).set({ document, kind }).where(eq(clients.id, client.id));
  return document;
}

async function customerOf(db: DB, asaas: AsaasClient, client: typeof clients.$inferSelect, document: string): Promise<string> {
  if (client.asaasCustomerId) return client.asaasCustomerId;
  const id = await asaas.findOrCreateCustomer({ name: client.name, cpfCnpj: onlyDigits(document), ...customerContact(client.email, client.whatsapp || client.phone), silent: true });
  await db.update(clients).set({ asaasCustomerId: id }).where(eq(clients.id, client.id));
  return id;
}

type Verdict = { kind: "paid"; remote: AsaasPayment } | { kind: "reuse"; remote: AsaasPayment } | { kind: "replace" };

// Só uma cobrança PENDING, do mesmo tipo e do mesmo valor de hoje, pode ser reaproveitada. Qualquer outra coisa é trocada.
// valueCents null: cartão parcelado, em que a cobrança remota é a 1ª parcela e o arredondamento do Asaas pode diferir de nós.
async function inspect(asaas: AsaasClient, row: typeof charges.$inferSelect, method: PayMethod, valueCents: number | null, link: boolean): Promise<Verdict> {
  let remote: AsaasPayment;
  try {
    remote = await asaas.getPayment(row.asaasPaymentId ?? "");
  } catch (error) {
    if (error instanceof AsaasError && error.kind === "notfound") return { kind: "replace" };
    throw error;
  }
  if (stageOf(remote.status) === "paid") return { kind: "paid", remote };
  const reusable = remote.status === "PENDING" && !remote.deleted && (valueCents === null || remote.valueCents === valueCents) && remote.billingType === billingOf(method, link);
  return reusable ? { kind: "reuse", remote } : { kind: "replace" };
}

// Apagar uma cobrança que acabou de ser paga falha. Nesse caso o dinheiro entrou e a cobrança local quita em vez de duplicar.
async function discard(db: DB, asaas: AsaasClient, row: typeof charges.$inferSelect, now: Date): Promise<"gone" | "paid"> {
  const id = row.asaasPaymentId ?? "";
  try {
    await asaas.deletePayment(id);
  } catch (error) {
    if (!(error instanceof AsaasError && error.kind === "notfound")) {
      const check = await asaas.getPayment(id).catch(() => null);
      if (check && stageOf(check.status) === "paid") return (await settleOrDrop(db, row.id, check, now)) === "paid" ? "paid" : "gone";
      throw error;
    }
  }
  await db.update(charges).set(NO_LINK).where(eq(charges.id, row.id));
  return "gone";
}

async function present(db: DB, asaas: AsaasClient, rowId: string, method: PayMethod, valueCents: number, dueOn: string | null, now: Date, returnUrl: string | undefined): Promise<CheckoutView> {
  const [row] = await db.select().from(charges).where(eq(charges.id, rowId));
  if (!row?.asaasPaymentId) throw new AsaasError("response", "A cobrança não ficou registrada. Tente de novo.");
  const id = row.asaasPaymentId;
  if (method === "pix") {
    let { asaasPixImage: image, asaasPixPayload: payload, asaasPixExpiresAt: expiresAt } = row;
    const valid = Boolean(image && payload) && (!expiresAt || new Date(expiresAt).getTime() > now.getTime());
    if (!valid) {
      const qr = await asaas.getPixQrCode(id);
      ({ image, payload, expiresAt } = qr);
      await db.update(charges).set({ asaasPixImage: image, asaasPixPayload: payload, asaasPixExpiresAt: expiresAt }).where(eq(charges.id, row.id));
    }
    return { kind: "pix", image: image ?? "", payload: payload ?? "", expiresAt: expiresAt ?? null, valueCents };
  }
  if (method === "boleto") {
    let field = row.asaasIdentificationField;
    if (!field) {
      // A linha digitável pode demorar a existir. Sem ela, o PDF do boleto continua valendo.
      field = await asaas.getIdentificationField(id).catch(() => null);
      if (field) await db.update(charges).set({ asaasIdentificationField: field }).where(eq(charges.id, row.id));
    }
    return { kind: "boleto", identificationField: field, bankSlipUrl: row.asaasBankSlipUrl, dueOn, valueCents };
  }
  if (!row.asaasInvoiceUrl || !isAsaasUrl(row.asaasInvoiceUrl)) throw new AsaasError("response", "O Asaas não devolveu o link de pagamento. Tente de novo.");
  if (returnUrl) await setReturnUrl(asaas, id, returnUrl);
  return { kind: "card", url: row.asaasInvoiceUrl, valueCents };
}

// A volta automática é um conforto. Se o Asaas recusar (domínio fora do cadastro da conta), o cliente paga do mesmo jeito.
export async function setReturnUrl(asaas: AsaasClient, paymentId: string, url: string): Promise<void> {
  try {
    await asaas.setReturnUrl(paymentId, url);
  } catch (error) {
    logWarning("asaas.volta_da_fatura", error);
  }
}

export async function startCheckout(db: DB, input: { chargeId: string; method: PayMethod; document?: string; returnUrl?: string }, deps: CheckoutDeps = {}): Promise<CheckoutView> {
  const now = deps.now ?? new Date();
  const [charge] = await db.select().from(charges).where(eq(charges.id, input.chargeId));
  if (!charge) throw new DomainError("Cobrança não encontrada.");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, charge.organizationId));
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, charge.organizationId), eq(clients.id, charge.clientId)));
  if (!org || !client) throw new DomainError("Cobrança não encontrada.");
  const link = await isLinkCharge(db, charge);
  if (!payMethodsFor(link).includes(input.method)) throw new DomainError("Forma de pagamento não aceita neste link.");
  const settings: PlatformSettingsRow = await loadPlatformSettings(db);
  if (!isIntegrated(org, settings) || !(await onlineAllowed(db, org, charge, now))) throw new DomainError("Este link não aceita pagamento pelo Asaas.");
  if (charge.status === "cancelada") throw new DomainError("Esta cobrança foi cancelada. Não é preciso pagar.");
  if (org.asaasWalletId.toLowerCase() === settings.asaasWalletId.toLowerCase()) throw new DomainError("A conta Asaas desta empresa é a mesma da plataforma. Conecte outra conta em Recebimentos.");

  await assertSaleAllowed(db, org, todayIn(org.timezone, now));
  if (input.method === "cartao") await assertCardAllowed(db, org, todayIn(org.timezone, now));
  const document = await payerDocument(db, client, input.document);
  const asaas = platformClientFor(settings, deps.fetch);
  const today = todayIn(org.timezone, now);
  // O Asaas conta o dia em Brasília: um vencimento de hoje em fuso mais a oeste pode já ser passado lá.
  const asaasToday = [today, todayIn("America/Sao_Paulo", now)].sort().at(-1) ?? today;
  // Empresa em cortesia não paga margem: o lojista recebe o valor pago menos só a taxa do Asaas.
  const courtesy = await activeCourtesy(db, org.id, today);
  let margin = courtesy ? { marginBp: 0, marginFixedCents: 0 } : { marginBp: settings.marginBp, marginFixedCents: settings.marginFixedCents };

  const [linkSale] = link && charge.saleId ? await db.select().from(sales).where(eq(sales.id, charge.saleId)) : [];
  let affiliateSplit: { walletId: string; commissionBp: number } | null = null;
  if (linkSale?.affiliateOrganizationId && linkSale.affiliateCommissionBp > 0) {
    const [affiliateOrg] = await db.select().from(organizations).where(eq(organizations.id, linkSale.affiliateOrganizationId));
    if (affiliateOrg?.asaasWalletId && affiliateOrg.marketplaceStatus === "ativo" && affiliateOrg.asaasWalletId.toLowerCase() !== settings.asaasWalletId.toLowerCase())
      affiliateSplit = { walletId: affiliateOrg.asaasWalletId, commissionBp: linkSale.affiliateCommissionBp };
  }

  if (affiliateSplit && !courtesy) margin = marginForSale(margin, true);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const [row] = await db.select().from(charges).where(eq(charges.id, charge.id));
    if (!row || !isOpen(row)) return { kind: "paid" };
    // Pix é à vista: a venda parcelada do link, sem pagamento nem vínculo com o Asaas, cobra o total numa cobrança só.
    // A conversão da venda só acontece depois que o Asaas aceitou o Pix (ver abaixo), então uma falha dele não mutila a venda.
    const avistaCents = link && input.method !== "cartao" && !row.asaasPaymentId ? await linkSaleAvistaTotal(db, org.id, row.id) : null;
    const open = avistaCents ?? row.amountCents - row.paidCents;
    const late = link ? null : lateCharges(open, row.dueOn, today, org);
    const valueCents = open + (late ? late.fineCents + late.interestCents : 0);
    // Cartão numa venda de link em N parcelas: o Asaas recebe o total e o installmentCount, a partir da 1ª cobrança.
    const cardInstallments = input.method === "cartao" && linkSale && linkSale.mode === "parcelado" && row.number === 1 && row.paidCents === 0 ? linkSale.installmentCount ?? 1 : 1;
    const parceled = cardInstallments > 1;
    const shownCents = parceled ? linkSale?.totalCents ?? valueCents : valueCents;

    if (row.asaasPaymentId) {
      const verdict = await inspect(asaas, row, input.method, parceled ? null : valueCents, link);
      if (verdict.kind === "paid") {
        if ((await settleOrDrop(db, row.id, verdict.remote, now)) === "paid") return { kind: "paid" };
        continue;
      }
      if (verdict.kind === "reuse") return present(db, asaas, row.id, input.method, shownCents, verdict.remote.dueDate, now, input.returnUrl);
      if ((await discard(db, asaas, row, now)) === "paid") {
        const [after] = await db.select().from(charges).where(eq(charges.id, row.id));
        if (after && !isOpen(after)) return { kind: "paid" };
        continue;
      }
    }

    const customer = await customerOf(db, asaas, client, document);
    const created = await asaas.createPayment({
      customer,
      billingType: billingOf(input.method, link),
      valueCents: cents(valueCents),
      ...(parceled ? { installmentCount: cardInstallments, totalValueCents: cents(shownCents) } : {}),
      dueDate: input.method === "pix" ? asaasToday : shiftDays(asaasToday, BOLETO_DAYS),
      description: `${org.tradeName} - ${chargeTitle(row)}`,
      externalReference: row.id,
      split: splitFor(org.asaasWalletId, { grossCents: shownCents, method: input.method, installments: cardInstallments, ...margin, affiliate: affiliateSplit }),
    });
    if (avistaCents !== null) {
      let collapsed = false;
      try {
        collapsed = await collapseLinkSaleToAvista(db, org.id, row.id, input.method === "boleto" ? "Boleto" : "Pix");
      } catch (error) {
        await asaas.deletePayment(created.id).catch(() => undefined);
        throw error;
      }
      if (!collapsed) {
        // Outra aba já converteu a venda: segue para a gravação, que descarta este Pix se perdeu a corrida. Qualquer outro motivo (pagamento, vínculo): desfaz e avisa.
        const [after] = await db.select({ mode: sales.mode }).from(sales).where(eq(sales.id, row.saleId ?? ""));
        if (after?.mode !== "avista") {
          await asaas.deletePayment(created.id).catch(() => undefined);
          throw new DomainError("A venda mudou enquanto o Pix era gerado. Abra o link de novo.");
        }
      }
    }
    // Duas pessoas abrindo o link ao mesmo tempo criam duas cobranças. Só a primeira a gravar fica; a outra é apagada.
    const [claimed] = await db
      .update(charges)
      .set({
        asaasPaymentId: created.id,
        asaasBillingType: created.billingType,
        asaasInvoiceUrl: created.invoiceUrl,
        asaasBankSlipUrl: created.bankSlipUrl,
        asaasIdentificationField: null,
        asaasPixPayload: null,
        asaasPixImage: null,
        asaasPixExpiresAt: null,
        asaasValueCents: created.valueCents,
        asaasSyncedAt: now.toISOString(),
      })
      .where(and(eq(charges.id, row.id), isNull(charges.asaasPaymentId)))
      .returning({ id: charges.id });
    if (!claimed) {
      await asaas.deletePayment(created.id).catch(() => undefined);
      continue;
    }
    return present(db, asaas, row.id, input.method, shownCents, created.dueDate, now, input.returnUrl);
  }
  throw new DomainError("Não foi possível gerar o pagamento agora. Tente de novo em instantes.");
}
