# Prontidão sem CNPJ novo

Implementado: relatório mensal do contador em CSV separando GMV, taxa do
parceiro, receita própria, afiliado, líquido do lojista, reserva, fundo,
estorno e nota; regra PF com limite inicial e PJ sem limite inicial para
lojista/afiliado; mandato fiscal com log e hash; códigos nacionais de
serviço configuráveis por ambiente (`NFSE_CODIGO_INTERMEDIACAO`,
`NFSE_CODIGO_SOFTWARE`, `NFSE_CODIGO_HOSPEDAGEM`,
`NFSE_CODIGO_PUBLICIDADE`); diagnóstico interno de SMTP/R2 sem expor
segredo e sem enviar e-mail real. R2 já era por variáveis de ambiente.

Aguardando CNPJ/externo: Meta/WhatsApp, BaaS/3DS Asaas, advogado,
contador confirmar anexo e códigos, VPS, piloto real.
