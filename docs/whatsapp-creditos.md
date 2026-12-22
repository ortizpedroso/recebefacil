# WhatsApp oficial e créditos pré-pagos (Fatia 4b)

Modo seguro: tudo nasce desligado. Sem template aprovado, sem número/token ou sem saldo, nada é enviado e nada é debitado.

## Créditos

- Tipos separados: `marketing`, `utilidade` e `atendimento`.
- Pacotes de marketing: 100 por R$ 49, 500 por R$ 229, 1.000 por R$ 429.
- Utilidade/atendimento: R$ 0,09 por mensagem nos pacotes avulsos.
- Pacote Automação: R$ 49,90/mês com 50 de marketing + 200 de atendimento do mês, sem acumular.
- Crédito avulso vale 12 meses, com aviso 30 dias antes. Crédito do Pacote Automação vence no fim da competência.
- Pedido de compra nasce `pendente`, sem débito surpresa. Crédito só entra quando a confirmação de pagamento chama `confirmCreditOrder`.
- Reserva acontece antes do envio; consumo só quando o webhook da Meta confirma `delivered` ou `read`. Falha libera a reserva.

## Configuração

Número da plataforma, por variáveis de ambiente ou pelas configurações cifradas existentes:

```text
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=
APP_ORIGIN=https://seu-dominio
```

Número do lojista: conectar pelo cadastro incorporado existente; o token fica cifrado em `whatsapp_accounts`. No painel **Mensagens e WhatsApp**, o lojista escolhe o remetente, liga o envio, informa os nomes dos templates aprovados e o teto diário.

Templates precisam estar aprovados na Meta para cada categoria usada. Recuperação de carrinho usa template de marketing com parâmetros: nome, produto, total e link de retorno.

Webhook da Meta: `POST /api/webhooks/whatsapp`, com assinatura `X-Hub-Signature-256` quando o segredo do app estiver configurado. Status de entrega/leitura consome crédito; falha libera; resposta `PARAR`, `SAIR` ou `CANCELAR` liga o opt-out do cliente.

## Régua e limites

- E-mail de recuperação: 30min, 3h, 24h e 72h.
- WhatsApp de recuperação: somente nos passos de 3h e 24h, para não duplicar o e-mail no mesmo instante.
- Para ao pagar, cancelar ou pedir opt-out.
- Marketing só em horário comercial, 8h às 20h no fuso do lojista.
- Teto diário por lojista e no máximo 1 marketing por dia por cliente.

## Limitações desta fatia

- Cobrança dos pacotes e da assinatura Automação ainda precisa ligar o meio de pagamento à confirmação do pedido; a creditação idempotente já está pronta.
- Número, WABA e templates aprovados dependem da conta Meta do lojista/plataforma.
- Atendimento conversacional com IA/RAG não entra nesta fatia; entram créditos, envio oficial, status e recuperação.
