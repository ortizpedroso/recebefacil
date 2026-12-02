---
titulo: Venda por link, régua de cobrança e nota fiscal pendente
tipo: mudanca
status: aprovada
data: 2026-11-29
objetivo: "Vender por link de autoatendimento com baixa na confirmação, cobrar com lembretes automáticos por WhatsApp real, e criar nota fiscal pendente quando a venda quita. Execução em três fases."
estado_atual: "A venda é feita em três passos e baixa estoque na criação via consumeStock (lib/ledger.ts:92, :151). Só produto rastreia estoque (lib/labels.ts:62). O checkout exige cobrança existente e usa externalReference igual ao id da cobrança (lib/asaas-checkout.ts:121, :167). O webhook baixa via settleFromAsaas e desfaz via undoFromAsaas (lib/asaas-webhook.ts:166, lib/asaas-settle.ts:42, :68). O status aberto é pendente ou parcial (lib/status.ts:21). A nota exige number, series, accessKey e issuedAt (lib/schema.ts:306). A multa é de até 2% e o juro é mensal rateado por 30 dias (lib/late.ts:21)."
requisitos:
  - id: REQ-001
    fase: 1
    titulo: Gerar link de produto
    status: pendente
    criterio: "Dado um produto ativo com preço de R$ 100,00 e permissão catalogo.gravar, quando o vendedor aciona copiar link, então o servidor gera uma URL /pagar/{token} cujo token assina 'produto:' + id do produto."
    dados:
      entrada: "CatalogItem { id, organizationId, name, priceCents, category }"
      saida: "URL /pagar/{signToken('produto:' + id)}"
    erros:
      - status: 404
        corpo: "produto inativo ou inexistente não gera link"
    arquivos: [lib/pay-link.ts, components/product-dialog.tsx, app/(painel)/produtos/page.tsx]
    regras: "O token nasce no servidor, nunca no cliente. Categoria imóvel também gera link; a página decide o formulário."

  - id: REQ-002
    fase: 1
    titulo: Página do link mostra produto e formulário
    status: pendente
    criterio: "Dado um token de produto válido, quando um visitante abre /pagar/{token}, então a página mostra foto, nome, descrição e o preço de R$ 100,00, e um formulário com nome, WhatsApp e CPF/CNPJ, com a dica 'Preencha para emitir sua nota fiscal'."
    dados:
      entrada: "token de produto assinado"
      saida: "página com CatalogItem + formulário vazio"
    erros:
      - status: 404
        corpo: "token inválido ou produto inativo devolve notFound"
    arquivos: [app/pagar/[token]/page.tsx, lib/pay-page.ts, components/pay-online.tsx]
    regras: "Lojista sem Asaas mostra a chave Pix manual (app/pagar/[token]/page.tsx:67). O prefixo 'produto:' desvia antes de tratar como chargeId (lib/pay-page.ts:40). A página cumprimenta 'Olá!' genericamente, sem mostrar o nome de um cliente reaproveitado por CPF."

  - id: REQ-003
    fase: 1
    titulo: Formulário cria cliente, venda e cobrança
    status: pendente
    criterio: "Dado o formulário com nome, WhatsApp válido, CPF/CNPJ válido e estoque suficiente, quando o comprador envia, então o servidor cria ou reusa o cliente por (organizationId, documento), cria a venda à vista de quantidade 1, vencimento hoje e origem 'link', sem baixar estoque, cria a cobrança pendente, e devolve o token da cobrança."
    dados:
      entrada: "BuyerInput { nome, whatsapp, document, catalogItemId }"
      saida: "{ ok: true, chargeToken: signToken(chargeId) }"
    erros:
      - status: 400
        corpo: "{ ok: false, error: 'dados incompletos' }"
      - status: 400
        corpo: "{ ok: false, error: 'CPF ou CNPJ inválido' }"
      - status: 400
        corpo: "{ ok: false, error: 'estoque insuficiente' }"
      - status: 400
        corpo: "{ ok: false, error: 'seu plano não permite vender agora' }"
    arquivos: [app/pagar/[token]/actions.ts, lib/ledger.ts, lib/plan.ts, lib/billing.ts]
    regras: "O valor vem do priceCents lido no servidor. Documento comparado com onlyDigits. Cliente existente mantém o WhatsApp já cadastrado. O estoque é pré-checado aqui e baixado só na confirmação (REQ-005). A criação da venda não chama consumeStock para origem 'link'."

  - id: REQ-004
    fase: 1
    titulo: Checkout reaproveita startCheckout
    status: pendente
    criterio: "Dado o token da cobrança de R$ 100,00 e o método Pix, quando o comprador confirma, então o sistema chama startCheckout, cria a cobrança no Asaas de R$ 100,00 com externalReference igual ao id da cobrança e devolve o QR Code."
    dados:
      entrada: "{ chargeToken, method: pix|cartao, document }"
      saida: "CheckoutView { kind: pix|card, valueCents }"
    erros:
      - status: 400
        corpo: "{ ok: false, error: 'CPF ou CNPJ inválido. Confira os números.' }"
    arquivos: [lib/asaas-checkout.ts, app/pagar/[token]/actions.ts, components/pay-online.tsx]
    regras: "Boleto é removido do link de produto no código: PAY_METHODS do link vira só pix e cartao, e o cartão usa billingType CREDIT_CARD, não UNDEFINED (lib/asaas-checkout.ts:18, :26). O checkout exige o plano Integrado (lib/asaas-checkout.ts:129)."

  - id: REQ-005
    fase: 1
    titulo: Webhook baixa a cobrança e o estoque
    status: pendente
    criterio: "Dado o webhook PAYMENT_RECEIVED ou PAYMENT_CONFIRMED de uma venda de origem 'link', quando o Asaas confirma, então settleFromAsaas registra o recebimento, a cobrança fica paga, e o produto tem o estoque reduzido em 1; se o estoque zerar, o produto deixa de aparecer disponível."
    dados:
      entrada: "chargeId + saleId"
      saida: "cobrança paga + estoque reduzido ou produto indisponível"
    arquivos: [lib/asaas-webhook.ts, lib/asaas-settle.ts, lib/ledger.ts]
    regras: "A baixa usa consumeStock dentro de um savepoint: se falhar por corrida de estoque, o pagamento já registrado não desfaz, e o erro é registrado. Serviço e produto sem controle de estoque não baixam."

  - id: REQ-006
    fase: 1
    titulo: Estorno reverte venda e estoque
    status: pendente
    criterio: "Dado o webhook PAYMENT_REFUNDED de uma venda de origem 'link' já baixada, quando o Asaas notifica, então reverseCharge reverte o recebimento, a venda cancela e o estoque baixado é devolvido uma única vez."
    dados:
      entrada: "evento undo com paymentId"
      saida: "recebimento revertido + venda cancelada + estoque devolvido"
    arquivos: [lib/asaas-settle.ts, lib/ledger.ts]
    regras: "Os eventos CHARGEBACK_DISPUTE, AWAITING_CHARGEBACK_REVERSAL e RECEIVED_IN_CASH_UNDONE também desfazem. A devolução de estoque é idempotente: só devolve se houve baixa na confirmação, verificada pelo registro de stock_moves. Não toca nota fiscal, que é da fase 3."

  - id: REQ-007
    fase: 1
    titulo: Categoria imóvel vira formulário de interesse
    status: pendente
    criterio: "Dado um produto de categoria imóvel, quando o visitante abre o link, então a página mostra o produto e um formulário de interesse com nome, WhatsApp e mensagem, sem iniciar pagamento, e grava o lead."
    dados:
      entrada: "LeadInput { nome, whatsapp, mensagem, organizationId, catalogItemId }"
      saida: "lead gravado na tabela leads"
    erros:
      - status: 400
        corpo: "{ ok: false, error: 'dados incompletos' }"
    arquivos: [app/pagar/[token]/page.tsx, app/pagar/[token]/actions.ts, lib/lead.ts (novo), lib/schema.ts, lib/sql.ts]
    regras: "O lead é listado no painel do vendedor. O vendedor lê nome, WhatsApp e mensagem; documento, se houver, é mascarado para quem não tem clientes.dados."

  - id: REQ-008
    fase: 1
    titulo: Proteção do formulário público
    status: pendente
    criterio: "Dado um formulário público, quando um mesmo IP envia mais de 10 pedidos em uma hora, então os envios seguintes são recusados."
    erros:
      - status: 429
        corpo: "{ ok: false, error: 'limite de envios atingido' }"
    arquivos: [app/pagar/[token]/actions.ts, lib/rate-limit.ts (novo)]
    regras: "Sem captcha nesta entrega. O limite é por IP, em memória."

  - id: REQ-009
    fase: 2
    titulo: Rotina diária de lembretes
    status: pendente
    criterio: "Dado o endpoint POST /api/cron/reminders com x-cron-secret válido, quando a rotina roda uma vez por dia, então ela varre as cobranças abertas de cada organização no fuso dela e gera os lembretes devidos."
    dados:
      entrada: "header x-cron-secret"
      saida: "relatório com contagem de lembretes"
    erros:
      - status: 401
        corpo: "{ error: 'Não autorizado.' }"
    arquivos: [app/api/cron/reminders/route.ts (novo), lib/reminder.ts (novo)]
    regras: "O segredo reusa cronSecret (lib/secret.ts:51). A origem do link vem de uma variável de ambiente por deploy."

  - id: REQ-010
    fase: 2
    titulo: Lembretes antes, no dia e depois
    status: pendente
    criterio: "Dado uma cobrança aberta de R$ 100,00, quando a rotina roda, então ela gera um lembrete 3 dias antes, um no dia e um 2 dias depois; o de depois mostra R$ 102,07, soma de multa de R$ 2,00 e juros de R$ 0,07."
    arquivos: [lib/reminder.ts (novo), lib/messages.ts, lib/late.ts]
    regras: "Cada etapa sai uma única vez por cobrança. Se a rotina falhar um dia, ela recupera as etapas vencidas no dia seguinte. O texto usa o total com multa e juros, não só o principal."

  - id: REQ-011
    fase: 2
    titulo: Lembrete respeita cobrança fechada, sem WhatsApp e opt-out
    status: pendente
    criterio: "Dado uma cobrança paga, cancelada, de cliente sem WhatsApp válido, com opt-out ativo ou de venda de origem 'link', quando a rotina roda, então nenhum lembrete é gerado."
    dados:
      entrada: "Charge { status, clientId } + Clients { whatsapp, optOutReminders }"
      saida: "nenhum lembrete"
    arquivos: [lib/reminder.ts (novo), lib/schema.ts, lib/sql.ts]
    regras: "Aberta significa isOpen (lib/status.ts:21). WhatsApp válido tem 10 dígitos ou mais. Dedupe por cobrança mais etapa, em tabela de lembretes."

  - id: REQ-012
    fase: 2
    titulo: Elegibilidade da régua
    status: pendente
    criterio: "Dado uma organização com plano bloqueado ou a demonstração pública, quando a rotina roda, então nenhum lembrete é enviado para ela."
    arquivos: [lib/reminder.ts (novo), lib/billing.ts, lib/onboarding.ts]

  - id: REQ-017
    fase: 2
    titulo: Envio real pelo WhatsApp Cloud API
    status: pendente
    criterio: "Dado um lembrete gerado, quando a régua envia, então a mensagem sai pelo WhatsApp Cloud API da Meta usando o token e o phone_number_id da plataforma, com um template aprovado, e o status de entrega chega por webhook; falha entra em retry com limite de 3 tentativas."
    dados:
      entrada: "cliente.whatsapp + corpo + token + phone_number_id"
      saida: "mensagem enviada + status de entrega"
    erros:
      - status: 400
        corpo: "{ ok: false, error: 'WhatsApp não configurado' }"
    arquivos: [lib/whatsapp.ts (novo), lib/reminder.ts (novo), lib/platform-settings.ts, lib/crypto.ts, app/api/webhooks/whatsapp/route.ts (novo)]
    regras: "O token é único da plataforma, cifrado como as demais credenciais (lib/crypto.ts). O template é pré-aprovado pela Meta."

  - id: REQ-013
    fase: 1
    titulo: Schema de origem, tabelas novas e nota
    status: pendente
    criterio: "Dado a migração aplicada, quando o schema sobe, então fiscal_documents aceita number, series, accessKey e issuedAt nulos e ganha clientDocument; sales ganha source; clients ganha optOutReminders; e as tabelas leads e reminder_log existem com seus índices únicos."
    dados:
      entrada: "migração em lib/sql.ts"
      saida: "colunas, tabelas e índices aplicados"
    arquivos: [lib/schema.ts, lib/sql.ts]
    regras: "O índice único de fiscal_documents é recriado por drop e create, valendo só quando number não é nulo. leads e reminder_log carregam organization_id."

  - id: REQ-014
    fase: 3
    titulo: Venda quitada cria nota pendente
    status: pendente
    criterio: "Dado o pagamento aplicado via applyPayment, quando a venda quita, então o sistema cria uma nota fiscal com status pendente, com o documento do cliente e o total da venda, uma única vez por venda."
    dados:
      entrada: "venda quitada + client.document"
      saida: "fiscal_document com status pendente"
    arquivos: [lib/ledger.ts, lib/fiscal.ts (novo), app/actions.ts]
    regras: "A nota é por venda (saleId). A criação usa savepoint para não desfazer o pagamento se falhar. A emissão manual converte a nota pendente em emitida, sem criar segunda nota."

  - id: REQ-015
    fase: 3
    titulo: Nota pendente na tela fiscal
    status: pendente
    criterio: "Dado uma nota pendente, quando um usuário abre a tela fiscal, então a nota aparece com status pendente e campos number, accessKey e issuedAt vazios, e só administrador ou financeiro com fiscal.emitir age sobre ela."
    arquivos: [app/(painel)/fiscal/page.tsx, lib/fiscal.ts (novo)]

  - id: REQ-016
    fase: 3
    titulo: Privacidade de lead e documento fiscal
    status: pendente
    criterio: "Dado um pedido de apagamento de um lead ou cliente, quando o dono da organização com clientes.dados aciona, então o lead é apagado, o documento fiscal é anonimizado, e o opt-out de lembrete impede novos envios."
    dados:
      entrada: "clienteId ou leadId"
      saida: "lead apagado + documento anonimizado + optOutReminders ativado"
    arquivos: [lib/privacy.ts, lib/lead.ts (novo), lib/fiscal.ts (novo)]
    regras: "O apagamento segue a LGPD. O lead é apagado; o documento fiscal é mantido por retenção legal (lib/legal.ts:147), mas o opt-out é lido pela régua (REQ-011)."

  - id: REQ-018
    fase: 4
    titulo: Parcelamento no link de produto
    status: pendente
    criterio: "Dado um produto com parcelamento máximo configurado de 1 a 12, quando o comprador escolhe N parcelas no link, então a venda de N=1 é à vista e a de N>1 é parcelada, com N cobranças iguais, a primeira vencendo hoje e as demais a cada 30 dias; Pix converte a venda parcelada para à vista com o total; cartão manda installmentCount=N ao Asaas."
    dados:
      entrada: "catalogItem.maxInstallments + BuyerInput.installments"
      saida: "venda à vista ou parcelada com N cobranças"
    arquivos: [lib/schema.ts, lib/sql.ts, lib/tenant.ts, lib/pay-buyer.ts, lib/plan.ts, lib/schedule.ts, components/product-dialog.tsx, components/product-forms.tsx, lib/asaas-checkout.ts]
    regras: "O resto da divisão fica na primeira parcela. O estoque baixa na primeira parcela paga. O webhook do cartão parcelado liquida as N cobranças de uma vez (uma cobrança Asaas com installmentCount)."

  - id: REQ-019
    fase: 4
    titulo: Taxas reais do Asaas e acréscimo de parcelamento
    status: pendente
    criterio: "Dada a tabela oficial do Asaas (Pix e boleto R$ 1,99; cartão R$ 0,49 mais 2,99% à vista, 3,49% de 2 a 6, 3,99% de 7 a 12 e 4,29% de 13 a 21; antecipação 1,25% a.m. à vista e 1,70% a.m. parcelado), quando o comprador parcela o cartão, então ele paga um acréscimo igual ao custo real do Asaas (delta de processamento mais antecipação) mais o que a margem da plataforma passa a cobrar sobre o acréscimo, de modo que o líquido COMPLETO do lojista (já descontadas as taxas do Asaas, a antecipação e a margem da plataforma) é igual ao de uma venda à vista."
    dados:
      entrada: "baseCents + installments + margem da plataforma (marginBp e marginFixedCents)"
      saida: "acréscimo em centavos que equaliza o líquido, incluindo a margem da plataforma"
    arquivos: [lib/fees.ts, lib/asaas-fees.ts (novo), lib/pay-buyer.ts, components/product-forms.tsx, app/pagar/[token]/page.tsx]
    regras: "O acréscimo é o menor total T >= base tal que netReal(T, N) >= netReal(base, 1), com netReal(gross, n) = gross - processamento(gross, n) - antecipação(gross, n) - margem(gross), e margem(gross) = marginFixedCents + gross x marginBp / 10000 (a parte percentual só no cartão). Como a margem percentual cresce com o acréscimo, ela entra na equalização; sem isso o lojista recebe cerca de 1% do acréscimo a menos no parcelado. A margem vem de platform-settings (defaults 100 bp e R$ 0,50) e é a mesma no cálculo do servidor (lib/pay-buyer.ts) e no seletor de parcelas da página. Valores de referência para R$ 100 com a margem default: 2x R$ 1,86; 6x R$ 5,57; 7x R$ 7,10; 12x R$ 12,25, com tolerância de 1 centavo (sem a margem seriam R$ 1,84; R$ 5,52; R$ 7,02; R$ 12,11). À vista e Pix não têm acréscimo."

  - id: REQ-020
    fase: 4
    titulo: Margem da plataforma embutida e visível
    status: pendente
    criterio: "Dada a margem da plataforma configurável (1 ponto percentual sobre taxas percentuais e R$ 0,50 sobre taxas fixas), quando qualquer valor é exibido, então o total já inclui a margem embutida, e o simulador mostra o detalhamento com a taxa do Asaas e a margem da plataforma separadas, sempre visíveis ao cliente."
    dados:
      entrada: "margem configurável (percentualBp + fixoCents)"
      saida: "totais embutidos + detalhamento na simulação"
    arquivos: [lib/fees.ts, lib/platform-settings.ts, components/platform-form.tsx, app/(painel)/(ajustes)/saque/page.tsx]
    regras: "Pix e boleto somam R$ 0,50; cartão soma 1 ponto percentual mais R$ 0,50 na parte fixa. A margem é única da plataforma e configurável pelo dono. O comprador nunca vê a taxa como linha separada; o lojista vê o detalhamento no simulador. Pendência de validação no sandbox: na antecipação automática com split fixo, o Asaas considera a maior taxa aplicável ao cartão; conferir o valor líquido efetivo com a chave real antes de produção."
premissas:
  - "Premissa: o link de produto é privado, sem vitrine pública."
  - "Premissa: o estoque baixa na confirmação do pagamento, não na criação, para a venda de origem 'link'."
  - "Premissa: a venda por link é à vista ou parcelada, conforme a escolha do comprador; a régua não se aplica a ela."
  - "Premissa: o checkout online exige o plano Integrado; o Gestão mostra a chave Pix manual."
  - "Premissa: no estorno, a venda cancela e o estoque baixado é devolvido uma vez."
  - "Premissa: o pagamento do link é Pix e cartão via Asaas; boleto fica de fora."
  - "Premissa: a nota fiscal fica pendente e não é transmitida; a emissão via Asaas ou prefeitura fica para uma fase futura."
  - "Premissa: o token do WhatsApp é único da plataforma, com template pré-aprovado pela Meta."
  - "Premissa: a origem do link nos lembretes vem de uma variável de ambiente por deploy."
  - "Premissa: as taxas do Asaas e a margem da plataforma são embutidas no preço; o detalhamento fica visível ao lojista no simulador."
fora_de_escopo:
  - Vitrine pública de produtos.
  - Transmissão da NFS-e para prefeitura ou via Asaas.
  - Order bump e contagem regressiva no checkout.
  - Boleto no link de produto.
  - Programa de afiliados.
  - Captcha no formulário público.
fontes:
  - https://docs.asaas.com/reference/criar-nova-cobranca
  - https://docs.asaas.com/reference/webhooks-para-cobrancas
  - https://developers.facebook.com/docs/whatsapp/cloud-api
---

# Venda por link, régua de cobrança e nota fiscal pendente

O objetivo é fechar o ciclo Cobrar, Receber e Emitir Nota em cima do que já existe. A execução é em três fases. O estado atual está no código, resumido no cabeçalho.

## Estado atual

O sistema é uma aplicação web de gestão de vendas, parcelas e recebimentos, multi-inquilino, com integração ao Asaas. O dinheiro é inteiro em centavos. As datas são texto ISO. O estoque baixa na criação da venda, só para produto, via consumeStock. O checkout do Asaas exige cobrança existente, e o webhook baixa ou desfaz via settle e undo. A nota fiscal é demonstrativa e exige número, série, chave e data.

## Fase 1. Link de produto

O vendedor cadastra o produto e ganha um botão de copiar link. O link leva a uma página com foto, nome, descrição e preço, e um formulário com nome, WhatsApp e CPF/CNPJ.

A ordem importa. No envio do formulário, o servidor pré-checa o estoque, cria ou reusa o cliente pelo documento, cria a venda à vista de origem link e a cobrança pendente, sem baixar estoque. O checkout cria a cobrança no Asaas com o id dela como externalReference. O webhook baixa a cobrança e só então consome o estoque. Se zerar, o produto deixa de aparecer disponível. O estorno devolve o estoque uma única vez.

Para produto de categoria imóvel, o formulário vira de interesse, sem pagamento. O vendedor fecha pelo fluxo atual.

## Fase 2. Régua de cobrança

Uma rotina diária, protegida por segredo, varre as cobranças abertas no fuso de cada empresa e envia lembretes pelo WhatsApp Cloud API da Meta. Três dias antes, no dia e dois dias depois com multa e juros. Cobranças fechadas, sem WhatsApp, com opt-out, de venda por link ou de empresa bloqueada ficam de fora. Cada etapa sai uma vez por cobrança.

## Fase 3. Nota fiscal pendente

Quando a venda quita, o sistema cria a nota com o documento do cliente e o total, em estado pendente. Ela aparece na tela fiscal. A emissão real fica para uma fase futura.
