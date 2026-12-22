# Prontidão de produção e piloto

Checklist para colocar o RecebeFácil Checkout em piloto com lojista real sem
segurar dinheiro nem esconder taxa. O deploy em si está em
[`deploy-vps.md`](deploy-vps.md); aqui fica o que conferir antes, durante e
depois, e o que **não** é código.

## Antes do deploy

- [ ] `node scripts/preflight-producao.mjs deploy/.env` aprovado (não imprime segredo).
- [ ] Backup do dia gerado e conferido (`docker compose restart backup`, arquivo de hoje em `deploy/backups`).
- [ ] Teste de restauração feito num banco descartável (`scripts/restore-postgres-test.sh`), não só backup gerado.
- [ ] Cópia do backup fora da VPS (backup que só existe na VPS some junto com ela).
- [ ] `RECEBEFACIL_SECRET` guardado em gerenciador de senhas fora da VPS.
- [ ] Monitor externo apontado para `GET /api/health` (só diz ok/503, sem contagem).
- [ ] `ALERT_WEBHOOK_URL` configurado, ou decisão consciente de alerta só no log.
- [ ] E-mail de teste enviado pela tela Plataforma; SPF, DKIM e DMARC do domínio de disparo conferidos.
- [ ] Webhook do Asaas apontando para `https://<domínio>/api/webhooks/asaas` e IP da VPS autorizado se a conta usa lista de IPs.

## Deploy e volta atrás

1. Backup do dia conferido (acima).
2. `cd /opt/recebefacil && git pull && cd deploy && docker compose up -d --build`
3. `docker compose ps` e log do app com `Ready`; abrir `/api/health`, `/simulador` e `/transparencia`.
4. Venda de teste pequena no Pix de ponta a ponta: checkout, baixa, e-mail, extrato com data.
5. Se algo quebrar: voltar à imagem/commit anterior. Migrações são aditivas;
   código antigo ignora campos novos. Nunca restaurar backup por cima de
   produção sem antes copiar o estado atual.

## Durante o piloto

- [ ] Lojistas piloto revisados manualmente, um a um; categorias proibidas nos termos.
- [ ] Limites iniciais por perfil conferidos na tela Financeiro (exposição, retenção declarada).
- [ ] Fila de mortos e pendentes velhos olhados todo dia (alerta do cron horário).
- [ ] Chargeback acompanhado: pausa automática acima de 1% ou 3 casos/mês; defesa em 1 clique com prazo.
- [ ] Suporte humano com horário publicado e meta de primeira resposta de 1h útil.
- [ ] Tempos reais medidos antes de publicar qualquer média em `/transparencia`.

## Validações externas — não são código e travam cliente real

- [ ] Asaas: cobertura white-label/subcontas/split no plano da conta PJ, co-branding exigido,
      descritor da fatura possível e aprovado antes da primeira venda, 3DS habilitado em
      produção, limites iniciais de subcontas e enquadramento PCI do fluxo hospedado.
- [ ] Contrato do lojista: minuta a partir da spec v2, anexo de preços, revisão de advogado.
- [ ] Fiscal: NF só sobre a receita da plataforma, validado com contador; nota cheia é do lojista.
- [ ] Marca/domínio: conferência antes de investir pesado em divulgação.
- [ ] WhatsApp/Meta (v1.1): tabela e categoria de custos confirmadas e templates aprovados
      antes de vender o Pacote Automação. Não trava o piloto do núcleo.

## O que não prometer no piloto

Área de membros com vídeo, afiliados, upsell completo, Pix+Cartão dividido,
WooCommerce/Shopify e atendimento com IA/RAG são v1.1/v2. Não se vende antes
de entregar.
