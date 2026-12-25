import assert from "node:assert/strict";
import test from "node:test";
import {
  commissionAvailableOn,
  commissionCents,
  commissionStatusOn,
  isSelfPurchase,
  nextReportStatus,
  sanctionFor,
  showcaseEligible,
  showcaseMissing,
  splitNet,
  type ShowcaseInput,
} from "./marketplace";

const ok: ShowcaseInput = {
  enabled: true, active: true, kind: "produto", name: "Curso de planilhas",
  description: "Curso completo com aulas e certificado.", category: "Educação",
  priceCents: 19700, commissionBp: 5000, ownershipDeclared: true, termsAccepted: true,
  merchantStatus: "ativo", showcaseStatus: "ativo",
  merchantDocument: "12.345.678/0001-90", merchantEmail: "suporte@loja.com.br",
};

test("vitrine é opt-in: desligada por padrão fica fora, checklist diz o que falta", () => {
  assert.equal(showcaseEligible(ok), true);
  assert.equal(showcaseEligible({ ...ok, enabled: false }), false);
  assert.ok(showcaseMissing({ ...ok, enabled: false }).some((m) => m.includes("ligar a vitrine")));
  // Serviço de limpeza/bicicleta usada: sem ligar, nada entra e nada quebra.
  assert.equal(showcaseEligible({ ...ok, enabled: false, name: "Bicicleta usada" }), false);
});

test("extremos de entrada: sem titularidade, sem aceite, banido ou removido não entra", () => {
  for (const patch of [
    { ownershipDeclared: false }, { termsAccepted: false },
    { merchantStatus: "banido" }, { merchantStatus: "suspenso" },
    { showcaseStatus: "removido_cautelar" }, { commissionBp: 0 },
    { commissionBp: 9500 }, { description: "curto" }, { kind: "mensalidade" },
  ]) assert.equal(showcaseEligible({ ...ok, ...patch }), false, JSON.stringify(patch));
});

test("comissão sobre o líquido fecha centavo a centavo com o lojista", () => {
  assert.equal(commissionCents(10000, 5000), 5000);
  assert.deepEqual(splitNet(9999, 3333), { merchantCents: 6667, affiliateCents: 3332 });
  for (const net of [0, 1, 1990, 27106, 100000]) {
    const split = splitNet(net, 9000);
    assert.equal(split.merchantCents + split.affiliateCents, Math.max(0, net));
    assert.ok(split.merchantCents >= 0);
  }
  assert.equal(commissionCents(-500, 5000), 0);
  assert.equal(commissionCents(10000, 20000), 9000); // teto de 90%
});

test("comissão só libera após a janela de arrependimento", () => {
  assert.equal(commissionAvailableOn("2026-12-25", "digital"), "2027-01-01");
  assert.equal(commissionAvailableOn("2026-12-25", "fisico"), "2027-01-08");
  assert.equal(commissionStatusOn("2027-01-01", "2026-12-31"), "aguardando_janela");
  assert.equal(commissionStatusOn("2027-01-01", "2027-01-01"), "liberada");
});

test("autofraude: próprio link, mesmo e-mail ou mesmo documento não comissiona", () => {
  const base = { affiliateOrganizationId: "a", merchantOrganizationId: "m", affiliateEmail: "af@x.com", affiliateDocument: "111.444.777-35", buyerEmail: "outro@x.com", buyerDocument: "529.982.247-25" };
  assert.equal(isSelfPurchase(base), false);
  assert.equal(isSelfPurchase({ ...base, affiliateOrganizationId: "m" }), true);
  assert.equal(isSelfPurchase({ ...base, buyerEmail: "AF@x.com" }), true);
  assert.equal(isSelfPurchase({ ...base, buyerDocument: "11144477735" }), true);
});

test("anti-pirataria: escala de sanção e fluxo com defesa/recurso", () => {
  assert.equal(sanctionFor({ confirmed: false, priorConfirmed: 3, largeScale: true }), "nenhuma");
  assert.equal(sanctionFor({ confirmed: true, priorConfirmed: 0, largeScale: false }), "suspender_conta");
  assert.equal(sanctionFor({ confirmed: true, priorConfirmed: 1, largeScale: false }), "banir_conta");
  assert.equal(sanctionFor({ confirmed: true, priorConfirmed: 0, largeScale: true }), "banir_conta");
  assert.equal(nextReportStatus("recebida", "remover_cautelar"), "remocao_cautelar");
  assert.equal(nextReportStatus("remocao_cautelar", "defender"), "defesa");
  assert.equal(nextReportStatus("defesa", "decidir_procedente"), "decidida_procedente");
  assert.equal(nextReportStatus("decidida_procedente", "recorrer"), "recurso");
  assert.equal(nextReportStatus("recurso", "encerrar"), "encerrada");
  assert.equal(nextReportStatus("encerrada", "defender"), null);
  assert.equal(nextReportStatus("recebida", "encerrar"), null);
});
