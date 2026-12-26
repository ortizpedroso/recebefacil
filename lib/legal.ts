// Contrato de adesão, termos e privacidade do RecebeFácil.
// Ajustes jurídicos e de transparência de 23/12/2026: cada taxa mostra o que é, por que existe
// e qual condição pode mudar prazo, saque ou liberação. Mudou o texto, mude a data de vigência.

export type LegalSection = { title: string; paragraphs: string[]; items?: string[] };
export type LegalDocument = { title: string; hint: string; updatedOn: string; sections: LegalSection[] };

import { CONTACT_EMAIL as CONTACT } from "@/lib/contact";
import { DISPUTE_OMISSION_POLICY, FEE_REASONS, PUBLIC_CLAIMS, SCOPE_POLICY, CANCELLATION_POLICY } from "@/lib/transparency";

export const TERMS: LegalDocument = {
  title: "Termos de uso e contrato do lojista",
  hint: "As regras para usar o RecebeFácil, com cada taxa e condição explicadas.",
  updatedOn: "25/12/2026",
  sections: [
    {
      title: "1. Aceitação e natureza do serviço",
      paragraphs: [
        "Ao criar uma conta ou usar o RecebeFácil, você concorda com estes Termos, com o contrato do lojista aqui descrito e com a Política de privacidade. Se não concordar, não use o serviço. Quem aceita em nome de uma empresa declara que tem poderes para isso.",
        "O RecebeFácil é uma plataforma de tecnologia: licenciamento de software de checkout, gestão de vendas, área de membros, recuperação e automações, com intermediação tecnológica de recebíveis vinculada a parceiro financeiro regulado. O RecebeFácil não é banco, não é instituição de pagamento, não emite moeda eletrônica e não guarda saldo como instituição financeira.",
        PUBLIC_CLAIMS.processor,
      ],
    },
    {
      title: "2. Definições e papéis",
      paragraphs: [],
      items: [
        "Plataforma: o RecebeFácil, software e serviços acessórios de checkout, painel, membros, recuperação e automações.",
        "Lojista/produtor: quem contrata a plataforma, vende com a própria marca e responde por produto, oferta, promessa comercial, entrega, suporte, garantia e nota fiscal ao comprador.",
        "Comprador final: quem compra do lojista. Para o comprador, quem vende é o lojista identificado no checkout.",
        "Asaas: instituição parceira que processa Pix, boleto e cartão, mantém subcontas, faz custódia/liquidação e aparece onde a regulação exigir identificação do prestador.",
        "Subconta: conta de pagamento do lojista no parceiro, aberta ou conectada pela plataforma. A subconta é pessoal do lojista verificado e não pode ser cedida, alugada ou usada por terceiro não verificado.",
        "Split: divisão automática de cada venda entre valor do lojista, taxa de processamento e taxa da plataforma, com lançamento separado no extrato.",
      ],
    },
    {
      title: "3. Leis aplicáveis",
      paragraphs: [
        "Estes termos seguem a legislação brasileira, em especial o Código Civil, o Código de Defesa do Consumidor (Lei 8.078/1990) quando houver relação de consumo, o Marco Civil da Internet (Lei 12.965/2014) e a Lei Geral de Proteção de Dados (Lei 13.709/2018).",
      ],
    },
    {
      title: "4. O que o serviço faz e o que não faz",
      paragraphs: [
        "O RecebeFácil organiza clientes, produtos, ofertas, vendas à vista, parceladas e por mensalidade, contratos, recibos, checkout, área de membros, recuperação de carrinho, pixel configurado pelo lojista e relatórios.",
        "No recebimento integrado, o comprador paga por Pix, boleto ou cartão pelo parceiro e a baixa é automática. O dinheiro cai na subconta do lojista, já líquido das taxas exibidas. A plataforma não promete aprovação de conta, de transação ou de antecipação: análise de risco, KYC, antifraude e limites são do parceiro e das bandeiras.",
        "A nota fiscal dos produtos ou serviços vendidos é emitida em nome do lojista para o comprador dele. O lojista pode ativar a emissão automática pela plataforma, com o custo de emissão informado antes da ativação, se houver, ou emitir pelo próprio sistema. A responsabilidade tributária pela nota da venda, pelos dados fiscais e pelo recolhimento é do lojista; a plataforma atua como facilitadora técnica quando a emissão automática está ativa.",
        SCOPE_POLICY.paymentOnly,
        SCOPE_POLICY.physical,
        SCOPE_POLICY.digital,
        "Separadamente, a RecebeFácil emite nota da própria receita somente sobre valores que recebe do lojista, como taxa da plataforma, mínimo mensal, pacote, créditos e serviços. A plataforma não emite nota sobre o valor cheio da venda do lojista.",
      ],
    },
    {
      title: "5. Preço, taxas e por que cada cobrança existe",
      paragraphs: [
        "A tabela de preço vigente, com versão e data, fica publicada na página de transparência e é a mesma usada no simulador, no checkout do lojista e no extrato. Venda já feita nunca muda de preço depois. Se o parceiro alterar custo de processamento, bandeira, antecipação ou outro insumo, a plataforma pode publicar nova versão da tabela com aviso prévio na plataforma; a nova versão vale só para vendas futuras.",
        "Preço vigente nesta versão: Pix e boleto R$ 2,99 por venda paga; cartão 4,49% + R$ 1,49 à vista, 4,99% + R$ 1,49 de 2 a 6 parcelas, 5,49% + R$ 1,49 de 7 a 12 parcelas e 5,79% + R$ 1,49 de 13 a 21 parcelas. Infoproduto vendido pela vitrine com afiliado tem margem de 2,0 pontos no cartão, ou seja 4,99% + R$ 1,49 à vista, com 0,5 ponto extra destinado ao fundo de risco. Lojista e serviço fora da vitrine seguem a margem base de +1,5 ponto e +R$ 1,00.",
        FEE_REASONS.processing,
        FEE_REASONS.platform,
        FEE_REASONS.anticipationFinancial + " " + FEE_REASONS.anticipationPlatform,
        FEE_REASONS.monthlyMinimum + " O mínimo é de R$ 29,90 por lojista ativo, 100% abatível das taxas da plataforma do mês, com os primeiros 30 dias grátis. Lojista ativo é conta não cancelada, fora do período grátis e habilitada a vender ou receber pela plataforma na competência. Conta cancelada não recebe mínimo; se as taxas do mês cobrem o mínimo, não há fatura de diferença.",
        FEE_REASONS.automation + " " + FEE_REASONS.whatsappCredits + " Créditos avulsos valem por 12 meses, com aviso de vencimento; sem saldo não envia. Pedido pendente não credita: o crédito só entra após confirmação do pagamento.",
        "A venda mínima é de R$ 19,90 e a parcela mínima é de R$ 10,00, para a taxa fixa não consumir a venda nem gerar parcela inviável. Cupom e desconto não derrubam a venda abaixo do mínimo.",
        "Mensalidade de plano, quando contratada, teste grátis e cortesia seguem a tela de assinatura. Sem pagamento do plano devido, a criação de vendas novas pode ficar bloqueada, mas o acesso ao que já foi registrado e a exportação continuam conforme estes termos.",
      ],
    },
    {
      title: "6. Prazo, saque, KYC e limites do parceiro",
      paragraphs: [
        FEE_REASONS.settlement,
        FEE_REASONS.withdrawal,
        FEE_REASONS.kyc,
        "A abertura da subconta, cada saque, limites de volume, período inicial de avaliação do parceiro e homologação dependem de análise e regras do Asaas, que pode pedir documentos, limitar subcontas ou valores no início, recusar conta ou pausar operação por risco, PLD/FT ou ordem de autoridade. A plataforma avisa o lojista quando uma trava dessas afetar venda, liberação ou saque, com o motivo que puder ser compartilhado.",
        PUBLIC_CLAIMS.descriptor,
      ],
    },
    {
      title: "7. Retenção, fundo de garantia e travas de risco",
      paragraphs: [
        FEE_REASONS.retention,
        "Lojista estabelecido tem retenção padrão zero. Exceções só com motivo concreto e registrado: indício de fraude, pico anômalo de chargeback, ordem judicial ou de autoridade, mudança brusca de ticket/categoria ou dívida de estorno. " + PUBLIC_CLAIMS.noArbitraryHold,
        "O fundo de garantia interno é formado por parte da margem da plataforma e da margem de antecipação. Ele é reserva de risco e patrimônio da RecebeFácil, não conta vinculada do lojista nem direito creditório individual de lojista estabelecido. Ele serve como colchão de caixa; não transforma estorno do lojista em prejuízo da plataforma.",
        "Medidor de risco transparente de 0 a 100, verde/amarelo/laranja/vermelho, com motivos e como baixar o risco no painel. Chargeback: aviso em 0,5%, reserva/limite em 0,75%, pausa de cartão em 0,9% e suspensão longa em 1,5% sustentado. Indício forte de fraude, pirataria, produto proibido, clientes sem resposta, documento falso ou risco ao processador trava imediatamente venda, checkout, vitrine, afiliação, antecipação e saque até resolver clientes. Retenção proporcional até 120 dias, ou 180 em fraude, pirataria, escala, reincidência ou exigência do processador, com revisão a cada 30 dias e liberação do excedente sem risco. Saldo travado paga cliente primeiro, depois chargeback/tarifas, comissão revertida, taxas devidas e indenização comprovada; sobra é do lojista. Afiliado limpo preserva saldo de outras vendas. Defesa em 5 dias, decisão fundamentada e recurso único por outra pessoa; banimento nunca só por score automático.",
      ],
    },
    {
      title: "8. Estorno, reembolso, chargeback e dívida do lojista",
      paragraphs: [
        FEE_REASONS.chargeback,
        "O lojista autoriza expressamente a compensação automática em recebíveis futuros, a retenção proporcional de saldo, o bloqueio de saque até quitar e, esgotado o saldo, a cobrança extrajudicial, protesto ou negativação quando cabíveis, sempre observados prazos e notificações legais.",
        "A garantia, o arrependimento legal quando aplicável, a entrega e o suporte ao comprador são responsabilidade primária do lojista. O checkout deve mostrar identificação do lojista, contato, garantia configurada e a frase de nota fiscal ao comprador.",
        SCOPE_POLICY.refundExecution,
        SCOPE_POLICY.refundCosts,
        SCOPE_POLICY.returnExample,
        CANCELLATION_POLICY.merchantLoss,
        CANCELLATION_POLICY.flow,
        CANCELLATION_POLICY.costs,
        CANCELLATION_POLICY.digitalPhysical,
        CANCELLATION_POLICY.platformError,
        CANCELLATION_POLICY.withdrawnNoBalance,
        CANCELLATION_POLICY.advanceIsRegressiveCredit,
        CANCELLATION_POLICY.retentionAndExposure,
        CANCELLATION_POLICY.withdrawalRight,
        CANCELLATION_POLICY.afterWithdrawal,
        CANCELLATION_POLICY.riskRetention,
        CANCELLATION_POLICY.merchantDisappears,
        CANCELLATION_POLICY.debtMitigations,
        CANCELLATION_POLICY.numericExample,
        DISPUTE_OMISSION_POLICY.text + " A omissão repetida pode gerar registro de ocorrência, pausa de meio de pagamento ou suspensão da conta.",
      ],
    },
    {
      title: "9. Direitos de quem usa",
      paragraphs: [],
      items: [
        "Usar o serviço contratado durante o período pago ou de teste válido.",
        "Ver antes da venda, no simulador e no extrato, cada taxa cobrada, o motivo dela, o líquido e a data prevista de liberação.",
        "Exportar relatórios, pedidos, clientes e dados da própria operação em formato utilizável, respeitados dados de terceiros e prazos legais de retenção.",
        "Pedir defesa em disputa, manifestação em pausa de risco e encerramento com agenda de liberação do saldo legítimo após a janela de contestação aplicável.",
        "Ter dados pessoais tratados conforme a Política de privacidade.",
      ],
    },
    {
      title: "10. Responsabilidades do lojista",
      paragraphs: [],
      items: [
        "Cadastrar dados verdadeiros, manter documentos e KYC atualizados, informar titularidade real e manter a conta segura.",
        "Ter base legal para cadastrar dados dos próprios clientes, cobrar, enviar mensagens e disparar pixels. Para dados de compradores, o lojista é controlador e a plataforma atua como operadora, conforme a Política de privacidade.",
        "Não vender produto ilícito, fraudulento, pirâmide, promessa enganosa, jogo não autorizado, violação de propriedade intelectual ou categoria proibida pela plataforma, pelo parceiro ou pelas bandeiras.",
        "Cumprir obrigações fiscais, consumeristas e de entrega da própria empresa, inclusive nota fiscal da venda e atendimento ao comprador.",
        "Responder por produto, estoque, frete de envio e reverso, coleta, avaria, extravio, prazo, troca, devolução física e comunicação com o comprador; a plataforma não recebe produto devolvido nem contrata transportadora pelo lojista.",
        "Não sublicenciar, revender, alugar subconta ou fingir que a plataforma é de outra empresa. White-label ou revenda futura exige contrato próprio.",
      ],
    },
    {
      title: "11. Responsabilidades e limites da plataforma",
      paragraphs: [],
      items: [
        "Manter o serviço funcionando com medidas técnicas adequadas, criptografia de credenciais, separação de dados por empresa e trilha de auditoria de aceite, taxas, webhooks e disputas.",
        "Avisar mudanças relevantes de termos, tabela de preço e travas que afetem o lojista, com antecedência razoável quando não for urgência de risco, lei ou parceiro.",
        "A plataforma não responde por falha de parceiro de pagamento, banco, bandeira, Meta/WhatsApp, prefeitura/NFS-e, internet ou decisão comercial do lojista, sem prejuízo dos direitos que a lei não permite afastar.",
        PUBLIC_CLAIMS.humanSupport,
      ],
    },
    {
      title: "12. Encerramento, saída limpa e cessão",
      paragraphs: [
        "Infração grave, fraude, ilegalidade ou risco concreto podem gerar pausa ou rescisão imediata. Rescisão imotivada pela plataforma exige aviso prévio razoável, salvo risco ou ordem legal. O saldo legítimo segue agenda de liberação após retenções declaradas, dívidas e janela de disputa/chargeback aplicável.",
        "Após o encerramento, o lojista pode exportar seus dados pelo prazo informado na plataforma. Registros fiscais, contábeis, de pagamento, KYC e prevenção a fraude podem ser retidos pelo prazo legal ou enquanto houver disputa.",
        "A plataforma pode ceder este contrato em reorganização societária, venda de portfólio ou migração de parceiro, mediante aviso e adaptação regulatória quando necessária, sem piorar preço de venda já feita.",
      ],
    },
    {
      title: "13. Mudanças, contato e foro",
      paragraphs: [
        "Os termos podem mudar. A data de vigência no topo indica a versão atual. Mudanças em taxas valem só depois do aviso e da nova versão da tabela, para vendas futuras.",
        `Dúvidas, pedidos e reclamações: ${CONTACT} ou pelo botão de WhatsApp, na aba Ajuda e no rodapé do site.`,
        "Fica eleito o foro do domicílio do lojista para resolver qualquer questão sobre estes termos, salvo regra legal diferente.",
      ],
    },
  ],
};

export const PRIVACY: LegalDocument = {
  title: "Política de privacidade",
  hint: "Quais dados tratamos, por quê, com quem compartilhamos e como você exerce seus direitos.",
  updatedOn: "25/12/2026",
  sections: [
    {
      title: "1. Quem trata os dados e em qual papel",
      paragraphs: [
        "Para dados da conta do lojista, equipe, KYC, faturamento da plataforma, logs de segurança e prevenção a fraude, o RecebeFácil é controlador.",
        "Para dados de compradores finais processados no checkout, área de membros, entrega, recuperação e automações em nome do lojista, o lojista é controlador e o RecebeFácil é operador: tratamos esses dados só para prestar o serviço ao lojista e conforme instruções dele e estes termos. Este texto também serve como adendo de tratamento de dados entre lojista e plataforma.",
        "Em antifraude, PLD/FT, chargeback e segurança, a plataforma pode tratar dados como controladora ou corresponsável operacional, com trilha de auditoria e revisão humana quando a decisão automatizada afetar o titular de forma relevante.",
      ],
    },
    {
      title: "2. Dados que tratamos",
      paragraphs: [],
      items: [
        "Conta e equipe: nome, e-mail, telefone, papel e permissões.",
        "Empresa do lojista: razão social, nome fantasia, CPF ou CNPJ, telefone, endereço, chave Pix, dados fiscais e instruções de pagamento.",
        "Subconta e KYC: dados pedidos pelo parceiro para abrir e manter a conta, como documento, data de nascimento, faturamento, telefone, endereço e titularidade real.",
        "Compradores finais: nome, CPF ou CNPJ quando necessário ao pagamento ou nota, telefone/WhatsApp, e-mail, endereço quando houver entrega, compras, parcelas, pagamentos, acesso a membros, UTM e eventos de checkout.",
        "Uso técnico: logs de acesso, erros, chamados de suporte, consentimentos, aceite de termos, alterações de taxa, webhooks e eventos de disputa.",
      ],
    },
    {
      title: "3. Para que usamos e com qual base legal",
      paragraphs: [],
      items: [
        "Prestar o serviço contratado, gerar checkout, cobranças, recibos, contratos, membros e automações (execução de contrato, art. 7º, V, da LGPD; para compradores, execução do contrato com o lojista).",
        "Abrir subconta, processar pagamentos, saques, antecipações, KYC, PLD/FT e prevenir fraude junto ao parceiro (execução de contrato, obrigação legal ou regulatória e legítimo interesse de segurança, art. 7º, II, V e IX).",
        "Emitir nota da receita da plataforma, guardar registros fiscais, contábeis, de acesso e de pagamento pelo prazo da lei (obrigação legal, art. 7º, II, e Marco Civil da Internet).",
        "Enviar comunicações transacionais da compra e, quando houver base legal do lojista, recuperação e marketing por e-mail/WhatsApp com opt-out. Pixel Meta, Google e TikTok configurado pelo lojista dispara sob responsabilidade dele, que deve definir consentimento ou outra base legal e aviso adequado no checkout.",
        "Melhorar o serviço, corrigir erros e medir tempos reais de operação sem expor dado pessoal desnecessário (legítimo interesse, art. 7º, IX).",
      ],
    },
    {
      title: "4. Com quem compartilhamos",
      paragraphs: [],
      items: [
        "Asaas, para subcontas, cobranças, split, saques, antecipações, KYC, antifraude e identificação obrigatória do prestador.",
        "Meta/WhatsApp Cloud API, quando o lojista ativa mensagens oficiais; e-mail transacional próprio via VPS/SMTP; armazenamento de imagens e arquivos; provedor de hospedagem e banco de dados.",
        "Pixels e ferramentas que o próprio lojista configurou, nos limites da configuração dele.",
        "Autoridades públicas, parceiro financeiro e bandeiras, quando lei, regulação, disputa ou ordem judicial exigir.",
      ],
    },
    {
      title: "5. Por quanto tempo guardamos",
      paragraphs: [
        "Dados ficam guardados enquanto a conta estiver ativa e pelo prazo necessário à finalidade. Depois do encerramento, mantemos só o que a lei, o contrato, a prevenção a fraude ou disputa ativa exigirem, como registros fiscais, contábeis, de pagamento, KYC e chargeback, pelo prazo legal ou prescricional aplicável. O restante é apagado ou anonimizado.",
        "Pedido de exclusão não apaga dado que precisa ficar por obrigação legal ou disputa ativa; nesse caso restringimos o uso ao necessário e explicamos o motivo ao titular.",
      ],
    },
    {
      title: "6. Como protegemos",
      paragraphs: [
        "Cada empresa vê só os próprios dados. Chaves e tokens ficam cifrados no banco. Links de pagamento são assinados. Dados de cartão são digitados no ambiente do parceiro e nunca passam nem ficam armazenados no RecebeFácil, reduzindo escopo PCI.",
        "Mantemos segregação por empresa, controle de acesso, logs e plano de resposta a incidentes. Se houver incidente com risco relevante, notificamos ANPD e titulares quando a LGPD exigir.",
      ],
    },
    {
      title: "7. Seus direitos (art. 18 da LGPD)",
      paragraphs: ["Você pode pedir, sem custo:"],
      items: [
        "Confirmação de que tratamos seus dados e acesso a eles.",
        "Correção de dados incompletos, inexatos ou desatualizados.",
        "Anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desacordo com a lei, respeitada retenção legal.",
        "Portabilidade dos dados a outro fornecedor, quando aplicável.",
        "Informação sobre com quem compartilhamos seus dados.",
        "Revogação do consentimento, quando ele for a base legal.",
        "Reclamação à Autoridade Nacional de Proteção de Dados (ANPD).",
      ],
    },
    {
      title: "8. Compradores finais",
      paragraphs: [
        "Se você comprou de um lojista, fale primeiro com ele sobre produto, entrega, garantia, nota e seus dados de compra, porque ele é o controlador dessa relação. Também pode escrever para nós: encaminhamos o pedido ao lojista e tratamos a parte que estiver sob nosso controle.",
        PUBLIC_CLAIMS.buyerNote,
      ],
    },
    {
      title: "9. Cookies e pixels",
      paragraphs: [
        "Usamos cookies necessários para sessão e segurança. Pixels de publicidade só disparam quando o lojista configurou a ferramenta dele; a responsabilidade por aviso, consentimento e finalidade é do lojista.",
      ],
    },
    {
      title: "10. Encarregado e mudanças",
      paragraphs: [
        `O canal do encarregado pelo tratamento de dados pessoais é ${CONTACT}. Respondemos em até 15 dias, salvo prazo legal diferente.`,
        "Esta política pode mudar. A data de vigência no topo indica a versão atual, e mudanças relevantes são avisadas na plataforma.",
      ],
    },
  ],
};

export const SHOWCASE_TERMS: LegalDocument = {
  title: "Termos de vitrine, afiliados e anti-pirataria",
  hint: "Vitrine opt-in, responsabilidade total do lojista, comissão do afiliado e banimento por pirataria, com defesa e recurso.",
  updatedOn: "25/12/2026",
  sections: [
    {
      title: "1. Vitrine é escolha do lojista, produto a produto",
      paragraphs: [
        "Nenhum produto entra na vitrine sozinho. A chave “Mostrar na vitrine e aceitar afiliados” nasce desligada e só o lojista liga, produto a produto. Serviço local, item usado, produto privado ou qualquer oferta que o lojista não queira expor fica só no link direto dele, fora da vitrine e sem afiliados.",
        "Para entrar, o produto precisa estar ativo e completo (nome, descrição, categoria, preço, garantia e suporte), o lojista precisa estar identificado com CPF/CNPJ e e-mail de suporte, declarar titularidade ou licença e aceitar estes termos. O checklist de entrada é visível no cadastro; não há score secreto barrando a vitrine.",
      ],
    },
    {
      title: "2. Responsabilidade total do lojista",
      paragraphs: [
        "Quem vende é o lojista identificado na vitrine e no checkout. O lojista responde integralmente por produto ou serviço, promessa da página, entrega, estoque, frete de envio e reverso, suporte, garantia, troca, devolução, nota fiscal ao comprador e pelas regras de divulgação que definir para os afiliados aprovados.",
        "A RecebeFácil é a plataforma de tecnologia e compra acompanhada: checkout, pagamento com parceiro regulado, split, extrato, área de membros, mediação prevista no contrato e moderação da vitrine. Isso não transfere ao RecebeFácil a responsabilidade pelo produto do lojista, sem prejuízo dos direitos que a lei não permite afastar.",
        "Se a plataforma pagar, reembolsar ou responder por erro do lojista, o valor é débito regressivo dele: debita saldo, compensa vendas futuras, bloqueia saque até quitar e pode gerar cobrança, protesto ou negativação após as notificações legais.",
      ],
    },
    {
      title: "3. Afiliação, comissão e split",
      paragraphs: [
        "O lojista define a comissão, entre 1% e 90% do líquido após taxas de processamento e da plataforma, e escolhe aprovação manual ou automática de afiliados. A base é a mesma no split e no extrato dos três lados: lojista, afiliado e plataforma.",
        "Só comissiona venda pelo link oficial rastreado do afiliado aprovado, com carteira de recebimento ativa. Compra pelo próprio link, mesmo e-mail ou mesmo documento do afiliado não comissiona; a tentativa fica registrada e a reincidência suspende a afiliação.",
        "A comissão libera após a janela de arrependimento: 7 dias corridos em digital/serviço e 14 dias em físico sem rastreio integrado. Reembolso, chargeback ou pirataria confirmada debita ou cancela a comissão do item. Mudar a comissão depois não muda venda já feita: a atribuição fica congelada na venda.",
        "O afiliado responde pela própria divulgação: promessa irreal, página falsa, oferta diferente da do lojista, falsa parceria e tráfego pago sem autorização do lojista são proibidos e podem cancelar comissões, encerrar a afiliação e, em reincidência, banir.",
      ],
    },
    {
      title: "4. Anti-pirataria: proibição e declaração",
      paragraphs: [],
      items: [
        "É proibido vender, hospedar, divulgar ou linkar conteúdo pirata, réplica, produto falsificado, acesso compartilhado revendido, curso, e-book, vídeo, software, marca ou obra de terceiro sem licença comprovável.",
        "Ao publicar na vitrine, o lojista declara ser titular ou licenciado válido e guarda prova de autoria ou licença para apresentar em até 48 horas se chamado.",
        "Comprador que redistribuir conteúdo comprado pode perder o acesso ao produto, sem reembolso do já consumido, conforme a lei e prova do abuso.",
        "Falsa denúncia de má-fé também é infração: advertência, perda de prioridade e suspensão em reincidência.",
      ],
    },
    {
      title: "5. Denúncia, remoção cautelar, defesa e recurso",
      paragraphs: [
        "Qualquer titular pode denunciar pela página do produto, informando obra original, prova de autoria ou licença e declaração de boa-fé. A denúncia completa gera protocolo na hora e triagem em até 1 dia útil.",
        "Denúncia fundamentada gera remoção cautelar da vitrine e pausa de novas vendas do item em até 24 horas úteis, sem apagar histórico de vendas. O lojista é avisado e tem 5 dias corridos para apresentar defesa com licença, contrato, nota, autorização ou arquivos-fonte. Silêncio mantém a remoção e avança a sanção.",
        "A decisão é fundamentada em até 5 dias úteis após a defesa. Improcedente restaura o produto e registra o resultado. Cabe recurso único em 10 dias, julgado por pessoa diferente da primeira decisão. A trilha completa fica no painel: protocolo, datas, decisão, sanção e motivo. Sem banimento por caixa-preta.",
      ],
    },
    {
      title: "6. Sanções rígidas",
      paragraphs: [
        "Pirataria confirmada: produto removido da vitrine e pausado, afiliações do item encerradas, comissões do item canceladas ou debitadas, saldo do item retido para reembolsos e conta do lojista suspensa da vitrine.",
        "Reincidência ou pirataria dolosa em escala: banimento permanente do titular e de contas vinculadas por documento, conta bancária ou dispositivo, com comunicação às autoridades quando cabível.",
        "Afiliado que divulga pirataria sabendo, ou após aviso, perde comissão e afiliação; reincidência bane. Comprador de boa-fé recebe reembolso conforme a lei, debitado do lojista infrator. Nada nestes termos limita direito do consumidor.",
      ],
    },
    {
      title: "7. Pagamento e identificação do parceiro",
      paragraphs: [
        "Você compra do lojista identificado, com pagamento e entrega acompanhados pela RecebeFácil. O processamento e a liquidação são feitos por instituição parceira regulada, identificada onde a regulação exigir e nos termos do lojista; na fatura do cartão pode aparecer ASAAS + nome do estabelecimento.",
      ],
    },
  ],
};
