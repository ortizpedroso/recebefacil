# Ajustes jurídicos e de transparência — 23/12/2026

Base: análise jurídica preliminar recebida por Ortiz e briefing do advogado. Esta implementação é
estruturante e não substitui parecer formal de advogado OAB nem validação contábil CRC no go-live.

## O que entrou

- Contrato/termos e privacidade reescritos em `lib/legal.ts`: natureza SaaS + intermediação
  tecnológica, Asaas como instituição parceira que processa/liquida, papéis de lojista e comprador,
  tabela e motivo de cada taxa, mínimo mensal, pacotes/créditos, prazo/saque/KYC, retenção declarada,
  fundo de garantia como reserva da plataforma, chargeback/estorno como dívida do lojista, pausa por
  risco, categorias proibidas, encerramento/exportação, proibição de sublicenciamento/revenda,
  nota fiscal do lojista x nota da receita da plataforma e LGPD controlador/operador com subprocessadores.
- Explicações únicas em `lib/transparency.ts`, lidas por contrato, transparência, simulador, painel,
  saque, mensagens e checkout. Cada taxa diz o que é, por que o lojista paga e qual condição pode
  mudar prazo, saque ou liberação.
- Página pública de transparência e simulador com coluna “Por que você paga”, composição
  processamento + plataforma e condições de KYC/risco/disputa. Promessas absolutas foram trocadas por
  formulações condicionadas sem esconder a regra.
- Financeiro, saque e mensagens com motivo de mínimo, extrato, retenção, KYC, chargeback,
  antecipação, créditos e Pacote Automação.
- Checkout com lojista identificado por razão social/nome e CNPJ inteiro ou CPF mascarado,
  garantia/suporte do lojista, processador Asaas, descritor ASAAS + estabelecimento e frase única
  de nota fiscal ao comprador.

## Disputa por omissão do lojista

Regra documentada e exibida ao lojista: se o comprador pedir garantia, reembolso ou suporte e o
lojista não responder em até 72 horas úteis após o aviso, a plataforma pode mediar, registrar a
omissão e, quando a regra do meio de pagamento ou do contrato permitir, reembolsar e debitar/compensar
do lojista.

Limitação honesta: esta fatia não cria débito automático novo nem fila operacional de mediação.
Ela deixa a regra contratual e a comunicação prontas e seguras. Automatizar aviso, relógio de
72 horas úteis, mediação e débito exige desenho operacional próprio para não reembolsar sem prova,
sem saldo ou fora da regra do parceiro.

## Ainda depende de validação externa

- Advogado OAB revisar minuta final e contador CRC validar CNAE/regime/Fator R, segregação do split,
  base/fato gerador de créditos pré-pagos e consolidação da NFS-e da plataforma.
- Asaas confirmar BaaS, período de avaliação, 3DS, descritor, custos e limites vigentes no go-live.
- Meta/WhatsApp: verificação da empresa, número, templates e token.


## Escopo só pagamento/checkout (decisão avaliada com Ortiz)

- RecebeFácil não assume produto, estoque, frete de envio/reverso, coleta, avaria, prazo, troca ou devolução física.
- Físico: frete pode aparecer como item do lojista; plataforma não contrata transportadora nem garante entrega.
- Digital/serviço/assinatura: acesso após confirmação, revogável em reembolso/chargeback; conteúdo/garantia/suporte do lojista.
- Estorno financeiro só com aprovação do lojista, prazo legal/mediação ou chargeback, debitando o lojista.
- Custos não devolvidos claros antes: processamento não devolvido pelo parceiro, plataforma já apurada, antecipação contratada e mensagens consumidas.
- Exemplo de devolução física incluído em contrato e painel financeiro; aviso curto no checkout, cadastro de produto e e-mails de pagamento.


## Cancelamento sem erro da plataforma

- Arrependimento legal/garantia/cancelamento da política do lojista: prejuízo do lojista se não houver erro comprovado da plataforma.
- Fluxo, prazo de 72 horas úteis ou menor por lei/meio, custos consumidos, dívida/bloqueio/compensação, revogação digital e frete reverso físico em contrato e painel.
- Exemplo numérico: Pix R$ 100,00, taxa R$ 2,99, líquido R$ 97,01, reembolso integral gera débito de R$ 2,99 ao lojista, fora antecipação/mensagens consumidas.
- Plataforma só assume custo com erro comprovado dela, limitado ao prejuízo direto do erro.


## Cancelamento quando o lojista já sacou e não tem saldo

- Pedido vira disputa/mediação; lojista aceita ou contesta com prova em até 72 horas úteis ou prazo menor por lei/meio.
- Direito claro ou omissão: plataforma executa estorno devido; com saldo debita saldo; sem saldo pode adiantar só o necessário, com fundo como ponte.
- Adiantamento é crédito regressivo, não prejuízo assumido: débito visível, saque bloqueado, compensação automática, pausa de cartão por risco e cobrança/negativação após notificação se persistir.
- Conta nova tem retenção declarada ajudando; estabelecido tem retenção zero, mas limite de exposição e histórico valem.


## Arrependimento de 7 dias e retenção por risco

- Não implementada retenção geral de 7 dias para todos: conflitaria com liberação Pix/normal e retenção zero do estabelecido. Aguarda decisão final de Ortiz se quiser mudar o modelo.
- Regra preparada/documentada por risco: conta nova, alto ticket, físico sem rastreio ou histórico ruim pode reter declarado percentual/valor até entrega comprovada + 7 dias corridos, com valor/motivo/regra/data.
- Estabelecido segue liberação normal; cancelamento posterior vira débito/bloqueio/compensação.
- CDC art. 49 explicado em contrato/painel: 7 dias corridos da assinatura/recebimento, sem justificativa, devolução integral inclusive frete pago, frete reverso do fornecedor/lojista. Após 7 dias, só defeito/garantia/descumprimento/política do lojista via disputa. Digital consumido/personalizado sem promessa de exceção automática.


## Recomendação final incorporada: reserva por risco e markup no arrependimento

- Reserva declarada por risco, não geral. Conta nova/risco: 10% do líquido com data; cartão até 30 dias; Pix/boleto janela de arrependimento/entrega conforme tipo. Estabelecido baixo risco zero. Risco alto/chargeback pode voltar a 10-20% declarado.
- Comprador pede reembolso na plataforma; lojista tem 24h para agir em arrependimento legal; sem resposta, plataforma reembolsa integral conforme lei e debita lojista.
- Processador, antecipação e mensagens consumidas são do lojista. Markup RecebeFácil devolvido no arrependimento legal em 7 dias, para não lucrar sobre venda desfeita e competir com Cakto, sem prejuízo porque custo externo é do lojista.
- Chargeback/fraude/violação/fora do arrependimento: markup e custos podem ser cobrados do lojista. Saldo insuficiente: débito, saque bloqueado e compensação futura.
- Exemplo: Pix R$ 100, taxa R$ 2,99, líquido R$ 97,01; arrependimento legal devolve R$ 100 ao comprador e R$ 1,00 de markup, lojista fica com R$ 1,99 do processador. Cartão R$ 100: markup R$ 2,50 devolvido, processador R$ 3,48 do lojista.


## Lojista que some com débito

- Asaas/parceiro pode oferecer régua/negativação Serasa por cobrança, mas não cobra automaticamente dívida do lojista com a plataforma nem garante recebimento.
- Fluxo: gerar cobrança da dívida contra lojista, régua e-mail/WhatsApp/SMS, negativação após notificação/prazo legal com custo repassado quando contrato permitir, protesto/judicial pela RecebeFácil.
- Mitigações: KYC forte, limite de exposição por histórico, reserva por risco, fundo ponte, pausa, garantia/aval para alto volume se advogado validar. Sem promessa de recuperação garantida.
