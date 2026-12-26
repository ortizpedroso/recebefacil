// Popula a demonstração comercial: 30 produtos, imagens livres, 3 downloads,
// vitrine/afiliado e compras simuladas com e sem afiliado. Idempotente.
// Uso na VPS: ver docs/demo-30-produtos.md. Senhas demo são geradas na hora
// e impressas uma vez; rode de novo para gerar senhas novas.
import { getDb } from "../lib/db";
import { seedDemoCatalog } from "../lib/demo-seed";

async function main() {
  const db = await getDb();
  const result = await seedDemoCatalog(db);
  console.log(JSON.stringify(result, null, 2));
  console.log("\nEntre com as contas demo acima para ver o lado do lojista e do afiliado.");
  console.log("Vitrine pública: /vitrine");
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
