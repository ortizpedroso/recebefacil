// Validação técnica do Asaas em SANDBOX (fase 2 do plano de 23/12/2026).
// Uso (a chave nunca vai para o chat nem para o repositório):
//   ASAAS_SANDBOX_API_KEY=<chave sandbox> npx tsx scripts/validar-asaas-sandbox.ts
// Recusa chave de produção. Não gasta dinheiro real: sandbox é ambiente de teste.
// Passos: conta/carteira, saldo, cliente de teste, saldo semeado, cobrança Pix,
// QR Code, confirmação pela rota própria do sandbox, releitura, reembolso,
// boleto, cartão à vista e parcelado com cartão de teste oficial, e tentativa
// de subconta/split quando o BaaS sandbox estiver ligado. Antecipação e nota
// dependem de habilitação/configuração e ficam no checklist.
import { accountOf, createAsaasClient } from "../lib/asaas";
import { cents } from "../lib/money";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function confirmSandboxPayment(key: string, paymentId: string) {
  const response = await fetch(
    `https://api-sandbox.asaas.com/v3/sandbox/payment/${paymentId}/confirm`,
    {
      method: "POST",
      headers: { access_token: key, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  if (!response.ok) {
    throw new Error(`confirm sandbox ${response.status}: ${await response.text()}`);
  }
}

async function main() {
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
  const today = new Date().toISOString().slice(0, 10);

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

  // O estorno integral exige saldo para cobrir também a taxa que o Asaas
  // reteve. Semear saldo antes evita falso negativo em conta sandbox zerada.
  const seed = await asaas.createPayment({
    customer, billingType: "PIX", valueCents: cents(10000), dueDate: today,
    description: "Saldo sandbox RecebeFacil",
    externalReference: `seed-sandbox:${Date.now()}`, split: [],
  });
  await confirmSandboxPayment(key, seed.id);
  step("saldo semeado", seed.id);

  const reference = `validacao-sandbox:${new Date().toISOString()}`;
  const payment = await asaas.createPayment({
    customer, billingType: "PIX", valueCents: cents(1990), dueDate: today,
    description: "Validação sandbox RecebeFácil (sem valor real)",
    externalReference: reference, split: [],
  });
  step("cobrança Pix criada", `${payment.id} · status ${payment.status}`);

  const qr = await asaas.getPixQrCode(payment.id);
  step("QR Code Pix", qr.payload ? "payload gerado" : "sem payload");

  // receiveInCash marca RECEIVED_IN_CASH e não permite estorno. A rota própria
  // do sandbox confirma como recebimento real simulado (RECEIVED).
  await confirmSandboxPayment(key, payment.id);
  const paid = await asaas.getPayment(payment.id);
  step("confirmação simulada", `status ${paid.status}`);

  const reread = await asaas.getPayment(payment.id);
  step("releitura do pagamento", `status ${reread.status} · líquido ${reread.netCents ?? "não informado"} centavos`);

  let refunded;
  for (let attempt = 1; attempt <= 12; attempt++) {
    try {
      refunded = await asaas.refundPayment(payment.id, "Validação sandbox RecebeFácil");
      break;
    } catch (error) {
      if (attempt === 12) throw error;
      console.log(`aguardando estorno liberar (${attempt}/12)...`);
      await sleep(10000);
    }
  }
  step("reembolso simulado", `status ${refunded?.status}`);


  // Boleto: cria, confirma pela rota sandbox e relê.
  try {
    const boleto = await asaas.createPayment({ customer, billingType: "BOLETO", valueCents: cents(1990), dueDate: today, description: "Validação sandbox boleto", externalReference: `validacao-boleto:${Date.now()}`, split: [] });
    await confirmSandboxPayment(key, boleto.id);
    const paidBoleto = await asaas.getPayment(boleto.id);
    step("boleto sandbox", `${boleto.id} · status ${paidBoleto.status} · líquido ${paidBoleto.netCents ?? "?"} centavos`);
  } catch (e) { console.log(`falha boleto sandbox: ${e instanceof Error ? e.message : e}`); }

  // Cartão à vista e parcelado com cartão de teste oficial do Asaas
  // (docs.asaas.com/docs/testando-pagamento-com-cartão-de-crédito).
  const card = { holderName: "Cliente Teste", number: "4539656048392220", expiryMonth: "12", expiryYear: String(new Date().getFullYear() + 2), ccv: "123" };
  const holder = { name: "Cliente Teste", email: "cliente.teste@example.com", cpfCnpj: "39053344705", postalCode: "01310100", addressNumber: "100", phone: "11999999999" };
  for (const [label, extraBody] of [["cartão à vista", { value: 19.9 }], ["cartão parcelado 3x", { installmentCount: 3, totalValue: 300 }]] as const) {
    try {
      const res = await fetch("https://api-sandbox.asaas.com/v3/payments", { method: "POST", headers: { access_token: key, "Content-Type": "application/json" }, body: JSON.stringify({ customer, billingType: "CREDIT_CARD", dueDate: today, description: `Validação sandbox ${label}`, externalReference: `validacao-cartao:${Date.now()}`, creditCard: card, creditCardHolderInfo: holder, ...extraBody }) });
      const body = await res.json() as { id?: string; status?: string; errors?: unknown };
      if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body.errors ?? body)}`);
      step(label, `${body.id} · status ${body.status}`);
    } catch (e) { console.log(`falha ${label}: ${e instanceof Error ? e.message : e}`); }
  }

  // Subconta + split: só passa se o BaaS sandbox estiver ligado na conta.
  try {
    const stamp = Date.now();
    const res = await fetch("https://api-sandbox.asaas.com/v3/accounts", { method: "POST", headers: { access_token: key, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Loja Teste RecebeFacil", email: `loja.teste.${stamp}@example.com`, loginEmail: `loja.teste.${stamp}@example.com`, cpfCnpj: "39053344705", birthDate: "1990-01-01", mobilePhone: "11999999999", incomeValue: 5000, address: "Avenida Paulista", addressNumber: "1000", province: "Bela Vista", postalCode: "01310100" }) });
    const body = await res.json() as { id?: string; walletId?: string; errors?: unknown };
    if (!res.ok || !body.walletId) throw new Error(`${res.status} ${JSON.stringify(body.errors ?? body)}`);
    step("subconta sandbox", `${body.id} · carteira ${body.walletId.slice(0, 8)}…`);
    const splitPay = await asaas.createPayment({ customer, billingType: "PIX", valueCents: cents(10000), dueDate: today, description: "Validação sandbox split", externalReference: `validacao-split:${Date.now()}`, split: [{ walletId: body.walletId, percentualValue: 90 }] });
    await confirmSandboxPayment(key, splitPay.id);
    const paidSplit = await asaas.getPayment(splitPay.id);
    step("split sandbox", `${splitPay.id} · status ${paidSplit.status} · split ${paidSplit.splitCents ?? "?"} centavos`);
  } catch (e) { console.log(`subconta/split não validado (BaaS sandbox desligado?): ${e instanceof Error ? e.message : e}`); }

  console.log("Validação sandbox concluída. Webhook, split com subconta, antecipação e nota: ver docs/validacao-asaas-sandbox.md.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
