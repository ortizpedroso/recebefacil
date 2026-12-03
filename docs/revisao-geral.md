# Revisão geral do RecebeFácil (dezembro de 2026)

Objetivo do produto: qualquer pessoa, leiga ou experiente, cadastra um produto ou serviço e cobra o cliente por venda avulsa, link de pagamento ou assinatura recorrente. O sistema dá a baixa e faz a gestão sozinho.

Base desta revisão: leitura do código no commit `8f7fa5d`, testes (`npm test` passou sem falhas), `tsc --noEmit` sem erros, `npm audit --omit=dev` com 0 vulnerabilidades e `next build` com sucesso. A pesquisa de mercado está em `docs/pesquisa-mercado.md`.

## 1. Segurança

### O que já está bem feito

- Links de pagamento assinados com HMAC-SHA256 e comparação em tempo constante (`lib/secret.ts`).
- Segredo mestre obrigatório em produção, com mínimo de 32 caracteres.
- Credenciais do Asaas cifradas no banco, nunca em variável de ambiente.
- O webhook do Asaas confere o token antes de ler o corpo, limita o tamanho a 512 KB, valida o formato com zod, descarta duplicados e relê a cobrança no Asaas. O corpo do webhook nunca decide o que foi pago (`lib/asaas-webhook.ts`).
- O cartão é digitado na página do Asaas, nunca no RecebeFácil. Isso tira o app do escopo PCI.
- Permissões por papel checadas no servidor em toda ação (`app/actions.ts`, `allow()`).
- Cabeçalhos HSTS, nosniff, Referrer-Policy e Permissions-Policy em todo o app. A página `/pagar` recusa ser aberta dentro de outro site.
- Página de pagamento e painel com `noindex`.

### Corrigido neste branch

| Problema | Risco | Correção |
| --- | --- | --- |
| Fora do Cursor e da Vercel, toda requisição sem identidade virava o visitante simulado com papel de dono, numa única empresa compartilhada | Crítico. Quem publicasse em VPS, Railway ou Docker exporia vendas, clientes e saques a qualquer pessoa | Em produção o visitante simulado só vale com `RECEBEFACIL_LOCAL_OWNER=1`. Sem isso, vira demonstração pública. Testado em `lib/platform-owner.test.ts` e no servidor de produção |
| Fontes carregadas de `fonts.googleapis.com` | O IP de cada cliente final ia para o Google sem base legal clara (LGPD) e a fonte bloqueava a renderização | Fontes servidas pelo próprio app via `next/font` |

### Pendente, por prioridade

1. **Login próprio (bloqueador de produto).** Hoje só entra quem tem conta no Cursor, porque a identidade vem do portão do Cursor (`cursor/identity.ts`). Um lojista comum não consegue criar conta. Precisa de cadastro com e-mail e código (magic link) ou Google, sessão em cookie `HttpOnly`, `Secure`, `SameSite=Lax`, e 2FA opcional para quem saca dinheiro.
2. **Rate limit fora da memória.** `lib/rate-limit.ts` conta em memória por instância. Na Vercel cada instância conta sozinha. Usar Redis (Upstash) ou o Firewall da Vercel no `/pagar` e no webhook.
3. **Content-Security-Policy no app todo.** Hoje só o `/pagar` tem CSP, e só `frame-ancestors`. Adicionar CSP com nonce via `proxy.ts`.
4. **Confirmação extra no saque.** Saque é a ação mais sensível. Pedir código por e-mail ou WhatsApp antes de enviar.
5. **`recharts` 2.x** está depreciado (anotado em `PLANO.md`). O audit atual está limpo, mas a versão não recebe mais correções.

## 2. UX e UI

### O que já está bem feito

- Linguagem simples e em português claro ("A receber", "Recebi", "Atrasado").
- Lista de "Primeiros passos" na tela inicial.
- Barra inferior no celular com botão central para produtos.
- Página do link mostra foto, nome, preço e pede só nome, WhatsApp e CPF/CNPJ.
- Multa e juros calculados sozinhos no lembrete.

### Problemas que afastam o usuário leigo

1. **Menu com 10 itens.** Início, A receber, Vendas, Recibos, Clientes, Interessados, Produtos e serviços, Relatórios, Plano e Configurações. O leigo quer três coisas: cobrar, ver quem pagou, ver o dinheiro. Sugestão: Início, Cobrar, A receber, Clientes, Mais.
2. **Não existe um botão único "Cobrar".** Hoje o caminho muda conforme o tipo: link fica no card do produto, venda avulsa em "Nova venda", mensalidade dentro do assistente de venda. O usuário precisa saber de antemão qual tela abrir. Proposta: um botão "Cobrar" que pergunta só três coisas. O quê (produto existente ou valor livre). De quem (cliente ou "qualquer pessoa", que gera link aberto). Como (uma vez, parcelado, todo mês). No fim, mostra o link com os botões "Enviar no WhatsApp" e "Copiar".
3. **Assinatura não é automática para o cliente final.** A "Mensalidade" cria uma cobrança por ciclo e o cliente paga cada mês à mão. O mercado entrega cartão salvo com débito automático e, desde 2025, Pix Automático. Sem isso, a promessa "o sistema faz a gestão" fica pela metade.
4. **Dois modos ("Gestão" e "Integrado") e dois planos confundem.** O leigo não sabe o que é "modo Integrado". Sugestão: chamar de "Receber pelo app (Pix, boleto e cartão com baixa automática)" e "Só controlar (eu recebo por fora e marco como pago)".
5. **Cadastro no Asaas como etapa separada.** Criar subconta pede dados da empresa em outra tela. Sugestão: pedir os dados no primeiro "Cobrar" com Pix, em uma tela só, e explicar por que são necessários.
6. **Termos internos aparecem na interface.** "Leads", "Integrado", "parcial", "recorrência". Revisar textos com o teste "minha mãe entenderia?".

## 3. SEO

### O que já está bem feito

- `lang="pt-BR"`, título com template, descrição, Open Graph e Twitter Card.
- `robots.txt` e `sitemap.xml` gerados, com `noindex` no painel e no link de pagamento.

### Problemas

1. **Não há página de venda pública.** A raiz `/` é o painel (ou a demonstração). Só `/planos` é indexável. Para aparecer em buscas como "link de pagamento Pix", "cobrança recorrente para autônomo" ou "gerar boleto grátis", o site precisa de uma home pública com proposta clara, prova social, tabela de taxas e FAQ.
2. **Sem imagem de Open Graph.** Ao colar o link no WhatsApp, a prévia sai sem imagem. Para o lojista o link de pagamento também precisa de prévia boa (foto do produto e preço), e hoje o `/pagar` não gera `og:image` por produto.
3. **Sem dados estruturados.** Adicionar JSON-LD `SoftwareApplication` com preço na home e `FAQPage` no FAQ.
4. **Sem páginas de intenção de busca.** Exemplos: "/link-de-pagamento", "/cobranca-recorrente", "/pix-automatico", "/para-personal-trainer", "/para-escola". Cada uma com texto próprio e chamada para criar conta.
5. **`NEXT_PUBLIC_SITE_URL` é opcional.** Sem ela o sitemap sai vazio e o Open Graph usa endereço relativo. Tornar obrigatória em produção.

## 4. Modelos da pasta do Google Drive

A pasta tem 21 modelos feitos no Builder do Núcleo de I.A. Cada um é um app Vite e React que guarda os dados no `localStorage` do navegador, sem servidor, sem login e sem gateway (`gateway: "manual"`). Nenhum deles serve para colar no RecebeFácil, mas sete têm ideias que encaixam. Li o código desses sete. Os outros 14 (prospecção, SDR, conteúdo, e-mail marketing, lançamento e afins) ficam fora do objetivo de cobrar e receber.

| Modelo | O que aproveitar | Onde entra no RecebeFácil |
| --- | --- | --- |
| `cobranca-automatica-com-i-a` | Régua em cinco etapas (3 dias antes, no dia, 3, 7 e 15 dias depois), textos editáveis em tom amigável, mensagem de agradecimento depois do pagamento, situação "negociando" e a tela "Fila de hoje", que monta a mensagem e abre o WhatsApp com um clique | Maior ganho. Hoje `lib/reminder.ts` tem três etapas fixas (-3, 0, +2) e só envia pela API oficial do WhatsApp, que pede aprovação da Meta. Uma "Fila de hoje" com `wa.me` faz a régua funcionar desde o primeiro dia, sem custo, usando o `reminder_log` que já existe |
| `dashboard-de-gestao-com-i-a` | "Agenda do caixa" com a receber, a pagar e diferença no período | Mostrar quanto entra em cada dia, já com o prazo do cartão e a opção de antecipar |
| `recuperacao-de-carrinho-abandonado` | Lista de orçamentos não fechados com lembrete | Quem abriu o link de produto e não pagou (venda de origem `link` pendente) recebe um lembrete |
| `notificacao-automatica-de-clientes` | Prévia da mensagem antes do envio e página do cliente com o status | Página do pagador com histórico e botão para cancelar a assinatura |
| `catalogo-de-produtos-com-i-a` | Vitrine com vários produtos e pedido | Uma página pública da loja com todos os produtos ativos, além do link de um produto só |
| `onboarding-automatico-de-clientes` | Checklist guiado | Usar o mesmo formato no cadastro da subconta Asaas |
| `reativacao-de-clientes-inativos` | Campanha para quem parou de comprar | Fica para depois |

## 4.1 Taxa de antecipação

O código já trata a antecipação. `lib/fees.ts` cobra 1,25% ao mês no cartão à vista e 1,70% ao mês no parcelado, e `quoteFees` mostra a linha "Antecipação do cartão (Asaas)". A tela de saque oferece "Antecipar". Então o prazo de 32 dias do cartão não é obrigatório: o lojista escolhe entre esperar ou receber antes pagando a taxa. O que falta é mostrar as duas opções lado a lado na hora de cobrar, por exemplo, numa venda de R$ 100,00 no cartão à vista, `quoteFees` dá "R$ 95,02 em 32 dias ou R$ 93,81 antecipado" (taxa do Asaas R$ 3,48, margem da plataforma R$ 1,50 e antecipação R$ 1,21). A tabela de taxas é de julho de 2026 e o próprio arquivo avisa que o cartão e a antecipação não foram conferidos de novo.

## 4.2 Por que o Cursor aparece

O login do app depende de um cabeçalho de identidade do Cursor. `lib/session.ts` importa `getIdentity` de `cursor/identity.ts`, e esse arquivo lê o cabeçalho `x-cursor-identity-v2`, que só o portão de publicação de apps do Cursor envia. Os commits que criaram essa parte são do autor "Cursor Agent" (`d14e291`, `5bd6142`, `0f5384a`). Se o app for publicado em outro lugar, ninguém consegue entrar com conta própria: cada visitante cai na demonstração, ou numa conta única quando `RECEBEFACIL_LOCAL_OWNER=1`. É por isso que "login próprio" é o primeiro item do roadmap. Trocar esse arquivo por um login com e-mail ou Google tira o Cursor do projeto de vez.

## 5. O que entregar, cruzando a revisão com a pesquisa

As dores do mercado estão em `docs/pesquisa-mercado.md`. A ordem abaixo junta o que falta no código com o que mais incomoda quem usa os concorrentes.

### Agora (destrava o produto)

1. **Cadastro e login próprios.** Feito: `/criar-conta` e `/entrar`.
2. **Botão único "Cobrar".** Feito: o assistente de venda virou Cobrar e ocupa o centro da barra do celular. O quê, de quem e como (uma vez, parcelado, todo mês). No fim, link com "Enviar no WhatsApp".
2.1 **Fila de hoje e régua em cinco etapas**, vindas do modelo `cobranca-automatica-com-i-a`. Feito, na tela inicial.
3. **Assinatura que cobra sozinha.** Cartão salvo via assinatura do Asaas e Pix Automático, com o pagador podendo cancelar sozinho. Hoje a "Mensalidade" gera uma cobrança por mês para pagar à mão.
4. **Taxa visível antes de cobrar.** Mostrar "você recebe R$ X em D+N" e, no cartão, a alternativa antecipada na tela de cobrança. "Taxa escondida" e "prazo inesperado" estão entre as maiores queixas.
5. **Notificações do Asaas.** Feito: o cliente que paga nasce com `notificationDisabled`. `findOrCreateCustomer` (`lib/asaas.ts`) não envia `notificationDisabled`. Se o padrão do Asaas for notificação paga ligada, a plataforma paga por SMS e WhatsApp que duplicam a régua própria. Confirmar na documentação do Asaas e decidir.

### Depois

6. Cadastro guiado da subconta Asaas com checagem dos documentos antes de enviar, para reduzir reprovação e bloqueio.
7. Home pública, páginas por intenção de busca, imagem de prévia no link de pagamento e JSON-LD.
8. Rate limit compartilhado, CSP no app inteiro e confirmação extra no saque.
9. Nota fiscal com assistente, depois que o Portal Nacional da NFS-e estabilizar.
10. Consultar o INPI sobre o nome. A Conta Azul tem um produto chamado "Receba Fácil".
