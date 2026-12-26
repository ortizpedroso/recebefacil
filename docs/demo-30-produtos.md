# Demonstração com 30 produtos

Seed idempotente: 30 produtos (físico, digital e serviço) com textos reais,
imagens reais de uso livre buscadas na hora, 3 infoprodutos para baixar,
produtos na vitrine com afiliado aprovado e duas compras simuladas no Pix
(sem afiliado e pelo link do afiliado), sem dinheiro real e sem chamar o Asaas.
Rodar de novo atualiza os mesmos produtos DEMO-01 a DEMO-30 e não duplica as
vendas simuladas. As senhas das contas demo são geradas a cada execução e
impressas uma vez no terminal.

## Rodar na VPS

```bash
cd /opt/recebefacil && git pull && cd deploy && docker compose up -d --build
set -a && . ./.env && set +a
docker run --rm --network recebefacil_interna -v /opt/recebefacil:/app -w /app \
  -e DATABASE_URL="postgres://recebefacil:$POSTGRES_PASSWORD@recebefacil_db:5432/recebefacil" \
  -e APP_ORIGIN="https://$APP_DOMAIN" \
  node:22-bookworm-slim sh -c "npm ci --ignore-scripts && npx tsx scripts/popular-demo.ts"
```

Depois: vitrine em `/vitrine`; entre com a conta demo do lojista para ver
produtos, vendas e extrato, e com a do afiliado para ver links e comissão.
