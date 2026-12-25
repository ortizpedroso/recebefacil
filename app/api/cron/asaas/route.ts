import { reconcileAsaas } from "@/lib/asaas-settle";
import { safeEqual } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { logWarning } from "@/lib/log";
import { healthReport, sendHealthAlerts } from "@/lib/observability";
import { processPaymentEmails } from "@/lib/payment-email";
import { processCartRecovery } from "@/lib/cart-recovery";
import { maintainWhatsAppCredits } from "@/lib/whatsapp-credits";
import { closeMonthlyMinimums } from "@/lib/platform-billing";
import { sendQuoteMails } from "@/lib/quote-notify";
import { processDueRefundRequests } from "@/lib/refund-queue";
import { cronSecret } from "@/lib/secret";
import { discountedSubscriptionOrgs, settlePlanPrice } from "@/lib/subscription";

export const dynamic = "force-dynamic";

// Chamado por um agendador externo (ver o README). O cabeçalho carrega só um resumo do segredo mestre.
export async function POST(request: Request) {
  if (!safeEqual(request.headers.get("x-cron-secret") ?? "", cronSecret())) return Response.json({ error: "Não autorizado." }, { status: 401 });
  const db = await getDb();
  const report = await reconcileAsaas(db, new Date());
  // Mensalidade com desconto que já acabou e não voltou ao preço cheio (webhook perdido ou Asaas fora do ar).
  let repriced = 0;
  for (const organizationId of await discountedSubscriptionOrgs(db)) {
    try {
      if (await settlePlanPrice(db, organizationId)) repriced += 1;
    } catch (error) {
      logWarning("assinatura.preco", error);
    }
  }
  // Confirmação e comprovante dos orçamentos aprovados. Falha aqui não pode derrubar a conciliação.
  let quoteMails = { confirmations: 0, receipts: 0, failed: 0, skipped: 0 };
  try {
    quoteMails = await sendQuoteMails(db);
  } catch (error) {
    logWarning("orcamento.email", error);
  }
  // Confirmações de pagamento por e-mail próprio, consumindo o outbox.
  let paymentEmails = { claimed: 0, done: 0, retried: 0, dead: 0, rounds: 0 };
  try {
    paymentEmails = await processPaymentEmails(db);
  } catch (error) {
    logWarning("pagamento.email", error);
  }
  let cartRecovery = { claimed: 0, done: 0, retried: 0, dead: 0 };
  try { cartRecovery = await processCartRecovery(db); } catch (error) { logWarning("carrinho.recuperacao", error); }
  // Mínimo mensal: fecha a competência anterior, abatendo as taxas do mês.
  let monthlyMinimum = null;
  try { monthlyMinimum = await closeMonthlyMinimums(db); } catch (error) { logWarning("plataforma.minimo", error); }
  let whatsappCredits = { expired: 0, warnings: 0 };
  try { whatsappCredits = await maintainWhatsAppCredits(db); } catch (error) { logWarning("whatsapp.creditos", error); }
  // Mediação de cancelamento: prazo do lojista vencido sem resposta.
  // Arrependimento legal reembolsa e debita; garantia vira mediação com prova.
  let refundMediation = { refunded: 0, mediation: 0, blocked: 0, failed: 0 };
  try { refundMediation = await processDueRefundRequests(db); } catch (error) { logWarning("mediacao.prazos", error); }
  // Observabilidade: fila de mortos, pendente parado e erro repetido viram
  // alerta para humano (log estruturado + webhook opcional), nunca silêncio.
  let health = null;
  try {
    health = await healthReport(db);
    await sendHealthAlerts(health);
  } catch (error) {
    logWarning("observabilidade", error);
  }
  return Response.json({ ...report, repriced, quoteMails, paymentEmails, cartRecovery, monthlyMinimum, whatsappCredits, refundMediation, health });
}
