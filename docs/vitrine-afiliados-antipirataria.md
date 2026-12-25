# Vitrine, afiliados e anti-pirataria

Implementado em 25/12/2026 a partir do desenho aprovado pelo Ortiz.

- Vitrine opt-in por produto, desligada por padrão. Serviço local, item usado
  ou produto privado fica só no link direto.
- Entrada com checklist transparente: produto completo, lojista identificado,
  comissão de 1% a 90% do líquido, declaração de titularidade/licença e aceite
  dos termos. Sem score secreto.
- Vitrine pública em `/vitrine`, com busca, categoria e página do produto com
  lojista identificado, garantia, suporte, nota do lojista e denúncia visível.
- Afiliação manual ou automática, link rastreado `?ref=codigo`, atribuição
  congelada na venda e split lojista/afiliado/plataforma na mesma cobrança.
- Comissão sobre o líquido após processador e plataforma. Libera após a janela
  de arrependimento: 7 dias digital/serviço, 14 dias físico. Reembolso,
  chargeback e pirataria confirmada debitam/cancelam a comissão.
- Autofraude não comissiona e registra tentativa; reincidência suspende a
  afiliação.
- Denúncia pública com protocolo, triagem, remoção cautelar, defesa em 5 dias,
  decisão fundamentada, recurso em 10 dias julgado por outra pessoa e trilha
  de moderação no painel.
- Pirataria confirmada remove produto, encerra afiliações, cancela/debita
  comissões e suspende a conta. Reincidência ou escala bane permanentemente.
- Comunicação macro: comprador vê lojista + RecebeFácil compra acompanhada;
  processador só onde a lei exige, descritor da fatura em uma linha e termos.

Limites desta fatia: sem ranking/selo de qualidade, sem importação Cakto/Ticto,
sem rastreio de entrega física integrado e sem retenção física do split do
afiliado no processador — a liberação é controlada no extrato/autorização de
saque pela data explícita da comissão.
