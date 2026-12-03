// Auditoria de UX do app inteiro, no celular e no computador: axe-core, toque, texto pequeno, rolagem lateral e erros.
// Uso, com o app rodando: node scripts/ux-audit.cjs http://localhost:3000 ux-audit.json
const { chromium, devices } = require("playwright");
const fs = require("fs");
const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const base = process.argv[2] || "http://localhost:3999";
const out = process.argv[3] || "ux-audit.json";
const STATIC = ["/", "/receber", "/vendas", "/vendas/nova", "/recibos", "/clientes", "/leads", "/produtos", "/relatorios", "/assinatura", "/planos", "/mais", "/configuracoes", "/recebimentos", "/equipe", "/saque", "/ajuda", "/privacidade", "/termos", "/mensagens", "/fiscal", "/entrar", "/criar-conta", "/esqueci-senha", "/redefinir-senha?token=x"];

async function discover(page) {
  const found = {};
  const first = async (path, re) => {
    await page.goto(base + path);
    const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")));
    return hrefs.find((h) => re.test(h || ""));
  };
  found.venda = await first("/vendas", /^\/vendas\/[0-9a-f-]{36}$/);
  found.cliente = await first("/clientes", /^\/clientes\/[0-9a-f-]{36}$/);
  found.recibo = await first("/recibos", /^\/recibos\/[0-9a-f-]{36}$/);
  await page.goto(base + "/");
  const wa = await page.getByRole("link", { name: "Enviar" }).first().getAttribute("href").catch(() => null);
  const m = wa && decodeURIComponent(wa).match(/\/pagar\/\S+/);
  if (m) found.pagar = m[0];
  if (found.venda) found.editar = found.venda + "/editar";
  return Object.values(found).filter(Boolean);
}

async function audit(page, path, mobile) {
  const errors = [];
  page.removeAllListeners("console");
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); });
  const resp = await page.goto(base + path, { waitUntil: "networkidle" }).catch((e) => null);
  await page.addScriptTag({ content: AXE });
  const axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " :: " + (n.html || "").slice(0, 90)) }));
  });
  const metrics = await page.evaluate((isMobile) => {
    const vw = window.innerWidth;
    const overflow = document.documentElement.scrollWidth - vw;
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const small = [];
    if (isMobile) for (const el of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button]")) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      const inlineLink = el.tagName === "A" && getComputedStyle(el).display === "inline";
      if (inlineLink) continue;
      if (r.height < 44 || r.width < 24) small.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 30)}"`);
    }
    const tiny = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!vis(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 12) tiny.push(`${fs}px "${el.textContent.trim().slice(0, 30)}"`);
    }
    return { overflow, small, tiny };
  }, mobile);
  return { path, status: resp ? resp.status() : 0, axe, errors, ...metrics };
}

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const [label, opts] of [["mobile", { ...devices["iPhone 13"] }], ["desktop", { viewport: { width: 1280, height: 900 } }]]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const dyn = await discover(page);
    for (const path of [...STATIC, ...dyn]) {
      try { results.push({ viewport: label, ...(await audit(page, path, label === "mobile")) }); }
      catch (e) { results.push({ viewport: label, path, crash: String(e).slice(0, 200) }); }
    }
    await ctx.close();
  }
  fs.writeFileSync(out, JSON.stringify(results, null, 1));
  const count = (key) => results.reduce((sum, r) => sum + (r[key] ? r[key].length : 0), 0);
  const axe = results.reduce((sum, r) => sum + (r.axe || []).reduce((n, v) => n + v.n, 0), 0);
  console.log(`telas: ${results.length} · axe: ${axe} · texto < 12px: ${count("tiny")} · toque < 44px: ${count("small")} · rolagem lateral: ${results.filter((r) => r.overflow > 0).length} · erros no console: ${results.filter((r) => r.errors && r.errors.length).length} · relatório: ${out}`);
  await browser.close();
})();
