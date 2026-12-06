import assert from "node:assert/strict";
import test from "node:test";
import { acceptanceHash, acceptedName, canMove, chosenLines, defaultValidUntil, displayStatus, paymentPlan, paymentSentence, subtotals, validateQuote, type QuoteInput } from "./quote";

const line = (over: Partial<QuoteInput["lines"][number]> = {}) => ({ catalogItemId: null, description: "Instalação de split 12.000 BTU", includes: "Suporte\nTubulação até 3 m", kind: "mao_de_obra" as const, quantity: 1, unitCents: 80_000, removable: false, ...over });
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  clientId: "c1",
  contactLabel: "",
  contactPhone: "",
  quotedOn: "2026-12-05",
  validUntil: "2026-12-15",
  serviceStart: "2026-12-10",
  serviceEnd: "",
  paymentKind: "antecipado",
  notIncluded: "",
  notes: "",
  lines: [line()],
  ...over,
});

test("a validade padrão é de 10 dias, como o CDC", () => {
  assert.equal(defaultValidUntil("2026-12-05"), "2026-12-15");
});

test("o estado do orçamento só anda pelas transições permitidas, e vencido é calculado", () => {
  assert.equal(canMove("rascunho", "enviado"), true);
  assert.equal(canMove("enviado", "aprovado"), true);
  assert.equal(canMove("rascunho", "aprovado"), false, "aprovar sem enviar");
  assert.equal(canMove("aprovado", "enviado"), false, "aprovado é definitivo");
  assert.equal(canMove("cancelado", "enviado"), false);
  assert.equal(displayStatus("enviado", "2026-12-04", "2026-12-05"), "vencido");
  assert.equal(displayStatus("enviado", "2026-12-05", "2026-12-05"), "enviado", "vale até o fim do dia da validade");
  assert.equal(displayStatus("aprovado", "2020-01-01", "2026-12-05"), "aprovado", "aprovado não vence");
});

test("validateQuote recusa o que deixaria o cliente sem entender o que contrata", () => {
  const recusa = (over: Partial<QuoteInput>, texto: RegExp) => assert.throws(() => validateQuote(input(over)), texto);
  recusa({ quotedOn: "05/12/2026" }, /data do orçamento/);
  recusa({ validUntil: "2026-12-01" }, /validade/);
  recusa({ serviceStart: "2026-12-10", serviceEnd: "2026-12-09" }, /fim da execução/);
  recusa({ lines: [] }, /ao menos um item/);
  recusa({ lines: [line({ description: "  " })] }, /descrição/);
  recusa({ lines: [line({ quantity: 0 })] }, /quantidade/);
  recusa({ lines: [line({ unitCents: 0 })] }, /maior que zero/);
  recusa({ lines: [line({ unitCents: 1.5 })] }, /maior que zero/);
  recusa({ paymentKind: "metade", serviceStart: "", serviceEnd: "" }, /data de execução/);
  recusa({ paymentKind: "entrega", serviceStart: "", serviceEnd: "" }, /data de execução/);
  recusa({ lines: [line({ unitCents: 2_000_000_000, quantity: 2 })] }, /limite/);
});

test("validateQuote aceita pagamento antecipado sem data de execução e apara os textos", () => {
  const ok = validateQuote(input({ serviceStart: "", paymentKind: "antecipado", notIncluded: "  Ponto elétrico  ", lines: [line({ description: "  Instalação  ", includes: " Suporte " })] }));
  assert.equal(ok.notIncluded, "Ponto elétrico");
  assert.equal(ok.lines[0].description, "Instalação");
  assert.equal(ok.lines[0].includes, "Suporte");
});

test("subtotais separam mão de obra e material, e o que o cliente leva respeita os itens obrigatórios", () => {
  const lines = [
    { id: "a", description: "Mão de obra", includes: "", kind: "mao_de_obra" as const, quantity: 1, unitCents: 80_000, removable: false },
    { id: "b", description: "Kit de materiais", includes: "Fita, cobre", kind: "material" as const, quantity: 1, unitCents: 45_000, removable: true },
    { id: "c", description: "Metro extra", includes: "", kind: "material" as const, quantity: 2, unitCents: 6_000, removable: true },
  ];
  assert.deepEqual(subtotals(lines), { mao_de_obra: 80_000, material: 57_000, outro: 0 });
  assert.deepEqual(chosenLines(lines, ["b"]).map((l) => l.id), ["a", "b"], "obrigatório fica, opcional marcado fica, opcional solto sai");
  assert.deepEqual(chosenLines(lines, []).map((l) => l.id), ["a"], "o cliente que só quer a mão de obra");
  assert.throws(() => chosenLines([lines[1]], []), /ao menos um item/);
});

test("cada condição de pagamento vira um plano que fecha o total, com entrada de 50% para baixo", () => {
  const hoje = "2026-12-05";
  assert.deepEqual(paymentPlan("antecipado", 125_000, hoje, "", ""), { mode: "avista", entryCents: 0, firstDue: hoje, dueNowCents: 125_000, dueLaterCents: 0, dueLaterOn: null });
  const metade = paymentPlan("metade", 125_001, hoje, "2026-12-10", "2026-12-12");
  assert.equal(metade.mode, "parcelado");
  assert.equal(metade.entryCents, 62_500);
  assert.equal(metade.dueLaterCents, 62_501, "o saldo leva o centavo que sobra");
  assert.equal(metade.entryCents + metade.dueLaterCents, 125_001);
  assert.equal(metade.dueLaterOn, "2026-12-12", "o saldo vence no fim da execução");
  const entrega = paymentPlan("entrega", 90_000, hoje, "2026-12-10", "");
  assert.deepEqual([entrega.entryCents, entrega.dueNowCents, entrega.dueLaterCents, entrega.dueLaterOn], [0, 0, 90_000, "2026-12-10"], "sem fim, vence no início");
  assert.equal(paymentPlan("entrega", 90_000, "2026-12-20", "2026-12-10", "").dueLaterOn, "2026-12-20", "data de execução que já passou vence hoje");
  assert.throws(() => paymentPlan("metade", 90_000, hoje, "", ""), /data de execução/);
});

test("a frase de pagamento diz quanto vai agora, quanto fica para a entrega e até quando", () => {
  assert.equal(paymentSentence({ dueNowCents: 125_000, dueLaterCents: 0, dueLaterOn: null }), "Pagamento combinado: R$ 1.250,00 ao aprovar.");
  assert.match(paymentSentence({ dueNowCents: 60_000, dueLaterCents: 60_000, dueLaterOn: "2026-12-12" }), /R\$ 600,00 ao aprovar e R\$ 600,00 na entrega do serviço, até 12\/12\/2026\./);
  assert.match(paymentSentence({ dueNowCents: 0, dueLaterCents: 90_000, dueLaterOn: "2026-12-10" }), /^Pagamento combinado: R\$ 900,00 na entrega do serviço, até 10\/12\/2026\.$/);
});

test("o hash do aceite muda com qualquer detalhe do que o cliente aprovou", () => {
  const base = { code: "ORC-0001", quotedOn: "2026-12-05", validUntil: "2026-12-15", serviceStart: "2026-12-10", serviceEnd: "", payment: "Pagamento combinado: R$ 800,00 ao aprovar.", notIncluded: "Ponto elétrico", lines: [{ description: "Instalação", includes: "Suporte", kind: "mao_de_obra" as const, quantity: 1, unitCents: 80_000 }], totalCents: 80_000 };
  const hash = acceptanceHash(base);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(acceptanceHash({ ...base }), hash, "mesmo conteúdo, mesmo hash");
  assert.notEqual(acceptanceHash({ ...base, totalCents: 80_001 }), hash);
  assert.notEqual(acceptanceHash({ ...base, notIncluded: "" }), hash);
  assert.notEqual(acceptanceHash({ ...base, lines: [{ ...base.lines[0], includes: "Suporte e tubulação" }] }), hash);
});

test("o nome do aceite precisa parecer um nome", () => {
  assert.equal(acceptedName("  Maria   da Silva "), "Maria da Silva");
  assert.equal(acceptedName("José D'Ávila-Souza"), "José D'Ávila-Souza");
  for (const ruim of ["", "Jo", "123456", "<script>", "a".repeat(81)]) assert.throws(() => acceptedName(ruim), /nome completo/, ruim);
});

test("orçamento avulso aceita nome e WhatsApp opcionais, e descarta os dois quando há cliente", () => {
  assert.equal(validateQuote(input({ clientId: "", contactLabel: "  Maria do Instagram ", contactPhone: "(11) 98877-1020" })).contactLabel, "Maria do Instagram");
  assert.equal(validateQuote(input({ clientId: "", contactLabel: "", contactPhone: "" })).clientId, "");
  assert.equal(validateQuote(input({ clientId: "c1", contactLabel: "Maria", contactPhone: "(11) 98877-1020" })).contactLabel, "");
  assert.throws(() => validateQuote(input({ clientId: "", contactPhone: "123" })), /WhatsApp inválido/);
});
