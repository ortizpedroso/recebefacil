import assert from "node:assert/strict";
import test from "node:test";
import { AsaasError, asaasFeaturesFromEnv, createAsaasClient } from "./asaas";
import { cents } from "./money";

// Fetch de mentira: registra a chamada e devolve a resposta combinada, sem rede.
function fakeFetch(response: unknown, status = 200) {
  const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchFn = (async (input: URL | string, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body ?? null),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return new Response(JSON.stringify(response), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetchFn };
}

const anticipationResponse = {
  id: "ant_1",
  payment: "pay_1",
  installment: null,
  status: "PENDING",
  totalValue: 1000,
  netValue: 970.5,
  fee: 29.5,
  isDocumentationRequired: true,
  denialObservation: null,
};

const invoiceResponse = {
  id: "inv_1",
  status: "SCHEDULED",
  customer: "cus_1",
  payment: "pay_1",
  installment: null,
  type: "NFS-e",
  serviceDescription: "Licenciamento de software",
  observations: "",
  value: 300,
  deductions: 0,
  effectiveDate: "2026-12-28",
  number: null,
  validationCode: null,
  pdfUrl: null,
  xmlUrl: null,
  municipalServiceCode: "1.01",
  municipalServiceName: "Análise e desenvolvimento de sistemas",
  taxes: { retainIss: false, iss: 3 },
};

function client(fetchFn: typeof fetch, features = { anticipation: true, invoice: true }) {
  return createAsaasClient({ apiKey: "test-key", environment: "sandbox", fetch: fetchFn, features });
}

test("antecipação e nota nascem desligadas: sem configuração, nenhuma chamada sai", async () => {
  const fake = fakeFetch(anticipationResponse);
  const off = createAsaasClient({ apiKey: "test-key", environment: "sandbox", fetch: fake.fetchFn });
  await assert.rejects(() => off.simulateAnticipation({ payment: "pay_1" }), (e: unknown) => e instanceof AsaasError && e.kind === "config");
  await assert.rejects(
    () =>
      off.scheduleInvoice({
        payment: "pay_1",
        serviceDescription: "x",
        valueCents: cents(100),
        effectiveDate: "2026-12-28",
        municipalServiceCode: "1.01",
        taxes: { retainIss: false },
      }),
    (e: unknown) => e instanceof AsaasError && e.kind === "config",
  );
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(asaasFeaturesFromEnv({}), { anticipation: false, invoice: false });
  assert.deepEqual(asaasFeaturesFromEnv({ ASAAS_ANTICIPATION_ENABLED: "true", ASAAS_INVOICE_ENABLED: "sim" }), { anticipation: true, invoice: false });
});

test("simular antecipação manda payment e lê líquido, taxa e documentação em centavos", async () => {
  const fake = fakeFetch(anticipationResponse);
  const result = await client(fake.fetchFn).simulateAnticipation({ payment: "pay_1" });
  assert.equal(fake.calls[0].method, "POST");
  assert.match(fake.calls[0].url, /\/anticipations\/simulate$/);
  assert.deepEqual(fake.calls[0].body, { payment: "pay_1" });
  assert.equal(result.totalCents, 100_000);
  assert.equal(result.netCents, 97_050);
  assert.equal(result.feeCents, 2_950);
  assert.equal(result.isDocumentationRequired, true);
});

test("solicitar antecipação de parcelamento manda installment; com documentos vai multipart", async () => {
  const fake = fakeFetch({ ...anticipationResponse, payment: null, installment: "ins_1" });
  const result = await client(fake.fetchFn).requestAnticipation({ installment: "ins_1" });
  assert.match(fake.calls[0].url, /\/anticipations$/);
  assert.deepEqual(fake.calls[0].body, { installment: "ins_1" });
  assert.equal(result.installmentId, "ins_1");

  const withDocs = fakeFetch(anticipationResponse);
  await client(withDocs.fetchFn).requestAnticipation({ payment: "pay_1" }, [{ name: "nota.pdf", type: "application/pdf", bytes: new Uint8Array([1, 2, 3]) }]);
  const form = withDocs.calls[0].body as FormData;
  assert.ok(form instanceof FormData);
  assert.equal(form.get("payment"), "pay_1");
  const document = form.get("documents") as File;
  assert.equal(document.name, "nota.pdf");
  assert.equal(withDocs.calls[0].headers["content-type"], undefined);
});

test("agendar NFS-e manda valor em reais, serviço municipal e taxes; agendada não é emitida", async () => {
  const fake = fakeFetch(invoiceResponse);
  const invoice = await client(fake.fetchFn).scheduleInvoice({
    payment: "pay_1",
    serviceDescription: "Licenciamento de software",
    valueCents: cents(30_000),
    effectiveDate: "2026-12-28",
    municipalServiceCode: "1.01",
    taxes: { retainIss: false, iss: 3 },
  });
  assert.match(fake.calls[0].url, /\/invoices$/);
  assert.deepEqual(fake.calls[0].body, {
    payment: "pay_1",
    serviceDescription: "Licenciamento de software",
    value: 300,
    deductions: 0,
    effectiveDate: "2026-12-28",
    municipalServiceCode: "1.01",
    taxes: { retainIss: false, iss: 3 },
  });
  assert.equal(invoice.status, "SCHEDULED");
  assert.equal(invoice.valueCents, 30_000);
  assert.equal(invoice.pdfUrl, null);
});

test("emitir nota agendada chama authorize e lê o status devolvido", async () => {
  const fake = fakeFetch({ ...invoiceResponse, status: "SYNCHRONIZED" });
  const invoice = await client(fake.fetchFn).authorizeInvoice("inv_1");
  assert.match(fake.calls[0].url, /\/invoices\/inv_1\/authorize$/);
  assert.equal(invoice.status, "SYNCHRONIZED");
});

test("nota sem origem ou com serviço duplicado é recusada antes da rede", async () => {
  const fake = fakeFetch(invoiceResponse);
  const base = { serviceDescription: "x", valueCents: cents(100), effectiveDate: "2026-12-28", taxes: { retainIss: false } };
  await assert.rejects(() => client(fake.fetchFn).scheduleInvoice({ ...base, municipalServiceCode: "1.01" }), /cobrança, um parcelamento ou um cliente/);
  await assert.rejects(
    () => client(fake.fetchFn).scheduleInvoice({ ...base, payment: "pay_1", municipalServiceCode: "1.01", municipalServiceId: 42 }),
    /um dos dois/,
  );
  assert.equal(fake.calls.length, 0);
});
