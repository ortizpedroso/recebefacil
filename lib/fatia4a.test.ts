import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { authenticateBuyer, buyerFromToken, buyerLibrary, consumeBuyerMagicLink, createBuyerMagicLink, createBuyerSession, setBuyerPassword, setBuyerProgress } from "./buyer";
import { encryptSecret } from "./crypto";
import { createSale, registerPayment } from "./ledger";
import { listMemberAdmin, moveMemberContent, saveMemberContent, saveMemberModule, videoEmbedUrl } from "./member-admin";
import { cents } from "./money";
import { assertStorageQuota, listCatalogPhotos, parsePhoto, saveCatalogPhotos, storageUsageBytes } from "./photos";
import { enqueueMetaPurchase, metaPurchasePayload, purchaseEventId, sendMetaPurchase } from "./pixel";
import { charges, clients, organizations, outboxEvents } from "./schema";
import { signedR2Request, storageConfig } from "./storage";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

const NOW = new Date("2026-12-22T12:00:00Z");
const jpeg = (size = 32) => Uint8Array.from({ length: size }, (_, i) => (i === 0 ? 0xff : i === 1 ? 0xd8 : i === 2 ? 0xff : 0));

async function paidCourse() {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-4a");
  const client = await addClient(db, org, "Ana Aluna");
  await db.update(clients).set({ email: "ana@exemplo.com" }).where(eq(clients.id, client));
  const item = await insertCatalog(db, org, { kind: "produto", name: "Curso", description: "", category: "", sku: "", priceCents: cents(29700), format: "digital" });
  const saleId = await createSale(db, org, { clientId: client, soldOn: "2026-12-22", discountCents: cents(0), notes: "", mode: "avista", entryCents: cents(0), installmentCount: 1, firstDue: "2026-12-22", periodicity: "mensal", method: "Pix", makeContract: false, source: "link", items: [{ catalogItemId: item, description: "Curso", kind: "produto", quantity: 1, unitCents: cents(29700) }] } as Parameters<typeof createSale>[2]);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  return { db, org, client, item, saleId, charge };
}

test("login do comprador: link mágico só com compra paga, senha e sessão separada", async () => {
  const { db, org, charge } = await paidCourse();
  assert.equal(await createBuyerMagicLink(db, "ana@exemplo.com", "https://loja.exemplo.com", NOW), null);
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(29700), paidOn: "2026-12-22", method: "Pix", note: "" });
  const found = await createBuyerMagicLink(db, "ANA@exemplo.com", "https://loja.exemplo.com", NOW);
  assert.ok(found?.link.includes("/aluno/entrar?token="));
  const token = new URL(found!.link).searchParams.get("token")!;
  const buyer = await consumeBuyerMagicLink(db, token, NOW);
  await assert.rejects(() => consumeBuyerMagicLink(db, token, NOW), /expirou ou já foi usado/);
  await setBuyerPassword(db, buyer.id, "senha-forte-123");
  assert.equal((await authenticateBuyer(db, "ana@exemplo.com", "senha-forte-123"))?.id, buyer.id);
  assert.equal(await authenticateBuyer(db, "ana@exemplo.com", "errada"), null);
  const session = await createBuyerSession(db, buyer.id, NOW);
  assert.equal((await buyerFromToken(db, session.token, NOW))?.email, "ana@exemplo.com");
});

test("gestão de membros: módulos, vídeo incorporado, reordenar, liberação e progresso", async () => {
  const { db, org, item, charge } = await paidCourse();
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(29700), paidOn: "2026-12-22", method: "Pix", note: "" });
  const mod = await saveMemberModule(db, org, item, { title: "Módulo 1" }, NOW);
  const aula = await saveMemberContent(db, org, item, { moduleId: mod, title: "Aula 1", kind: "video", url: "https://www.youtube.com/watch?v=abcdefghijk", text: "" }, NOW);
  const bonus = await saveMemberContent(db, org, item, { moduleId: mod, title: "Bônus", kind: "pdf", url: "https://exemplo.com/bonus.pdf", text: "", releaseAfterDays: 7 }, NOW);
  assert.equal(videoEmbedUrl("https://youtu.be/abcdefghijk"), "https://www.youtube-nocookie.com/embed/abcdefghijk");
  assert.throws(() => videoEmbedUrl("https://evil.example/video"), /YouTube, Vimeo, Panda ou Bunny/);
  await moveMemberContent(db, org, item, bonus, -1);
  assert.deepEqual((await listMemberAdmin(db, org, item)).contents.map((c) => c.title), ["Bônus", "Aula 1"]);
  const found = await createBuyerMagicLink(db, "ana@exemplo.com", "https://loja.exemplo.com", NOW);
  const buyer = await consumeBuyerMagicLink(db, new URL(found!.link).searchParams.get("token")!, NOW);
  const library = await buyerLibrary(db, buyer, "2026-12-22");
  assert.equal(library[0].modules[0].contents.find((c) => c.id === bonus)?.lockedUntil, "2026-12-29");
  assert.equal(library[0].modules[0].contents.find((c) => c.id === bonus)?.url, "");
  await setBuyerProgress(db, buyer, aula, true, NOW);
  assert.equal((await buyerLibrary(db, buyer, "2026-12-22"))[0].progressPercent, 50);
});

test("pixel servidor: payload deduplicável, token cifrado e envio pela outbox", async () => {
  const payload = metaPurchasePayload({ paymentId: "pay1", amountCents: 29700, email: "Ana@Exemplo.com", phone: "(11) 98877-1020", eventTime: 1766404800 });
  assert.equal(payload.data[0].event_id, purchaseEventId("pay1"));
  assert.equal(payload.data[0].custom_data.value, 297);
  assert.notEqual(payload.data[0].user_data.em?.[0], "ana@exemplo.com");
  const { db, org, charge } = await paidCourse();
  await db.update(organizations).set({ metaPixelId: "123456", metaConversionsTokenEnc: encryptSecret("token-secreto") }).where(eq(organizations.id, org));
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(29700), paidOn: "2026-12-22", method: "Pix", note: "" });
  const { processPaymentEmails } = await import("./payment-email");
  const sentBox: { current: { url: string; body: string; auth: string } | null } = { current: null };
  await processPaymentEmails(db, {
    now: new Date("2027-01-01T00:00:00Z"),
    mail: { transport: () => ({ sendMail: async () => undefined }) } as never,
    fetch: (async (url: string, init: RequestInit) => { sentBox.current = { url, body: String(init.body), auth: String((init.headers as Record<string, string>).authorization) }; return new Response("{}", { status: 200 }); }) as typeof fetch,
  });
  assert.ok(sentBox.current);
  assert.match(sentBox.current!.url, /graph\.facebook\.com\/v21\.0\/123456\/events/);
  assert.match(sentBox.current!.body, /purchase:/);
  assert.equal(sentBox.current!.auth, "Bearer token-secreto");
  assert.equal((await db.select().from(outboxEvents)).filter((e) => e.topic === "pixel.meta.purchase" && e.status === "concluido").length, 1);
  assert.equal(await enqueueMetaPurchase(db, org, "pay-x", charge.id, NOW) !== null, true);
});

test("imagens: galeria até 10, quota de 1 GB e R2 assinado sem credencial no código", async () => {
  const { db, org, item } = await paidCourse();
  const ids = await saveCatalogPhotos(db, org, item, [parsePhoto(jpeg(100)), parsePhoto(jpeg(120))], { env: {}, now: NOW });
  assert.equal(ids.length, 2);
  assert.equal((await listCatalogPhotos(db, org, item)).length, 2);
  assert.equal(await storageUsageBytes(db, org), 220);
  assert.throws(() => assertStorageQuota(1024 * 1024 * 1024 - 10, 11), /1 GB/);
  await assert.rejects(() => saveCatalogPhotos(db, org, item, Array.from({ length: 9 }, () => parsePhoto(jpeg())), { env: {} }), /até 10 imagens/);
  assert.equal(storageConfig({}), null);
  const config = storageConfig({ R2_ACCOUNT_ID: "conta", R2_ACCESS_KEY_ID: "chave", R2_SECRET_ACCESS_KEY: "segredo", R2_BUCKET: "imagens" })!;
  const signed = signedR2Request(config, "PUT", "produtos/org/item/foto.webp", jpeg(), "image/webp", NOW);
  assert.match(signed.url, /conta\.r2\.cloudflarestorage\.com\/imagens\/produtos/);
  assert.match(signed.headers.authorization, /AWS4-HMAC-SHA256 Credential=chave\//);
  assert.ok(!signed.headers.authorization.includes("segredo"));
  let uploaded = "";
  await saveCatalogPhotos(db, org, item, [parsePhoto(jpeg(50))], {
    env: { R2_ACCOUNT_ID: "conta", R2_ACCESS_KEY_ID: "chave", R2_SECRET_ACCESS_KEY: "segredo", R2_BUCKET: "imagens" },
    fetch: (async (url: string) => { uploaded = url; return new Response(null, { status: 200 }); }) as typeof fetch,
    now: NOW,
  });
  assert.match(uploaded, /r2\.cloudflarestorage\.com/);
});
