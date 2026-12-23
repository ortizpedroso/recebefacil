// Validação técnica do Asaas em SANDBOX (fase 2 do plano de 23/12/2026).
// Uso (a chave nunca vai para o chat nem para o repositório):
//   ASAAS_SANDBOX_API_KEY=<chave sandbox> npx tsx scripts/validar-asaas-sandbox.ts
// Recusa chave de produção. Não gasta dinheiro real: sandbox é ambiente de teste.
// Passos: conta/carteira, saldo, cliente de teste, cobrança Pix, QR Code,
// confirmação simulada (receiveInCash), leitura do pagamento e reembolso.
// Subconta/KYC, split com lojista real, antecipação e nota fiscal dependem de
// habilitação/configuração e ficam no checklist, não neste script.
import { accountOf, createAsaasClient } from "../lib/asaas";
import { cents } from "../lib/money";

const key = (process.env.ASAAS_SANDBOX_API_KEY ?? "").trim();
if (!key) {
  console.error("Defina ASAAS_SANDBOX_API_KEY com a chave sandbox (ambiente de execução, nunca no chat).");
  process.exit(2);
}
if (key.includes("_prod_")) {
  console.error("Chave de produção recusada: este script é só sandbox.");
  process.exit(2);
}

const asaas = createAsaasClient({ apiKey: key, environment: "sandbox" });
const step = (name: string, detail: string) => console.log(`ok  ${name}: ${detail}`);

const account = await accountOf(asaas);
step("conta/carteira", `${account.name || "(sem nome)"} · carteira ${account.walletId.slice(0, 8)}…`);
const balance = await asaas.getBalance();
step("saldo sandbox", `${balance.balanceCents} centavos`);
const status = await asaas.getAccountStatus();
step("status da conta", status.general);

const customer = await asaas.findOrCreateCustomer({
  name: "Cliente Teste RecebeFacil", cpfCnpj: "39053344705", silent: true,
});
step("cliente de teste", customer);

const reference = `validacao-sandbox:${new Date().toISOString()}`;
const payment = await asaas.createPayment({
  customer, billingType: "PIX", valueCents: cents(1990),
  dueDate: new Date().toISOString().slice(0, 10),
  description: "Validação sandbox RecebeFácil (sem valor real)",
  externalReference: reference, split: [],
});
step("cobrança Pix criada", `${payment.id} · status ${payment.status}`);

const qr = await asaas.getPixQrCode(payment.id);
step("QR Code Pix", qr.payload ? "payload gerado" : "sem payload");

const paid = await asaas.receiveInCash(payment.id, cents(1990), new Date().toISOString().slice(0, 10));
step("confirmação simulada", `status ${paid.status}`);

const reread = await asaas.getPayment(payment.id);
step("releitura do pagamento", `status ${reread.status} · líquido ${reread.netCents ?? "não informado"} centavos`);

const refunded = await asaas.refundPayment(payment.id, "Validação sandbox RecebeFácil");
step("reembolso simulado", `status ${refunded.status}`);

console.log("Validação sandbox concluída. Webhook, split com subconta, antecipação e nota: ver docs/validacao-asaas-sandbox.md.");
