// Medidor transparente 0-100 e travas níveis 1-4 (25/12/2026).
export const RISK_SCORE_VERSION="2026-12-25";
export type RiskBand="verde"|"amarelo"|"laranja"|"vermelho";
export type RiskSignals={chargebackBp:number;refundBp:number;fraudPoints:number;velocityPoints:number;productPoints:number;kycPoints:number;sales30d:number;strongIndicia?:boolean;confirmedPiracyOrFraud?:boolean;repeatOrScale?:boolean};
export function riskBand(score:number):RiskBand{return score>=75?"vermelho":score>=50?"laranja":score>=25?"amarelo":"verde"}
export function scoreRisk(s:RiskSignals){
 const small=s.sales30d<30;
 const cb=s.chargebackBp>=150?25:s.chargebackBp>=90?25:s.chargebackBp>=75?20:s.chargebackBp>=50?14:s.chargebackBp>=30?8:Math.min(4,Math.round(s.chargebackBp/10));
 const refund=small?Math.min(4,Math.round(s.refundBp/250)):s.refundBp>2500?15:s.refundBp>1500?12:s.refundBp>1000?8:Math.min(4,Math.round(s.refundBp/250));
 const parts={chargeback:cb,reembolso:refund,fraude:Math.min(20,Math.max(0,s.fraudPoints)),velocidade:Math.min(15,Math.max(0,s.velocityPoints)),produto:Math.min(15,Math.max(0,s.productPoints)),kyc:Math.min(10,Math.max(0,s.kycPoints))};
 const score=Math.min(100,Object.values(parts).reduce((a,b)=>a+b,0));
 const reasons:string[]=[];
 if(s.chargebackBp>=50)reasons.push(`chargeback de ${(s.chargebackBp/100).toFixed(2).replace(".",",")}% em 30 dias`);
 if(s.refundBp>1000)reasons.push("reembolso acima da faixa normal");
 if(parts.fraude>=8)reasons.push("sinais de fraude/autofraude");
 if(parts.velocidade>=8)reasons.push("salto de vendas ou saque fora do padrão");
 if(parts.produto>=8)reasons.push("denúncia, promessa ou suporte sem resposta");
 if(parts.kyc>=7)reasons.push("cadastro/KYC pendente ou divergente");
 return {score,band:riskBand(score),parts,reasons,version:RISK_SCORE_VERSION};
}
export function lockLevel(s:RiskSignals&{score:number}):0|1|2|3|4{
 if(s.repeatOrScale&&s.confirmedPiracyOrFraud)return 4;
 if(s.chargebackBp>=150||s.confirmedPiracyOrFraud)return 3;
 if(s.strongIndicia||s.chargebackBp>=90||s.score>=75)return 2;
 if(s.chargebackBp>=50||s.score>=25)return 1;
 return 0;
}
export function lockEffects(level:number){return{total:level>=2,blocksSale:level>=2,blocksShowcase:level>=2,blocksAffiliate:level>=2,blocksAnticipation:level>=2,blocksWithdrawal:level>=2,cardPaused:level>=2,reserveBp:level>=3?10000:level===2?2000:level===1?1000:0,retentionDays:level>=4?180:level>=3?120:level===2?120:0,reviewEveryDays:30,defenseDays:5,appealDays:10}}
export function nextReviewOn(fromIso:string){const d=new Date(fromIso);d.setUTCDate(d.getUTCDate()+30);return d.toISOString().slice(0,10)}
export function bannedReviewOn(fromIso:string){const d=new Date(fromIso);d.setUTCFullYear(d.getUTCFullYear()+5);return d.toISOString().slice(0,10)}
export const ACCEPTANCE_VERSION="2026-12-25";
export const ACCEPTANCE_ITEMS=[
"Sou responsável total pelo produto ou serviço, entrega, suporte, garantia, nota fiscal, tributos e reembolso aos meus clientes.",
"Se houver indício forte de fraude, pirataria, produto proibido, chargeback elevado ou clientes sem resposta, a RecebeFácil pode travar imediatamente vendas, checkout, vitrine, afiliação, antecipação e saques.",
"Valores sob risco podem ficar reservados por até 120 dias da última venda afetada, ou 180 dias em fraude, pirataria, escala ou exigência do processador, com revisão a cada 30 dias e liberação do excedente sem risco.",
"Reembolsos, chargebacks, MED, tarifas de contestação e prejuízos causados pela minha operação são débitos meus, mesmo após o encerramento da conta.",
"Pirataria, fraude confirmada ou burla de trava pode banir minha conta e contas vinculadas provadas, com comunicação ao processador e às autoridades quando cabível.",
"Li e concordo com os Termos, a Política de Conteúdo, as Regras de Vitrine e Afiliados e a Política de Privacidade na versão vigente."] as const;
