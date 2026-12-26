// Explicações únicas de taxa, motivo e condição (ajustes jurídicos e de transparência, 23/12/2026).
// Contrato, página pública, simulador, painel e checkout leem daqui para nunca prometer absoluto
// onde existe exceção operacional: KYC, risco, chargeback, avaliação do parceiro ou prazo do meio.

export const FEE_REASONS = {
  processing:
    "Taxa de processamento: paga a instituição parceira que processa o pagamento, mantém a subconta, liquida o valor e assume a infraestrutura de Pix, boleto, cartão, antifraude e 3DS quando aplicável.",
  platform:
    "Taxa da plataforma: paga o RecebeFácil pelo checkout, painel financeiro, área de membros, recuperação, suporte e operação do produto. É a receita da plataforma sobre a venda, separada do valor do lojista.",
  anticipationFinancial:
    "Antecipação financeira: custo de receber antes do prazo normal do cartão. Só existe se o lojista escolher antecipar.",
  anticipationPlatform:
    "Antecipação da plataforma: margem aberta sobre a antecipação, que ajuda a financiar o fundo de garantia interno. Só existe se o lojista escolher antecipar.",
  monthlyMinimum:
    "Mínimo mensal abatível: sustenta a conta ativa quando as taxas do mês são baixas. Ele é abatido das taxas da plataforma do mês; quem vende o suficiente não paga diferença.",
  automation:
    "Pacote Automação: paga a franquia mensal de mensagens e automações do mês. Créditos do pacote não acumulam para o mês seguinte.",
  whatsappCredits:
    "Créditos de WhatsApp: pagam mensagens oficiais por tipo. Sem saldo não envia; o crédito só é consumido quando a Meta confirma entrega ou leitura, conforme a regra do tipo.",
  withdrawal:
    "Saque por Pix sem tarifa da plataforma a partir de R$ 1,00, respeitados saldo disponível, conta aprovada, KYC, bloqueios de risco/disputa e limites operacionais do parceiro.",
  retention:
    "Retenção declarada: 10% do líquido em conta nova ou risco, com data de liberação. Reserva declarada por risco: estabelecido limpo tem reserva zero. Conta nova ou risco pode ter retenção com valor, motivo, regra e data; indício forte trava venda, vitrine, afiliação e saque até resolver clientes, com retenção proporcional até 120 dias ou 180 em fraude/pirataria/escala e revisão a cada 30 dias.",
  chargeback:
    "Estorno, reembolso, chargeback e multas da venda são dívida do lojista: podem ser abatidos de vendas futuras, bloquear saque até quitar e gerar cobrança regressiva após as notificações legais.",
  kyc:
    "KYC e análise da conta: enquanto a verificação não aprova, o lojista pode receber conforme a regra do parceiro, mas o saque só libera depois da aprovação.",
  settlement:
    "Prazo de liberação: Pix fica disponível após a confirmação do meio; boleto após a compensação; cartão segue a agenda por parcela ou a antecipação opcional, sempre sujeito a análise de risco e disputa.",
} as const;

export const PUBLIC_CLAIMS = {
  noArbitraryHold:
    "Saque sem trava arbitrária para operações regulares. Regras transparentes de reserva e proteção antifraude: qualquer retenção ou bloqueio mostra valor, motivo, regra e data prevista de liberação.",
  openFees:
    "Composição de tarifas exibida antes da venda e no extrato, sujeita a antecipação opcional, disputas e ajustes de custo do parceiro avisados em nova versão da tabela.",
  humanSupport:
    "Atendimento humano em horário comercial, com canais assíncronos fora dele.",
  descriptor:
    "No cartão, a fatura do comprador pode mostrar ASAAS + nome do estabelecimento cadastrado. Avise seu cliente para ele reconhecer a compra.",
  processor:
    "Você compra do lojista identificado, com pagamento e entrega acompanhados pela RecebeFácil. O processamento e a liquidação são feitos por instituição parceira regulada, identificada onde a regulação exigir e nos termos do lojista.",
  buyerNote:
    "A nota fiscal desta compra é emitida pelo lojista que vendeu o produto/serviço.",
} as const;

export const SCOPE_POLICY = {
  paymentOnly:
    "Escopo só pagamento/checkout: o RecebeFácil cuida do pagamento, do checkout, do extrato e dos avisos da cobrança. Produto, estoque, frete de envio, frete reverso, coleta, avaria, prazo de entrega, troca, devolução física e comunicação com o comprador são responsabilidade do lojista.",
  physical:
    "Produto físico: o checkout pode mostrar frete como item cobrado pelo lojista, mas o RecebeFácil não contrata transportadora, não coleta, não armazena e não garante entrega, troca ou devolução. Quem promete prazo e resolve avaria, extravio ou devolução é o lojista.",
  digital:
    "Produto digital/serviço/assinatura: o acesso configurado pelo lojista é liberado após a confirmação do pagamento e pode ser revogado em reembolso, estorno ou chargeback. Conteúdo, garantia, suporte e reembolso são do lojista; a plataforma só executa o estorno financeiro nas regras do contrato.",
  refundExecution:
    "A plataforma só executa estorno financeiro quando o lojista aprovar, quando prazo legal ou mediação exigir, ou quando ocorrer chargeback/estorno do meio de pagamento, debitando ou compensando o lojista. A plataforma não recebe produto devolvido nem paga frete reverso pelo lojista.",
  refundCosts:
    "Custos não devolvidos em estorno/reembolso: taxa de processamento que o parceiro não devolver, markup fora do arrependimento legal ou em chargeback/fraude/violação, antecipação já contratada e mensagens/créditos já consumidos são custo do lojista, exibidos antes da venda e no extrato. Se o parceiro devolver algum valor, ele volta ao lojista no lançamento de reverso.",
  returnExample:
    "Exemplo de devolução física: comprador pede devolução ao lojista; o lojista informa endereço/coletagem e paga ou combina o frete reverso conforme a lei e a política dele; recebido/conferido o produto ou vencido o prazo legal, o lojista aprova o reembolso e a plataforma executa só o estorno financeiro, debitando o lojista e mantendo os custos não devolvidos acima.",
  buyer:
    "Quem vende, entrega e atende troca/devolução é o lojista identificado acima. O RecebeFácil cuida só do pagamento/checkout; para produto, frete, prazo, troca ou devolução, fale com o lojista.",
} as const;

export const CANCELLATION_POLICY = {
  merchantLoss:
    "Cancelamento sem erro da plataforma: se o comprador exercer arrependimento legal, garantia ou cancelamento previsto na política do lojista, e não houver erro comprovado do RecebeFácil, o prejuízo externo é do lojista. O processador prestou o serviço e não absorve custo da venda desfeita. No arrependimento legal dentro de 7 dias, a RecebeFácil devolve o próprio markup para não lucrar sobre venda desfeita; isso não gera prejuízo porque custo do processador, antecipação e mensagens consumidas continuam do lojista.",
  flow:
    "Fluxo de reembolso: o comprador pede na plataforma ou direto ao lojista. Em arrependimento legal, o lojista tem 24 horas para agir; sem resposta, a plataforma reembolsa o comprador integralmente conforme a lei e debita/compensa o lojista. Em garantia, defeito ou política do lojista, vale prazo curto de até 72 horas úteis ou menor se a lei ou o meio exigir.",
  costs:
    "Custos: processador não devolvido pelo parceiro, antecipação já contratada, mensagens e demais custos já consumidos são do lojista. Markup RecebeFácil é devolvido no arrependimento legal dentro de 7 dias. Em chargeback, fraude, violação ou cancelamento fora do arrependimento legal, markup e custos podem ser cobrados do lojista conforme o contrato. Se o saldo não cobrir, vira dívida, bloqueia saque e compensa em vendas futuras, com cobrança regressiva após as notificações legais.",
  digitalPhysical:
    "Digital: cancelamento/reembolso revoga acesso e membros. Físico: o lojista orienta a devolução, informa endereço/coletagem e paga o frete reverso quando a lei ou a política dele mandar; a plataforma não recebe o produto nem paga esse frete.",
  platformError:
    "A plataforma só assume custo do cancelamento se houver erro comprovado dela, limitado ao prejuízo direto causado pelo erro e sem transformar garantia, arrependimento ou devolução do lojista em custo da plataforma.",
  withdrawnNoBalance:
    "Se o lojista já sacou e não tem saldo: o pedido vira disputa/mediação na plataforma. O lojista aceita ou contesta com prova em 24 horas no arrependimento legal, ou até 72 horas úteis nos demais casos ou prazo menor se a lei ou o meio exigir. Se o direito do comprador estiver claro ou houver omissão do lojista, a plataforma executa o estorno financeiro devido. Havendo saldo, debita o saldo; sem saldo, pode adiantar somente o necessário para cumprir estorno/mediação, usando o fundo de garantia como ponte de caixa.",
  advanceIsRegressiveCredit:
    "Adiantamento da plataforma não é prejuízo assumido nem garantia gratuita: é crédito regressivo contra o lojista. O valor vira débito visível no extrato, bloqueia saque até quitar, compensa automaticamente nas próximas vendas, pode pausar cartão conforme risco e, persistindo após notificação e prazos legais, pode gerar cobrança extrajudicial, protesto ou negativação quando cabíveis.",
  retentionAndExposure:
    "Conta nova: a retenção declarada de 10% do cartão por até 30 dias ajuda a cobrir cancelamentos da janela inicial. Lojista estabelecido: retenção padrão zero, mas limite de exposição, histórico, chargeback e dívida continuam valendo; exceção só com motivo concreto registrado.",
  withdrawalRight:
    "Arrependimento legal (CDC, art. 49): em compra fora do estabelecimento, o comprador pode desistir em até 7 dias corridos da assinatura ou do recebimento do produto/serviço, sem precisar justificar. Se exercer no prazo, os valores pagos devem ser devolvidos de forma integral e atualizada, inclusive frete pago pelo comprador quando houver; o frete reverso é custo do fornecedor/lojista, não do comprador nem da plataforma.",
  afterWithdrawal:
    "Depois dos 7 dias corridos, cancelamento não é automático pelo arrependimento: só por defeito/vício, garantia, descumprimento da oferta, lei aplicável ou política do lojista, tratado por disputa/mediação com prova. Digital já consumido, personalizado ou com acesso integral pode gerar discussão jurídica caso a caso; a plataforma não promete exceção automática ao arrependimento.",
  riskRetention:
    "Reserva declarada por risco, não geral: não retemos todo Pix/venda por 7 dias. Conta nova ou risco: 10% do líquido retido com valor, motivo, regra e data de liberação; cartão até 30 dias; Pix/boleto pela janela de arrependimento/entrega conforme o tipo, físico sem rastreio até entrega comprovada + 7 dias corridos quando aplicável. Estabelecido de baixo risco: reserva zero e liberação normal. Risco alto ou chargeback pode voltar a 10% a 20% declarado. Se cancelar depois do saque, vale débito, bloqueio e compensação.",
  merchantDisappears:
    "Se o lojista sumir com débito: o parceiro pode oferecer régua de cobrança e negativação Serasa por cobrança, mas não cobra automaticamente a dívida do lojista com a plataforma nem garante recebimento. A RecebeFácil gera cobrança da dívida contra o lojista, aplica régua por e-mail, WhatsApp e SMS, pode negativar após notificação e prazo legal com custo repassado quando o contrato permitir, e pode protestar ou cobrar judicialmente. Recuperação não é garantida.",
  debtMitigations:
    "Mitigações contra calote do lojista: KYC forte, limite de exposição por histórico, reserva declarada por risco, fundo de garantia só como ponte, pausa de cartão/operação por risco e, para alto volume, garantia ou aval se o advogado validar no contrato. Essas medidas reduzem risco, mas não prometem recuperação garantida nem transformam débito do lojista em prejuízo automático da plataforma.",
  numericExample:
    "Exemplo numérico simples: venda de R$ 100,00 no Pix tem taxa total de R$ 2,99 (R$ 1,99 de processamento + R$ 1,00 de markup RecebeFácil) e líquido inicial de R$ 97,01. No arrependimento legal dentro de 7 dias, comprador recebe R$ 100,00 integral, a RecebeFácil devolve o markup de R$ 1,00 e o lojista fica com custo/débito de R$ 1,99 do processador, além de antecipação ou mensagens já consumidas, se houver. No cartão à vista de R$ 100,00, taxa total R$ 5,98: markup de R$ 2,50 devolvido no arrependimento legal e custo do processador de R$ 3,48 do lojista. Em chargeback/fraude/violação, markup também pode ser cobrado.",
} as const;

// Fluxo seguro de disputa por omissão: regra de comunicação e prazo, sem inventar débito automático novo.
// O reembolso/mediação só pode debitar o lojista dentro das regras já contratadas de estorno/chargeback.
export const DISPUTE_OMISSION_POLICY = {
  merchantResponseBusinessHours: 72,
  text:
    "Se o comprador pedir garantia, reembolso ou suporte e o lojista não responder em até 72 horas úteis após o aviso, a plataforma pode mediar, registrar a omissão e, quando a regra do meio de pagamento ou do contrato permitir, reembolsar o comprador e debitar/compensar o valor do lojista.",
} as const;

export function feeReasonForLine(label: string): string {
  const normalized = label.toLowerCase();
  if (normalized.includes("antecipação") && normalized.includes("plataforma")) return FEE_REASONS.anticipationPlatform;
  if (normalized.includes("antecipação")) return FEE_REASONS.anticipationFinancial;
  if (normalized.includes("plataforma")) return FEE_REASONS.platform;
  if (normalized.includes("processamento")) return FEE_REASONS.processing;
  return "Valor exibido antes da cobrança e detalhado no extrato, com a regra que gerou o lançamento.";
}

// Identificação do lojista no checkout: CNPJ pode aparecer inteiro; CPF aparece mascarado.
export function merchantDocumentLabel(document: string): string {
  const digits = document.replace(/\D/g, "");
  if (digits.length === 14) return `CNPJ ${digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")}`;
  if (digits.length === 11) return `CPF ***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  return "";
}
