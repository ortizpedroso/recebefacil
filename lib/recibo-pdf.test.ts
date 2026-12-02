import assert from "node:assert/strict";
import { test } from "node:test";
import { renderReceiptPdf, type ReceiptPdfData } from "../components/recibo-pdf";

// PNG 1x1 válido.
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const data: ReceiptPdfData = {
  receipt: { id: "abcd1234-ef56-7890-aaaa-bbbbccccdddd", amountCents: 12356, clientName: "Ana Souza", clientDocument: "123.456.789-09", description: "Aula de reforço", text: "Declaramos quitação plena.", paidOn: "2026-11-30" },
  org: { tradeName: "Empresa de Teste", legalName: "Empresa de Teste Ltda", document: "12.345.678/0001-95", address: "Rua A, 1", phone: "(11) 98877-1020", receiptText: "" },
  logo: null,
};

test("renderReceiptPdf gera um PDF sem logo", async () => {
  const pdf = await renderReceiptPdf(data);
  assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(pdf.length > 1000);
});

test("renderReceiptPdf embute o logo e aceita recibo sem texto", async () => {
  const semLogo = await renderReceiptPdf({ ...data, receipt: { ...data.receipt, text: "" } });
  const comLogo = await renderReceiptPdf({ ...data, receipt: { ...data.receipt, text: "" }, logo: { mime: "image/png", bytes: PNG_1X1 } });
  assert.equal(comLogo.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(comLogo.length > semLogo.length);
});

test("renderReceiptPdf não derruba com logo corrompido: cai para o nome da empresa", async () => {
  const corrompido = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const pdf = await renderReceiptPdf({ ...data, logo: { mime: "image/png", bytes: corrompido } });
  assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(pdf.length > 1000);
});
