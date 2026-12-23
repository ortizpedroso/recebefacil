import assert from "node:assert/strict";
import test from "node:test";
import { PRIVACY, TERMS } from "./legal";
import { DISPUTE_OMISSION_POLICY, FEE_REASONS, PUBLIC_CLAIMS, SCOPE_POLICY, CANCELLATION_POLICY, feeReasonForLine } from "./transparency";

const allLegalText = [...TERMS.sections, ...PRIVACY.sections]
  .flatMap((section) => [section.title, ...section.paragraphs, ...(section.items ?? [])])
  .join("\n");

test("transparência explica cada taxa e o motivo da cobrança", () => {
  for (const reason of Object.values(FEE_REASONS)) assert.ok(reason.length > 60, reason);
  assert.match(feeReasonForLine("Taxa de processamento (Pix)"), /instituição parceira/);
  assert.match(feeReasonForLine("Taxa da plataforma"), /receita da plataforma/);
  assert.match(feeReasonForLine("Antecipação: taxa financeira"), /receber antes do prazo/);
  assert.match(feeReasonForLine("Antecipação: taxa da plataforma"), /fundo de garantia/);
});

test("promessas públicas não são absolutas onde há exceção", () => {
  assert.match(PUBLIC_CLAIMS.noArbitraryHold, /valor, motivo, regra e data/);
  assert.match(PUBLIC_CLAIMS.openFees, /sujeita a antecipação opcional, disputas e ajustes/);
  assert.match(FEE_REASONS.withdrawal, /respeitados saldo disponível, conta aprovada, KYC/);
  assert.match(FEE_REASONS.settlement, /sujeito a análise de risco e disputa/);
  assert.doesNotMatch(Object.values(PUBLIC_CLAIMS).join(" "), /dinheiro sem prisão|liberação imediata garantida|saque grátis sem condições/i);
});

test("contrato e privacidade cobrem papéis, risco, nota, LGPD e omissão do lojista", () => {
  for (const expected of [
    /não é instituição de pagamento/,
    /liquidação.*Asaas|Asaas.*liquidação/i,
    /chargeback.*dívida do lojista/i,
    /retenção declarada:[^\n]*10%/i,
    /KYC.*saque/i,
    /mínimo mensal/i,
    /créditos.*12 meses/i,
    /nota fiscal.*lojista/i,
    /controlador.*operador|operadora/i,
    /sublicenciamento|revenda/i,
    /72 horas úteis/i,
  ]) assert.match(allLegalText, expected);
  assert.equal(DISPUTE_OMISSION_POLICY.merchantResponseBusinessHours, 72);
});

test("escopo é só pagamento/checkout, sem assumir produto, frete ou devolução física", () => {
  for (const expected of [
    /só pagamento\/checkout/i,
    /frete reverso/i,
    /não contrata transportadora/i,
    /não garante entrega/i,
    /acesso.*após a confirmação do pagamento/i,
    /revogado em reembolso/i,
    /só executa estorno financeiro/i,
    /taxa de processamento que o parceiro não devolver/i,
    /mensagens\/créditos já consumidos/i,
    /Exemplo de devolução física/i,
  ]) {
    assert.match(Object.values(SCOPE_POLICY).join("\n"), expected);
    assert.match(allLegalText, expected);
  }
});

test("cancelamento sem erro da plataforma é prejuízo do lojista, com exemplo numérico", () => {
  for (const expected of [
    /prejuízo é do lojista/i,
    /comprador pede pela plataforma ou direto ao lojista/i,
    /72 horas úteis/i,
    /arrependimento legal e garantia são do lojista/i,
    /taxa de processamento não devolvida/i,
    /antecipação já contratada, mensagens/i,
    /saldo não cobrir, vira dívida, bloqueia saque/i,
    /revoga acesso/i,
    /paga o frete reverso quando a lei/i,
    /só assume custo.*erro comprovado dela/i,
    /R\$ 100,00 no Pix.*R\$ 2,99.*R\$ 97,01.*débito de R\$ 2,99/i,
  ]) {
    assert.match(Object.values(CANCELLATION_POLICY).join("\n"), expected);
    assert.match(allLegalText, expected);
  }
});

test("cancelamento após saque sem saldo vira débito regressivo, não prejuízo da plataforma", () => {
  for (const expected of [
    /já sacou e não tem saldo.*disputa\/mediação/i,
    /aceita ou contesta com prova/i,
    /direito do comprador estiver claro ou houver omissão/i,
    /adiantar somente o necessário/i,
    /fundo de garantia como ponte/i,
    /não é prejuízo assumido.*crédito regressivo/i,
    /débito visível.*bloqueia saque.*compensa automaticamente/i,
    /pausar cartão conforme risco/i,
    /cobrança extrajudicial, protesto ou negativação/i,
    /Conta nova.*retenção declarada de 10%/i,
    /estabelecido.*retenção padrão zero.*limite de exposição/i,
  ]) {
    assert.match(Object.values(CANCELLATION_POLICY).join("\n"), expected);
    assert.match(allLegalText, expected);
  }
});

test("arrependimento CDC art. 49 sem retenção geral de 7 dias", () => {
  for (const expected of [
    /CDC, art\. 49.*7 dias corridos.*assinatura ou do recebimento/i,
    /sem precisar justificar/i,
    /devolvidos de forma integral.*inclusive frete pago/i,
    /frete reverso é custo do fornecedor\/lojista/i,
    /Depois dos 7 dias.*defeito\/vício, garantia, descumprimento/i,
    /Digital já consumido.*não promete exceção automática/i,
    /Retenção por arrependimento não é geral/i,
    /conta nova, alto ticket, físico sem rastreio/i,
    /entrega comprovada \+ 7 dias corridos/i,
    /estabelecido segue liberação normal/i,
  ]) {
    assert.match(Object.values(CANCELLATION_POLICY).join("\n"), expected);
    assert.match(allLegalText, expected);
  }
});
