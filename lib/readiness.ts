import { createHash } from "node:crypto";
import { documentKind } from "./documents";
import { storageConfig } from "./storage";

// Preparação sem CNPJ novo: relatórios, elegibilidade, mandato fiscal,
// códigos nacionais configuráveis e diagnóstico interno sem segredo.
export type AccountingRow = {
  competencia: string; categoria: string; organizacao: string;
  brutoCentavos: number; taxaParceiroCentavos: number;
  receitaPlataformaCentavos: number; afiliadoCentavos: number;
  liquidoLojistaCentavos: number; reservaCentavos: number;
  fundoCentavos: number; estornoCentavos: number; nota: string;
};
const csvCell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
export function accountingCsv(rows: AccountingRow[]): string {
  const head = ["competencia","categoria","organizacao","bruto_centavos","taxa_parceiro_centavos","receita_plataforma_centavos","afiliado_centavos","liquido_lojista_centavos","reserva_centavos","fundo_centavos","estorno_centavos","nota"];
  return [head.join(";"), ...rows.map(r => [r.competencia,r.categoria,r.organizacao,r.brutoCentavos,r.taxaParceiroCentavos,r.receitaPlataformaCentavos,r.afiliadoCentavos,r.liquidoLojistaCentavos,r.reservaCentavos,r.fundoCentavos,r.estornoCentavos,r.nota].map(csvCell).join(";"))].join("\n") + "\n";
}
export function accountingTotals(rows: AccountingRow[]) {
  return rows.reduce((a,r)=>({bruto:a.bruto+r.brutoCentavos,receitaPlataforma:a.receitaPlataforma+r.receitaPlataformaCentavos,afiliado:a.afiliado+r.afiliadoCentavos,liquidoLojista:a.liquidoLojista+r.liquidoLojistaCentavos,reserva:a.reserva+r.reservaCentavos,fundo:a.fundo+r.fundoCentavos,estorno:a.estorno+r.estornoCentavos}),{bruto:0,receitaPlataforma:0,afiliado:0,liquidoLojista:0,reserva:0,fundo:0,estorno:0});
}
// PF pode vender/afiliar com limite e sem nota própria assumida pela
// plataforma; PJ sem limite inicial. Documento inválido não entra.
export function eligibility(document: string, role: "lojista"|"afiliado") {
  const kind = documentKind(document);
  if (!kind) return { ok:false, kind:null, limiteMensalCentavos:0, motivo:"Documento inválido." } as const;
  return kind === "pj"
    ? { ok:true, kind, limiteMensalCentavos:null, motivo:"PJ elegível." } as const
    : { ok:true, kind, limiteMensalCentavos: role==="lojista"?500_000:200_000, motivo:"PF elegível com limite inicial e nota sob responsabilidade própria." } as const;
}
export function fiscalMandateLog(input:{organizationId:string;document:string;acceptedAt:string;ip:string;device:string;version:string}) {
  const payload = JSON.stringify(input);
  return { ...input, kind:documentKind(input.document), hash:createHash("sha256").update(payload).digest("hex") };
}
export type ServiceKind = "intermediacao"|"software"|"hospedagem"|"publicidade";
export function nationalServiceCodes(env:Record<string,string|undefined>=process.env): Record<ServiceKind,string> {
  return {
    intermediacao: env.NFSE_CODIGO_INTERMEDIACAO?.trim() || "configurar",
    software: env.NFSE_CODIGO_SOFTWARE?.trim() || "configurar",
    hospedagem: env.NFSE_CODIGO_HOSPEDAGEM?.trim() || "configurar",
    publicidade: env.NFSE_CODIGO_PUBLICIDADE?.trim() || "configurar",
  };
}
export function readiness(env:Record<string,string|undefined>=process.env) {
  const smtp = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD);
  const r2 = Boolean(storageConfig(env));
  const codes = nationalServiceCodes(env);
  const alerts = [
    ...(!smtp?["SMTP não configurado; teste real aguarda credencial."]:[]),
    ...(!r2?["R2 não configurado; imagens seguem no banco."]:[]),
    ...(Object.values(codes).includes("configurar")?["Código nacional de serviço aguardando contador."]:[]),
    "Meta/WhatsApp aguardando CNPJ liberado.",
  ];
  return { smtpConfigurado:smtp, smtpTeste:"preparado-sem-envio", r2Configurado:r2, codigosNacionais:codelabel(codes), alertas:alerts };
}
function codelabel(codes:Record<ServiceKind,string>) { return Object.fromEntries(Object.entries(codes).map(([k,v])=>[k,v==="configurar"?"aguardando-contador":"configurado"])); }
