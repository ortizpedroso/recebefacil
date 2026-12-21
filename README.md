# RecebeFácil

Gestão de vendas, parcelas e recebimentos. Cada lojista escolhe como recebe: no modo Gestão ele mesmo marca "Recebi", e no modo Integrado o cliente paga por Pix, boleto ou cartão pelo Asaas e a baixa é automática. Os dados de demonstração são fictícios.

## Requisitos

Node 22 e um Postgres quando `DATABASE_URL` existir. Sem essa variável, o app grava em PGlite na pasta `data/recebefacil`.

## Instalação

```bash
npm install --legacy-peer-deps
npm test
npm run dev
```

Abra `http://127.0.0.1:3000`.

## Produção

```bash
npm run build
npm start
```

Para subir na VPS da Hostinger com Docker, Postgres e HTTPS, siga `docs/deploy-vps.md`.

`DATABASE_URL` aponta para o Postgres. Em produção, sem `DATABASE_URL` e sem `RECEBEFACIL_DATA`, o app não sobe, para não gravar num disco que some a cada deploy. As migrações rodam em toda subida, protegidas por um advisory lock, então duas instâncias subindo juntas não brigam.

## Login

Cada lojista cria a própria conta em `/criar-conta` com nome, e-mail e senha, e entra em `/entrar`. A senha é guardada com scrypt. A sessão é um cookie `rf_session` (`HttpOnly`, `Secure` em produção, `SameSite=Lax`, 30 dias), e o banco guarda só o hash do token. O limite de tentativas fica no banco e vale entre servidores. Entrar aceita 30 tentativas por hora por IP e 10 senhas erradas por conta a cada 15 minutos. O IP vem de `X-Forwarded-For` lido a `TRUSTED_PROXY_HOPS` do fim. Quem chega sem sessão vê a demonstração pública. Quem tinha sessão e ela expirou volta para `/entrar` com o aviso de sessão expirada, e não cai na demonstração.

Quem esqueceu a senha pede um link em `/esqueci-senha`. O link vale uma vez, por 60 minutos, e trocar a senha encerra todas as sessões abertas. O link usa só `APP_ORIGIN` (ou `NEXT_PUBLIC_SITE_URL`), nunca o cabeçalho Host da requisição, que quem pede pode forjar. Em produção, sem uma das duas, a recuperação fica desligada. A resposta é a mesma e sai no mesmo tempo para e-mail com ou sem conta, porque a busca e o envio rodam depois da resposta.

Ao criar a conta, a pessoa recebe um link para confirmar o e-mail, válido por 7 dias e de uso único. Até confirmar, o painel mostra um aviso com Reenviar link. Trocar a senha pelo link do e-mail também confirma. Só o e-mail confirmado dá acesso à equipe que convidou a pessoa, e só se a empresa própria dela ainda estiver vazia. O e-mail confirmado também é exigido para abrir a página Plataforma.

## E-mail

O app envia e-mail próprio autenticado por SMTP, sem depender da plataforma de e-mail do processador. A configuração pode vir do ambiente do deploy (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_NAME`) ou da tela Mais, Plataforma, E-mail, onde a senha fica cifrada no banco. Ambiente completo tem precedência; ambiente parcial falha com motivo claro em vez de trocar de caixa em silêncio. Nenhuma credencial fica no código. Use subdomínio/caixa de disparo próprio e publique SPF, DKIM e DMARC do domínio para a confirmação cair na caixa de entrada, não no spam.

Na Hostinger, crie uma caixa como `nao-responda@seudominio.com.br` no hPanel e use `smtp.hostinger.com`, porta 465. A Hostinger proíbe envio em massa e limita o envio diário por plano, então este e-mail serve para confirmações, recuperação de senha e avisos transacionais, não para campanhas.

Pagamento confirmado enfileira `pagamento.recebido` na mesma transação do dinheiro. O consumidor abre um evento por destinatário (comprador e lojista), envia a confirmação com a marca do lojista e, para o lojista, bruto, taxas, líquido e data de disponibilidade. Falha de SMTP tenta de novo com espera crescente e, no limite, fica visível na fila de mortos. O webhook tenta enviar na hora e o cron horário de conciliação consome o que restar.

## Variáveis

`DATABASE_URL` é obrigatória em produção e opcional no desenvolvimento.

`TRUSTED_PROXY_HOPS` diz quantos proxies confiáveis ficam na frente do app. O padrão é 1, que serve à Vercel e à maioria das hospedagens. Com 0, o limite por IP fica desligado e só o limite por conta vale.

`RECEBEFACIL_SECRET` (mínimo de 32 caracteres) assina os links de pagamento e cifra as credenciais do Asaas guardadas no banco. Em produção ela é obrigatória. Trocá-la invalida os links já enviados e torna ilegíveis a chave e o token salvos, que o dono precisa informar de novo. No desenvolvimento, sem a variável, um segredo é gerado e guardado em `.secret` na pasta de dados.

`PLATFORM_OWNER_EMAILS` lista, separados por vírgula, os e-mails que podem abrir a página Plataforma (sem diferenciar maiúsculas). A demonstração pública nunca é dona.

`PLATFORM_OWNER_CODE` (mínimo de 12 caracteres) protege esses e-mails no primeiro cadastro, antes de o SMTP existir. Uma conta com e-mail da lista só nasce se quem cria informar este código em "Sou o dono da plataforma", e ela já nasce confirmada. Sem a variável, esses e-mails não conseguem criar conta.

`NEXT_PUBLIC_SITE_URL` é o endereço público do app, por exemplo `https://recebefacil.com.br`. Com ela, as prévias de link (Open Graph) usam endereço absoluto e o `robots.txt` aponta para o `sitemap.xml`. Sem ela, o sitemap sai vazio.

A demonstração pública (visitante sem login) é só leitura. Salvar qualquer coisa, inclusive pagar ou deixar contato no link de um produto da demonstração, mostra o aviso "Na demonstração nada é salvo. Crie sua conta grátis e teste por 14 dias." Quem quer testar de verdade usa os 14 dias grátis da própria conta.

Chave de API e token do Asaas não vão em variável de ambiente, nem no código, nem em arquivo. Elas são digitadas na página Plataforma e ficam cifradas no banco.

## Asaas

### Como o dinheiro anda

A cobrança é criada na conta Asaas da plataforma. Um split manda para a carteira do lojista tudo menos a margem da plataforma (padrão 1% no cartão mais R$ 0,50 por cobrança), e a margem é o que fica na conta da plataforma. O lojista não entrega a chave dele: cola uma vez, o app descobre a carteira e descarta a chave. Pix e boleto aparecem na página do RecebeFácil. O cartão é digitado só na fatura do Asaas, nunca aqui, e a fatura devolve o cliente para a página dele depois de pagar (`callback` com `successUrl` e `autoRedirect`, montado a partir de `APP_ORIGIN`). Dinheiro é inteiro em centavos por dentro e só vira reais na chamada ao Asaas.

### Configuração pelo dono da plataforma

1. Defina `RECEBEFACIL_SECRET`, `PLATFORM_OWNER_EMAILS` e `PLATFORM_OWNER_CODE` e publique. Crie sua conta em `/criar-conta` com o e-mail da lista e o código.
2. Abra Mais e depois Plataforma.
3. Comece pelo ambiente Sandbox. Crie uma conta em `https://sandbox.asaas.com`, gere uma chave de API e cole no campo Chave de API. A chave de Sandbox tem `_hmlg_` e a de Produção tem `_prod_`. O app recusa salvar uma chave no ambiente errado.
4. Clique em Gerar token, copie o token que aparece (ele só aparece uma vez) e salve.
5. Ao salvar, o app consulta a conta no Asaas, guarda a carteira da plataforma e mostra o nome da conta e o ambiente. Se o Asaas recusar, a configuração fica salva e o motivo aparece em Testar a conexão. O botão Testar conexão confere de novo. Os lojistas só veem o modo Integrado quando chave, token e carteira estão prontos.
6. No Asaas, abra Configurações da conta, Integrações, Webhooks e crie um webhook de cobranças e assinaturas. Use o endereço mostrado na página (`<seu domínio>/api/webhooks/asaas`), o token do passo 4, fila sequencial, e ative os eventos listados na página (veja a lista completa em Planos e assinatura abaixo).
7. No Asaas, abra Configurações da conta, Informações, e cadastre o site com o mesmo domínio de `APP_ORIGIN`. O Asaas só faz a volta automática da fatura para esse domínio. Sem ele, o cliente paga do mesmo jeito, mas fica na tela do Asaas.
8. Para ir à produção, troque o ambiente, cole a chave de produção, gere um novo token, salve e atualize o webhook no Asaas de produção. Trocar de ambiente solta as cobranças ainda abertas, os clientes do Asaas e as contas ligadas pelos lojistas, que precisam conectar de novo com chave de produção.

**Lista de IPs autorizados.** Se a conta Asaas tiver essa lista ligada, todo pedido que sai de um IP fora dela volta com `not_allowed_ip`, e o app mostra "IP deste servidor não está na lista de IPs autorizados". No Asaas, abra Integrações, Mecanismos de segurança, Lista de IPs autorizados e adicione o IP público de saída do servidor. Em produção o servidor precisa de IP de saída fixo. Na máquina local, o IP é o da sua internet e muda quando o provedor quiser. O mesmo vale para a conta própria que um lojista conecta: se ela tiver a lista ligada, o IP do servidor precisa estar lá também.

A taxa (0% a 20%) e os preços dos planos também ficam nessa página, junto com a lista de assinantes (empresa, plano, situação e próximo vencimento).

### Planos e assinatura

O RecebeFácil cobra uma mensalidade de cada lojista, pela mesma conta Asaas da plataforma.

| Plano | O que é | Preço |
| --- | --- | --- |
| Gestão | O lojista recebe do jeito dele e marca Recebi. Só a mensalidade. | `plan_gestao_cents` |
| Integrado | O cliente paga por Pix, boleto ou cartão e a baixa é automática. Mensalidade mais a margem da plataforma por pagamento recebido (1% no cartão + R$ 0,50 por cobrança). | `plan_integrado_cents` mais `margin_bp` e `margin_fixed_cents` |

Os preços e a taxa são editados em Mais, Plataforma. A página pública `/planos` (sem login) mostra os dois planos com esses valores, e o botão Contratar leva a `/assinatura?plano=gestao` ou `/assinatura?plano=integrado`.

**Teste grátis.** Toda empresa nova ganha 14 dias de teste, com tudo liberado, criado junto com a empresa. A demonstração pública não tem plano. Empresas criadas antes dos planos ganham o teste na migração.

**Contratar.** O lojista informa o CPF ou CNPJ da empresa (se faltar) e confirma. O app cria o cliente no Asaas (`organizations.asaas_customer_id`) e uma assinatura mensal na conta da plataforma (`POST /subscriptions`, `billingType` `UNDEFINED`, `externalReference` `sub:<id da empresa>`), e mostra as formas de pagar na própria página. Pix (QR Code e copia e cola) e boleto (linha digitável e PDF) ficam ali mesmo. O cartão abre a fatura do Asaas, que volta para `/assinatura` depois de pagar. A tela do Pix confere a cada 4 segundos e mostra o plano ativo assim que o pagamento entra. Trocar de plano muda o valor da mesma assinatura. Cancelar apaga a assinatura no Asaas, e o acesso segue até o fim do período pago.

**Situações.** `teste`, `aguardando_pagamento`, `ativa`, `inadimplente` e `cancelada`, lidas por `accessFor` junto com a data de hoje. Sem plano ativo, o teste vencido, a mensalidade em atraso depois do período pago e o plano cancelado depois do período bloqueiam só a criação de venda e de cobrança nova (aparece um aviso no topo com o botão Ver planos). Ver tudo, dar baixa, desfazer, recibos, links já enviados e o webhook continuam funcionando: o dinheiro do lojista nunca fica preso. O modo Integrado exige o plano Integrado em dia ou o teste ativo. Quem cai para Gestão mantém os links de pagamento já gerados, mas não gera novos pelo Asaas.

**Eventos do webhook** (o app só aceita estes, o resto é ignorado):

| Evento | Efeito na mensalidade |
| --- | --- |
| `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED` | Fatura paga, plano `ativa`, fim do período no vencimento mais um mês |
| `PAYMENT_OVERDUE` | Plano `inadimplente` |
| `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE`, `PAYMENT_AWAITING_CHARGEBACK_REVERSAL`, `PAYMENT_RECEIVED_IN_CASH_UNDONE` | Fatura estornada, e `inadimplente` se nenhum outro período pago cobrir hoje |
| `PAYMENT_DELETED` | Fatura em aberto marcada como cancelada |
| `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED` | Plano `cancelada`, com acesso até o fim do período pago |

Os mesmos eventos de `PAYMENT_*` já servem às cobranças dos lojistas. O prefixo `sub:` do `externalReference` separa as duas coisas. O corpo do evento só aponta a empresa: o que foi pago é sempre lido de novo no Asaas, e cada evento é gravado junto com o seu efeito, então repetições não contam duas vezes. Abrir Plano depois de pagar também confere as faturas no Asaas, o que cobre um webhook perdido.

### Conciliação

O webhook baixa as cobranças na hora. Para cobrir webhook perdido, `POST /api/cron/asaas` relê no Asaas as cobranças vivas e abertas sem conferência há mais de uma hora e baixa as que já foram pagas. A rota exige o cabeçalho `x-cron-secret`, que é um HMAC-SHA256 do `RECEBEFACIL_SECRET`. Para calcular o valor:

```bash
node -e "console.log(require('node:crypto').createHmac('sha256', process.env.RECEBEFACIL_SECRET).update('cron:asaas').digest('hex'))"
```

Agende uma chamada por hora (cron do servidor, GitHub Actions ou o agendador da hospedagem):

```bash
curl -X POST https://seu-dominio/api/cron/asaas -H "x-cron-secret: <valor calculado>"
```

Abrir a tela A receber também confere o Asaas em segundo plano, no máximo uma vez a cada 10 minutos por empresa.

Os lembretes são outra rotina, separada desta. O serviço `cron` da VPS (`deploy/cron.mjs`) chama `POST /api/cron/reminders` uma vez por dia, às 9h de Brasília (ou na hora de `REMINDER_HOUR_BRT`). Essa mesma rotina diária também envia por e-mail a retomada de orçamentos parados (até 3 retornos, nos dias 2, 5 e 9 depois do envio, dentro da validade). Ela não usa a API do WhatsApp nem a cota de mensagens.

### Observabilidade e alertas

`GET /api/health` responde só `{ ok: true }` (ou 503) para o monitor externo conferir app e banco, sem expor contagem nenhuma. O detalhe fica no cron horário autenticado: a resposta de `POST /api/cron/asaas` traz `health` com a fila (pendente, processando, concluído, morto, idade do pendente mais velho), a fila de mortos com motivo e os erros das últimas 24 horas por escopo. Fila de mortos, pendente esperando há mais de 1 hora e 10+ erros no mesmo escopo em 24 horas viram alerta em português simples no log estruturado e, se `ALERT_WEBHOOK_URL` estiver definida, num POST JSON para esse webhook. Segredo nunca vai em log nem em alerta: chave, token e senha são redigidos antes de gravar ou enviar.

### Segurança

O webhook confere o token em tempo constante antes de ler o corpo, aceita até 512 KB, grava o evento junto com o efeito dele numa transação e responde 503 quando falha, para o Asaas reenviar. O corpo do evento nunca decide o que foi pago: a cobrança é lida de novo no Asaas. Mensagens de erro do Asaas passam por limpeza e nunca repetem a chave.
