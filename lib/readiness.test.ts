import assert from "node:assert/strict";
import test from "node:test";
import { accountingCsv, accountingTotals, eligibility, fiscalMandateLog, readiness } from "./readiness";
test("contador: CSV separa GMV, receita própria, afiliado, reserva e fundo",()=>{
 const rows=[{competencia:"2026-12",categoria:"markup",organizacao:"Loja; A",brutoCentavos:10000,taxaParceiroCentavos:199,receitaPlataformaCentavos:100,afiliadoCentavos:0,liquidoLojistaCentavos:9701,reservaCentavos:500,fundoCentavos:20,estornoCentavos:0,nota:"pendente"}];
 assert.match(accountingCsv(rows),/"Loja; A"/); assert.equal(accountingTotals(rows).receitaPlataforma,100);
});
test("PF/PJ: PF com limite, PJ sem limite inicial, inválido fora",()=>{
 assert.equal(eligibility("390.533.447-05","lojista").limiteMensalCentavos,500000);
 assert.equal(eligibility("11.222.333/0001-81","afiliado").ok,true);
 assert.equal(eligibility("123","lojista").ok,false);
});
test("mandato fiscal gera hash e readiness não expõe segredo nem envia SMTP",()=>{
 const log=fiscalMandateLog({organizationId:"org",document:"39053344705",acceptedAt:"2026-12-26T00:00:00Z",ip:"203.0.113.1",device:"teste",version:"1"});
 assert.equal(log.hash.length,64);
 const r=readiness({SMTP_HOST:"smtp.exemplo.com",SMTP_USER:"a@exemplo.com",SMTP_PASSWORD:"segredo"});
 assert.equal(r.smtpTeste,"preparado-sem-envio"); assert.doesNotMatch(JSON.stringify(r),/segredo/);
 assert.match(r.alertas.join(" "),/CNPJ/);
});
