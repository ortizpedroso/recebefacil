# Plano: RecebeFácil simples para quem vende e para quem cobra

Objetivo: do vendedor ambulante ao engenheiro ou advogado, qualquer pessoa cria a conta, cobra o cliente e acompanha o pagamento sem ajuda, com o menor custo de operação possível.

Cada etapa termina numa verificação. Os achados que motivam cada uma estão em `docs/revisao-geral.md` e `docs/pesquisa-mercado.md`.

## Entregue

| Etapa | O que muda para o usuário | Verificação |
| --- | --- | --- |
| Login próprio | Qualquer pessoa cria conta em `/criar-conta` e entra em `/entrar`. Antes só entrava quem tinha conta no Cursor | `lib/auth.test.ts`. No navegador: criar conta, sair, senha errada, entrar. O cookie sai `HttpOnly`, `Secure` e `SameSite=Lax` |
| Fila de hoje | A tela inicial lista quem cobrar hoje, com a mensagem pronta para o WhatsApp do próprio lojista. A régua tem cinco etapas | `lib/reminder-queue.test.ts`. No navegador: o clique abre o WhatsApp com valor e link, e o cliente sai da fila mesmo depois de recarregar |
| Notificações do Asaas | O cliente que paga deixa de receber SMS e WhatsApp pagos do Asaas, que repetiam a régua do app | `lib/asaas.test.ts` confere `notificationDisabled` na criação e na atualização |
| Cobrar | O botão principal se chama Cobrar e fica no centro da barra do celular | No navegador, num iPhone 13 emulado, o botão leva à tela Cobrar |

## Próximas etapas, em ordem

1. **E-mail transacional.** Recuperar a senha, confirmar o e-mail e deixar a pessoa convidada entrar na equipe. Precisa de um provedor de e-mail. O Resend tem 3.000 e-mails grátis por mês, segundo a página de preços dele. Esse valor não foi conferido nesta sessão.
2. **Assinatura que cobra sozinha.** Hoje a mensalidade gera uma cobrança por mês, e o cliente paga cada uma. A troca é usar a assinatura do Asaas com cartão salvo e Pix Automático, com o cliente podendo cancelar sozinho.
3. **Taxa e prazo na hora de cobrar.** Mostrar "você recebe R$ X em 32 dias ou R$ Y antecipado" com `quoteFees`, que já calcula as duas opções.
4. **Página pública e SEO.** Home pública, páginas por intenção de busca e imagem de prévia no link de pagamento.
5. **Proteção que vale entre servidores.** Limite de tentativas em Redis ou no Firewall da Vercel, CSP no app inteiro e código de confirmação no saque.
