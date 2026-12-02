import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { DomainError } from "./errors";
import { cityFromAddress, createReceipt, DEFAULT_RECEIPT_TEXT, deleteReceipt, duplicateReceipt, MAX_RECEIPT_TEXT, receiptBody, receiptNumber, renderReceiptText, updateReceipt, valorPorExtenso } from "./recibo-avulso";
import { receipts } from "./schema";
import { migrate } from "./db";
import { sql } from "drizzle-orm";
import { addOrganization, testDatabase } from "./test-support";

test("valorPorExtenso cobre zero, singular e plural", () => {
  assert.equal(valorPorExtenso(0), "zero reais");
  assert.equal(valorPorExtenso(1), "um centavo");
  assert.equal(valorPorExtenso(2), "dois centavos");
  assert.equal(valorPorExtenso(100), "um real");
  assert.equal(valorPorExtenso(101), "um real e um centavo");
  assert.equal(valorPorExtenso(200), "dois reais");
  assert.equal(valorPorExtenso(5000), "cinquenta reais");
  assert.equal(valorPorExtenso(1050), "dez reais e cinquenta centavos");
});

test("valorPorExtenso escreve centenas e dezenas", () => {
  assert.equal(valorPorExtenso(10000), "cem reais");
  assert.equal(valorPorExtenso(10100), "cento e um reais");
  assert.equal(valorPorExtenso(11500), "cento e quinze reais");
  assert.equal(valorPorExtenso(12356), "cento e vinte e três reais e cinquenta e seis centavos");
  assert.equal(valorPorExtenso(99999), "novecentos e noventa e nove reais e noventa e nove centavos");
  assert.equal(valorPorExtenso(1900), "dezenove reais");
});

test("valorPorExtenso escreve milhares", () => {
  assert.equal(valorPorExtenso(100000), "mil reais");
  assert.equal(valorPorExtenso(100100), "mil e um reais");
  assert.equal(valorPorExtenso(110000), "mil e cem reais");
  assert.equal(valorPorExtenso(123456), "mil duzentos e trinta e quatro reais e cinquenta e seis centavos");
  assert.equal(valorPorExtenso(200000), "dois mil reais");
  assert.equal(valorPorExtenso(205000), "dois mil e cinquenta reais");
  assert.equal(valorPorExtenso(250000), "dois mil e quinhentos reais");
  assert.equal(valorPorExtenso(1000000), "dez mil reais");
  assert.equal(valorPorExtenso(12345678), "cento e vinte e três mil quatrocentos e cinquenta e seis reais e setenta e oito centavos");
});

test("valorPorExtenso escreve milhões e bilhões", () => {
  assert.equal(valorPorExtenso(100000000), "um milhão de reais");
  assert.equal(valorPorExtenso(200000000), "dois milhões de reais");
  assert.equal(valorPorExtenso(100010000), "um milhão e cem reais");
  assert.equal(valorPorExtenso(100000100), "um milhão e um reais");
  assert.equal(valorPorExtenso(100100000), "um milhão e mil reais");
  assert.equal(valorPorExtenso(234567800), "dois milhões trezentos e quarenta e cinco mil seiscentos e setenta e oito reais");
  assert.equal(valorPorExtenso(100000000050), "um bilhão de reais e cinquenta centavos");
  assert.equal(valorPorExtenso(250000000000), "dois bilhões e quinhentos milhões de reais");
});

test("valorPorExtenso só com centavos não escreve zero reais", () => {
  assert.equal(valorPorExtenso(56), "cinquenta e seis centavos");
  assert.equal(valorPorExtenso(99), "noventa e nove centavos");
});

test("valorPorExtenso recusa valor inválido", () => {
  assert.throws(() => valorPorExtenso(-1), DomainError);
  assert.throws(() => valorPorExtenso(1.5), DomainError);
  assert.throws(() => valorPorExtenso(Number.NaN), DomainError);
});

test("receiptNumber segue o padrão R- mais 8 caracteres do id", () => {
  assert.equal(receiptNumber("abcd1234-ef56-7890-aaaa-bbbbccccdddd"), "R-ABCD1234");
});

test("createReceipt grava o recibo avulso e devolve o id", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo");
  const id = await createReceipt(db, org, { clientName: "  Ana Souza ", clientDocument: "123.456.789-09", amountCents: 12356, description: " Aula de reforço ", paidOn: "2026-11-30" });
  const [row] = await db.select().from(receipts).where(eq(receipts.id, id));
  assert.equal(row.organizationId, org);
  assert.equal(row.clientName, "Ana Souza");
  assert.equal(row.clientDocument, "123.456.789-09");
  assert.equal(row.amountCents, 12356);
  assert.equal(row.description, "Aula de reforço");
  assert.equal(row.paidOn, "2026-11-30");
  const other = await createReceipt(db, org, { clientName: "Bia", amountCents: 100, description: "Taxa", paidOn: "2026-02-28" });
  assert.notEqual(other, id);
});

test("createReceipt valida os campos obrigatórios", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-invalido");
  const base = { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" };
  const bad = (patch: Partial<typeof base>, message: RegExp) => assert.rejects(() => createReceipt(db, org, { ...base, ...patch }), (error: unknown) => error instanceof DomainError && message.test(error.message));
  await bad({ clientName: "   " }, /nome do cliente/);
  await bad({ amountCents: 0 }, /valor/i);
  await bad({ amountCents: -5 }, /valor/i);
  await bad({ amountCents: 10.5 }, /valor/i);
  await bad({ description: " " }, /refere/);
  await bad({ paidOn: "" }, /data/i);
  await bad({ paidOn: "30/11/2026" }, /data/i);
  await bad({ paidOn: "2026-02-30" }, /data/i);
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.equal(rows.length, 0);
});

test("createReceipt aceita o teto do int4 e recusa acima dele com mensagem de domínio", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-teto");
  const base = { clientName: "Ana", clientDocument: "", description: "Serviço", paidOn: "2026-11-30" };
  await createReceipt(db, org, { ...base, amountCents: 2_147_483_647 });
  await assert.rejects(() => createReceipt(db, org, { ...base, amountCents: 2_147_483_648 }), (error: unknown) => error instanceof DomainError && /alto demais/.test(error.message));
  await assert.rejects(() => updateReceipt(db, org, "nao-existe", { ...base, amountCents: 99_999_999_999_999 }), (error: unknown) => error instanceof DomainError && /alto demais/.test(error.message));
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.deepEqual(rows.map((row) => row.amountCents), [2_147_483_647]);
});

test("createReceipt recusa CPF/CNPJ preenchido e inválido, e aceita os válidos", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-doc");
  const base = { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" };
  const bad = (document: string) => assert.rejects(() => createReceipt(db, org, { ...base, clientDocument: document }), (error: unknown) => error instanceof DomainError && /CPF ou CNPJ inválido/.test(error.message));
  await bad("12");
  await bad("111.111.111-11");
  await createReceipt(db, org, { ...base, clientDocument: "390.533.447-05" });
  await createReceipt(db, org, { ...base, clientDocument: "34.567.890/0001-30" });
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.equal(rows.length, 2);
});

test("createReceipt grava o texto do recibo sem espaços nas pontas", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-texto");
  const base = { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" };
  const withText = await createReceipt(db, org, { ...base, text: "  Declaramos quitação plena.\nObrigado!  " });
  const without = await createReceipt(db, org, base);
  const blank = await createReceipt(db, org, { ...base, text: "   " });
  const [a] = await db.select().from(receipts).where(eq(receipts.id, withText));
  const [b] = await db.select().from(receipts).where(eq(receipts.id, without));
  const [c] = await db.select().from(receipts).where(eq(receipts.id, blank));
  assert.equal(a.text, "Declaramos quitação plena.\nObrigado!");
  assert.equal(b.text, "");
  assert.equal(c.text, "");
});

test("createReceipt aceita o texto no limite e recusa acima dele", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-texto-limite");
  const base = { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" };
  await createReceipt(db, org, { ...base, text: "a".repeat(MAX_RECEIPT_TEXT) });
  await assert.rejects(() => createReceipt(db, org, { ...base, text: "a".repeat(MAX_RECEIPT_TEXT + 1) }), (error: unknown) => error instanceof DomainError && /texto/.test(error.message));
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.equal(rows.length, 1);
});

test("a migração das colunas do recibo roda de novo sem erro e mantém os dados", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-migra");
  const id = await createReceipt(db, org, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30", text: "Quitado." });
  await migrate(async (statement) => {
    await db.execute(sql.raw(statement));
  });
  const [row] = await db.select().from(receipts).where(eq(receipts.id, id));
  assert.equal(row.text, "Quitado.");
});

const sample = { amountCents: 12356, clientName: "Ana Souza", clientDocument: "123.456.789-09", description: "aula de reforço", paidOn: "2026-11-30", city: "Manaus" };

test("renderReceiptText preenche todas as lacunas", () => {
  const text = renderReceiptText("{cidade}, {data}. {cliente} ({documento}) pagou {valor} ({valor_extenso}) por {referente}.", sample);
  assert.match(text, /^Manaus, 30\/11\/2026\. Ana Souza \(123\.456\.789-09\) pagou R\$\s123,56 \(cento e vinte e três reais e cinquenta e seis centavos\) por aula de reforço\.$/);
});

test("renderReceiptText com o template padrão forma um parágrafo corrido", () => {
  const text = renderReceiptText(DEFAULT_RECEIPT_TEXT, sample);
  assert.match(text, /^Recebemos de Ana Souza, CPF\/CNPJ nº 123\.456\.789-09, a importância de R\$\s123,56 \(cento e vinte e três reais e cinquenta e seis centavos\), referente a aula de reforço\. Para maior clareza e firmeza, firmamos o presente recibo\.$/);
  assert.doesNotMatch(text, /[{}]/);
});

test("renderReceiptText deixa lacuna desconhecida como está", () => {
  assert.equal(renderReceiptText("Olá {cliente}, veja {foo} e {Valor}.", sample), "Olá Ana Souza, veja {foo} e {Valor}.");
});

test("renderReceiptText sem documento remove o trecho do CPF/CNPJ", () => {
  const text = renderReceiptText(DEFAULT_RECEIPT_TEXT, { ...sample, clientDocument: "  " });
  assert.ok(text.startsWith("Recebemos de Ana Souza, a importância de "), text);
  assert.doesNotMatch(text, /CPF|inscrito|\{documento\}/);
  // O texto antigo (salvo em recibos e empresas antes da mudança) também perde o trecho do documento.
  assert.equal(renderReceiptText("Recebi(emos) de {cliente}, inscrito(a) no CPF/CNPJ sob o nº {documento}, a importância de {valor}.", { ...sample, clientDocument: "" }).replace(/\u00a0/g, " "), "Recebi(emos) de Ana Souza, a importância de R$ 123,56.");
  assert.doesNotMatch(text, /\s,|\s{2}/);
  // Lacuna solta, fora do trecho padrão, também some sem deixar pontuação suja.
  assert.equal(renderReceiptText("Cliente {cliente} {documento}, pagou.", { ...sample, clientDocument: "" }), "Cliente Ana Souza, pagou.");
});

test("renderReceiptText sem cidade omite o trecho \"{cidade}, \"", () => {
  assert.equal(renderReceiptText("{cidade}, {data}.", { ...sample, city: undefined }), "30/11/2026.");
  assert.equal(renderReceiptText("Em {cidade}, {data}.", sample), "Em Manaus, 30/11/2026.");
});

test("renderReceiptText com template vazio cai no padrão", () => {
  assert.equal(renderReceiptText("", sample), renderReceiptText(DEFAULT_RECEIPT_TEXT, sample));
  assert.equal(renderReceiptText("   \n ", sample), renderReceiptText(DEFAULT_RECEIPT_TEXT, sample));
});

test("renderReceiptText não reinterpreta lacunas dentro dos valores", () => {
  const text = renderReceiptText("{cliente} / {referente}", { ...sample, clientName: "{valor}", description: "$&" });
  assert.equal(text, "{valor} / $&");
});

test("cityFromAddress acha a cidade antes da sigla do estado e não confunde rua com cidade", () => {
  assert.equal(cityFromAddress("Rua A, 10, Centro, Manaus - AM"), "Manaus");
  assert.equal(cityFromAddress("Av. Brasil, 100 - Centro, São Paulo/SP, 01000-000"), "São Paulo");
  assert.equal(cityFromAddress("Rua A, 10, Belo Horizonte-MG"), "Belo Horizonte");
  assert.equal(cityFromAddress("Rua A, 1"), "");
  assert.equal(cityFromAddress(""), "");
});

test("receiptBody usa o texto do recibo, depois o da empresa, depois o padrão", () => {
  const receipt = { ...sample, text: "" };
  const org = { receiptText: "", address: "Rua A, 10, Manaus - AM" };
  assert.equal(receiptBody(receipt, org), renderReceiptText(DEFAULT_RECEIPT_TEXT, sample));
  assert.equal(receiptBody(receipt, { ...org, receiptText: "{cidade}: {cliente}." }), "Manaus: Ana Souza.");
  assert.equal(receiptBody({ ...receipt, text: "{cliente} pagou." }, { ...org, receiptText: "{cidade}: {cliente}." }), "Ana Souza pagou.");
});

test("receiptBody trata texto antigo, sem lacunas, como complemento do texto padrão", () => {
  const body = receiptBody({ ...sample, text: "Declaramos quitação plena." }, { receiptText: "", address: "" });
  assert.ok(body.startsWith("Recebemos de Ana Souza"));
  assert.ok(body.endsWith("\n\nDeclaramos quitação plena."));
});
test("o texto padrão concorda em primeira pessoa do plural e não traz marcas de gênero", () => {
  assert.equal(DEFAULT_RECEIPT_TEXT, "Recebemos de {cliente}, CPF/CNPJ nº {documento}, a importância de {valor} ({valor_extenso}), referente a {referente}. Para maior clareza e firmeza, firmamos o presente recibo.");
  assert.doesNotMatch(DEFAULT_RECEIPT_TEXT, /\(a\)|\(emos\)|inscrito|\bfirmo\b/);
});

test("receiptBody com o texto padrão novo sai completo e sem lacunas soltas", () => {
  const body = receiptBody({ ...sample, text: "" }, { receiptText: "", address: "Rua A, 10, Manaus - AM" });
  assert.equal(body.replace(/\u00a0/g, " "), "Recebemos de Ana Souza, CPF/CNPJ nº 123.456.789-09, a importância de R$ 123,56 (cento e vinte e três reais e cinquenta e seis centavos), referente a aula de reforço. Para maior clareza e firmeza, firmamos o presente recibo.");
});

test("updateReceipt altera os campos, valida como o createReceipt e mantém o número e a emissão", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-edita");
  const id = await createReceipt(db, org, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30", text: "" });
  const [before] = await db.select().from(receipts).where(eq(receipts.id, id));
  await updateReceipt(db, org, id, { clientName: " Ana Souza ", clientDocument: "123.456.789-09", amountCents: 25000, description: " Aula ", paidOn: "2026-12-01", text: " {cliente} pagou. " });
  const [row] = await db.select().from(receipts).where(eq(receipts.id, id));
  assert.equal(row.id, id);
  assert.equal(row.clientName, "Ana Souza");
  assert.equal(row.clientDocument, "123.456.789-09");
  assert.equal(row.amountCents, 25000);
  assert.equal(row.description, "Aula");
  assert.equal(row.paidOn, "2026-12-01");
  assert.equal(row.text, "{cliente} pagou.");
  assert.equal(row.createdAt, before.createdAt);
  const bad = (patch: object, message: RegExp) => assert.rejects(() => updateReceipt(db, org, id, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30", ...patch }), (error: unknown) => error instanceof DomainError && message.test(error.message));
  await bad({ clientName: " " }, /nome do cliente/);
  await bad({ amountCents: 0 }, /valor/i);
  await bad({ description: "" }, /refere/);
  await bad({ paidOn: "2026-02-30" }, /data/i);
  await bad({ text: "a".repeat(MAX_RECEIPT_TEXT + 1) }, /texto/);
  const [still] = await db.select().from(receipts).where(eq(receipts.id, id));
  assert.equal(still.clientName, "Ana Souza");
});

test("updateReceipt e deleteReceipt não alcançam recibo de outra empresa nem recibo inexistente", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-dono");
  const other = await addOrganization(db, "org-recibo-outra");
  const id = await createReceipt(db, org, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" });
  const input = { clientName: "Invasor", amountCents: 1, description: "x", paidOn: "2026-11-30" };
  const notFound = (error: unknown) => error instanceof DomainError && /não encontrado/.test(error.message);
  await assert.rejects(() => updateReceipt(db, other, id, input), notFound);
  await assert.rejects(() => deleteReceipt(db, other, id), notFound);
  await assert.rejects(() => updateReceipt(db, org, "nao-existe", input), notFound);
  await assert.rejects(() => deleteReceipt(db, org, "nao-existe"), notFound);
  const [row] = await db.select().from(receipts).where(eq(receipts.id, id));
  assert.equal(row.clientName, "Ana");
});

test("deleteReceipt apaga só o recibo pedido", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-apaga");
  const keep = await createReceipt(db, org, { clientName: "Bia", amountCents: 100, description: "Taxa", paidOn: "2026-11-30" });
  const drop = await createReceipt(db, org, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" });
  await deleteReceipt(db, org, drop);
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.deepEqual(rows.map((row) => row.id), [keep]);
  await assert.rejects(() => deleteReceipt(db, org, drop), DomainError);
});

test("duplicateReceipt copia os campos, gera id novo e usa a data de hoje no fuso da empresa", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-duplica"); // America/Sao_Paulo
  const id = await createReceipt(db, org, { clientName: "Ana Souza", clientDocument: "123.456.789-09", amountCents: 12356, description: "Aula de reforço", paidOn: "2026-01-10", text: "{cliente} pagou {valor}." });
  // 02:30 UTC de 1/12 ainda é 30/11 em São Paulo (UTC-3): vale a data do fuso da empresa, não a do servidor.
  const copyId = await duplicateReceipt(db, org, id, new Date("2026-12-01T02:30:00Z"));
  assert.notEqual(copyId, id);
  const [source] = await db.select().from(receipts).where(eq(receipts.id, id));
  const [copy] = await db.select().from(receipts).where(eq(receipts.id, copyId));
  assert.equal(copy.organizationId, org);
  assert.equal(copy.clientName, "Ana Souza");
  assert.equal(copy.clientDocument, "123.456.789-09");
  assert.equal(copy.amountCents, 12356);
  assert.equal(copy.description, "Aula de reforço");
  assert.equal(copy.text, "{cliente} pagou {valor}.");
  assert.equal(copy.paidOn, "2026-11-30");
  // O original não muda.
  assert.equal(source.paidOn, "2026-01-10");
  assert.equal(source.clientName, "Ana Souza");
  const rows = await db.select().from(receipts).where(eq(receipts.organizationId, org));
  assert.equal(rows.length, 2);
  // Sem `now`, a data é a de hoje.
  const today = await duplicateReceipt(db, org, id);
  const [again] = await db.select().from(receipts).where(eq(receipts.id, today));
  assert.match(again.paidOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(again.paidOn, "2026-01-10");
});

test("duplicateReceipt não alcança recibo de outra empresa e lança se o recibo não existe", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-recibo-duplica-dono");
  const other = await addOrganization(db, "org-recibo-duplica-outra");
  const id = await createReceipt(db, org, { clientName: "Ana", amountCents: 1000, description: "Serviço", paidOn: "2026-11-30" });
  const notFound = (error: unknown) => error instanceof DomainError && /não encontrado/.test(error.message);
  await assert.rejects(() => duplicateReceipt(db, other, id), notFound);
  await assert.rejects(() => duplicateReceipt(db, org, "nao-existe"), notFound);
  const rows = await db.select().from(receipts);
  assert.deepEqual(rows.map((row) => row.id), [id]);
});