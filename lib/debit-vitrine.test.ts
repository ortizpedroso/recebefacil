// Débito: não é método pagável no checkout, então não pode estar na vitrine.
//
// O checkout aceita Pix, boleto e cartão (PAY_METHODS/LINK_PAY_METHODS em lib/asaas-checkout.ts).
// Segundo a documentação oficial do Asaas (docs.asaas.com/docs/payments-via-credit-card), dados de
// cartão de débito não podem ser enviados direto pela API; a opção só existe na fatura hospedada
// (invoiceUrl com billingType CREDIT_CARD ou UNDEFINED) — fluxo que hoje não separa débito de
// crédito na cotação nem no split. Enquanto isso não existir atrás de flag, preço de débito não
// aparece em simulador, transparência, termos nem no seletor do simulador: anunciar método que o
// comprador não consegue escolher quebraria a transparência que é o diferencial da plataforma.
// A cotação interna (lib/fees.ts, método "debito") fica para quando o fluxo for implementado.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { isPayMethod, LINK_PAY_METHODS, PAY_METHODS } from "./asaas-checkout";
import { PRIVACY, TERMS } from "./legal";
import { FEE_REASONS } from "./transparency";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

test("checkout não aceita débito como método de pagamento", () => {
  assert.deepEqual([...PAY_METHODS], ["pix", "boleto", "cartao"]);
  assert.deepEqual([...LINK_PAY_METHODS], ["pix", "boleto", "cartao"]);
  assert.equal(isPayMethod("debito"), false);
});

test("débito fora da vitrine: simulador, transparência, seletor e termos sem preço de débito", () => {
  for (const page of ["app/(site)/simulador/page.tsx", "app/(site)/transparencia/page.tsx"]) {
    assert.ok(!read(page).includes('["Débito",'), `${page} não anuncia débito`);
  }
  assert.ok(!read("components/withdraw.tsx").includes('value: "debito"'), "seletor do simulador sem débito");
  const legal = JSON.stringify([TERMS, PRIVACY]);
  assert.ok(!legal.includes("débito 3,39%"), "termos sem preço de débito");
  assert.ok(!FEE_REASONS.settlement.includes("débito"), "prazo de liberação sem débito");
});
