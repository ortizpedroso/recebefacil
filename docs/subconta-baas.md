# Subconta BaaS do Asaas

Fonte: documentação oficial do Asaas (docs.asaas.com), consultada em 24/12/2026:
criação de subcontas com BaaS, criar subconta, onboarding e envio de documentos
via link, eventos para verificar situação da conta e gerenciamento de
permissões de chave de API.

## O que o Asaas exige

- BaaS (antigo white-label) precisa estar alinhado e habilitado antes pelo
  gerente de contas, na conta-pai PJ. Criar conta sem essa habilitação gera
  subconta fora da estrutura BaaS: o titular recebe acesso e comunicação do
  Asaas. Em sandbox, o BaaS é configurado na conta de testes.
- Em produção, a operação entra no período de avaliação regulatória: até 10
  subcontas, até R$ 2.000 em cobranças por subconta, até 60 dias.
- A subconta pode nascer com `webhooks` configurados no `POST /v3/accounts`.
  Para acompanhar onboarding e aprovação, os eventos `ACCOUNT_STATUS_*` são
  os obrigatórios; aprovação final é `ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED`
  (ou `general = APPROVED` em `GET /v3/myAccount/status`).
- `taxRegime` é opcional e só para CNPJ: `MEI`, `NATIONAL_SIMPLE`,
  `NORMAL_REGIME` ou `UNKNOWN`. `loginEmail` é o e-mail de login; sem ele,
  vale o `email`.
- `accessTokenConfig.permissions` limita a chave criada com a subconta. Sem
  a lista, a chave nasce com todas as permissões em `READ_WRITE`.
- Documentos: esperar ao menos 15 segundos após criar, consultar
  `GET /v3/myAccount/documents`. Grupo com `onboardingUrl` é enviado pelo
  link externo (documento e selfie); nunca pelo upload da API. Grupo sem
  `onboardingUrl` aceita `POST /v3/myAccount/documents/{id}` (upload ainda
  não implementado aqui). Análise pode levar até 48 horas.

## Como ficou no RecebeFácil

- Flag `ASAAS_BAAS_ENABLED` desligada por padrão: sem ela, a abertura de
  subconta segue exatamente como antes (só ganham `loginEmail` explícito e
  `taxRegime` quando o lojista PJ informa).
- Com a flag ligada, a abertura falha fechada se faltar `APP_ORIGIN` pública
  em HTTPS, token do webhook na tela Plataforma ou `PLATFORM_OWNER_EMAILS`:
  nenhuma conta nasce "quase BaaS" em silêncio.
- Payload BaaS: um webhook `SEQUENTIALLY` para `/api/webhooks/asaas` com o
  token já configurado, só eventos `ACCOUNT_STATUS_*` (cobrança nasce na
  conta da plataforma, então evento de pagamento continua vindo de lá), e
  chave com menor privilégio: `ACCOUNT_INFO:READ`,
  `ACCOUNT_DOCUMENT:READ_WRITE`, `FINANCIAL_TRANSACTION:READ` e
  `TRANSFER:READ_WRITE` — o que a plataforma usa hoje em nome da subconta
  (status, documentos, saldo e saque). Recurso novo em nome da subconta
  (antecipação, nota fiscal) precisa de permissão nova na chave.
- O webhook trata `ACCOUNT_STATUS_*` com a mesma idempotência dos demais
  eventos e atualiza o status guardado, incluindo `encerrada`
  (`ACCOUNT_STATUS_DISABLED`) e confirmação anual vencida como pendência.
- A tela Recebimentos mostra documentos pendentes e o botão para o
  `onboardingUrl` quando o Asaas libera o link (só link do próprio Asaas
  vira destino).

## Validação pendente (sandbox, antes de ligar em produção)

1. Habilitar o BaaS na conta sandbox e ligar `ASAAS_BAAS_ENABLED=1` só lá.
2. Abrir subconta de teste e conferir: webhook criado, eventos
   `ACCOUNT_STATUS_*` chegando, status convergindo sem abrir a tela.
3. Conferir se as permissões da chave bastam para status, documentos, saldo
   e saque no sandbox real; ajustar a lista se o Asaas recusar algo.
4. Conferir o host real do `onboardingUrl` e o fluxo de documento/selfie.
5. Produção só depois da resposta do gerente (BaaS, avaliação regulatória,
   taxa de subconta) e da validação acima.
