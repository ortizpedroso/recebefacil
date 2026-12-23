# Meta / WhatsApp — preparação (23/12/2026)

Modelo: um portfólio empresarial verificado no CNPJ, com ativos próprios do
RecebeFácil (os outros SaaS ganham ativos próprios no mesmo portfólio depois,
sem misturar campanha, pixel ou número).

## Ativos a criar/configurar (passo do dono quando pedir documento/login)

1. Portfólio empresarial (Business Manager) no CNPJ, com verificação da empresa.
2. Página do Facebook do RecebeFácil e Instagram profissional ligado a ela.
3. Conta de anúncios própria do RecebeFácil.
4. Pixel/dataset próprio, domínio verificado (recebefacil) e eventos de
   navegador + servidor com deduplicação (já implementado no código).
5. WhatsApp Business Platform: número dedicado da plataforma (não é o número
   pessoal), conta do WhatsApp Business (WABA) no portfólio, nome de exibição
   RecebeFácil e verificação em duas etapas.
6. Token de acesso permanente e segredo do app configurados na página
   Plataforma (cifrados no banco, nunca no repositório).

Nenhuma mensagem real para cliente final foi enviada nesta preparação.

## Templates prontos para submeter

Definidos e validados em `lib/meta-templates.ts` (nome, categoria, variáveis em
ordem, exemplos e opt-out em marketing):

| Template | Categoria | Uso |
|---|---|---|
| `recuperacao_carrinho` | MARKETING | Carrinho abandonado em 3h/24h, com PARAR |
| `confirmacao_pagamento` | UTILITY | Pagamento confirmado ao comprador |
| `aviso_entrega_acesso` | UTILITY | Entrega digital / acesso liberado |
| `lembrete_vencimento` | UTILITY | Régua de vencimento do lojista |
| `suporte_atendimento` | UTILITY | Abertura/retomada de atendimento |

A marca que o cliente vê é a do lojista (variável), não a da plataforma.
Depois da aprovação, os nomes aprovados entram na tela Mensagens de cada
lojista (ou como padrão da plataforma) e o envio consome crédito pré-pago:
sem saldo, não envia; consumo só na entrega confirmada pelo webhook.
