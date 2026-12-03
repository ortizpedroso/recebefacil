# Pesquisa de mercado: RecebeFácil

**Data da pesquisa:** 03/12/2026
**Escopo:** cobrança de produto ou serviço por venda avulsa, link de pagamento (Pix, boleto, cartão) e assinatura, com baixa automática e gestão de cobrança, para PF/MEI/PME no Brasil.

## 0. Como esta pesquisa foi feita (limites importantes)

- **Ferramenta:** WebSearch no modo `extended`. O WebFetch (abrir e ler a página inteira) foi **bloqueado pela rede desta sessão** (asaas.com, nacao.digital e blog.tecnospeed.com.br retornaram ENOTFOUND). A busca no **reddit.com também foi bloqueada** (o domínio não aceita o agente). Por isso:
  - Todo link citado abaixo **apareceu nos resultados de busca**, junto com trechos extraídos da própria página. Não inventei nenhum link, mas **não abri as páginas por inteiro**. As citações curtas são os trechos que o buscador devolveu.
  - **Não há evidências do Reddit (r/brdev, r/empreendedorismo)** nem notas da App Store ou do Google Play. As dores vêm do Reclame Aqui, do Capterra/B2B Stack, de fóruns da Shopify e de imprensa do setor.
- **Taxas:** quase todas vêm de agregadores e blogs de 2026, e as fontes divergem entre si. Cada valor recebeu uma marca:
  - **[oficial]**: a página do próprio fornecedor apareceu no resultado com o valor.
  - **[3º]**: o valor vem de um agregador ou blog de terceiros.
  - **[não confirmado]**: as fontes divergem ou são antigas.
  - Confirme tudo em contrato antes de usar em precificação.
- **Para liberar a leitura completa** das páginas, é preciso permitir os domínios na configuração de rede da sessão (por exemplo asaas.com, nacao.digital, reclameaqui.com.br e bcb.gov.br).

---

## 1. Tabela comparativa

### 1.1 Fluxo "cadastrar produto -> mandar link -> receber -> baixa" e recursos

| Player | Fluxo produto -> link -> baixa | Recorrência | Régua de cobrança | Nota fiscal | Observação-chave |
|---|---|---|---|---|---|
| **Asaas** (nosso gateway) | Link de pagamento sem custo de emissão; cobrança avulsa, parcelada e assinatura; baixa automática; webhooks; subcontas por API | Assinaturas (cartão, boleto, Pix). Pix Automático sem taxa extra: "Aplicam-se apenas as taxas padrões de recebimento via Pix" ([central Asaas](https://central.ajuda.asaas.com/hc/pt-br/articles/41912520942235-Quais-s%C3%A3o-as-taxas-do-Pix-Autom%C3%A1tico-no-Asaas)) | E-mail/SMS R$ 0,99 e WhatsApp R$ 0,55 por envio; robô de voz R$ 0,55 por dia ([asaas.com/regua-de-cobranca](https://www.asaas.com/regua-de-cobranca), [HostGator](https://suporte.hostgator.com.br/hc/pt-br/articles/30807290635027-Quais-s%C3%A3o-as-taxas-do-Asaas-na-HostGator)) | NFS-e automática (≈ R$ 0,49 por nota segundo [AbacatePay](https://www.abacatepay.com/blog/taxas-do-asaas) [3º, não confirmado]); muitas falhas após o Portal Nacional em 2026 | Cartão cai em D+32 ([asaas.com/cobranca-cartao](https://www.asaas.com/cobranca-cartao)); boleto em D+1 útil; Pix na hora |
| **InfinitePay** | Link de pagamento focado em cartão; "Gestão de Cobrança" com Pix e boleto | Cobranças recorrentes semanais ou mensais na Gestão de Cobrança ([blog](https://www.infinitepay.io/blog/cobranca)) | WhatsApp e e-mail antes e depois do vencimento, sem custo segundo o marketing ([gestao-de-cobranca](https://www.infinitepay.io/gestao-de-cobranca)) | Não encontrado | O próprio site se contradiz sobre aceitar Pix no link ([AbacatePay](https://www.abacatepay.com/blog/alternativas-a-infinitepay)) |
| **Mercado Pago** | Link de pagamento e "Assinaturas" (cria plano, gera link, compartilha) | Planos semanais, mensais ou anuais; cartão como padrão; menções a Pix Automático ([MP assinaturas](https://www.mercadopago.com.br/ferramentas-para-vender/assinaturas), [blog Pix Automático](https://www.mercadopago.com.br/blog/pix-automatico-assinaturas-contas-recorrentes)) | Não encontrado como régua nativa | Não nativa | Retenção de valores em disputas e chargebacks é a queixa mais comum |
| **PagBank / PagSeguro** | Link de pagamento | Não encontrei recorrência no link | Não encontrado | Não nativa | Venda online e link ficam em D+14 por padrão; antecipação só para algumas contas ([RA](https://www.reclameaqui.com.br/pagseguro/pagbankpagseguro-demora-14-dias-para-liberar-o-dinheiro-das-vendas-e-mau-atendimento_BcDvf5wK3ggBbjKB/)) |
| **Cora** | Conta PJ com boleto + Pix QR, link de pagamento (cartão em até 12x) | Boleto recorrente e parcelado | E-mails automáticos ([blog Cora](https://www.cora.com.br/blog/conta-pj-cora-facilita-cobrancas/)) | Não encontrado | Só PJ; franquia de boletos grátis |
| **Iugu** | Faturas, assinaturas, checkout, split (plano próprio) | Assinaturas completas | E-mail (WhatsApp via integradores) | Via integração | Mensalidade a partir de ~R$ 149, e R$ 649 com split ([HeroSpark](https://herospark.com/blog/iugu/) [não confirmado]) |
| **Vindi** | Plataforma de recorrência (planos, faturas) | Núcleo do produto; retentativa a cada 3 dias, 5 vezes ([Vindi](https://atendimento.vindi.com.br/a/223117067)) | E-mail e SMS antes e depois do vencimento ([Vindi régua](https://atendimento.vindi.com.br/a/12944844537499-recupera%C3%A7%C3%A3o-de-inadimpl%C3%AAncia/)) | Integração paga à parte ([vindi.com.br/precos](https://vindi.com.br/precos/)) | Planos de R$ 299 a R$ 1.119 por mês segundo [3º] (nov/2026) |
| **Guru** | Checkout e assinaturas sobre gateways (inclusive Asaas) | Retentativa configurável por plano (número de tentativas e dias entre elas) ([Guru](https://digitalmanager.guru/en-us/solutions/subscriptions)) | Recuperação de vendas | Integrações | Gestão fica na Guru e o gateway só processa ([docs Asaas](https://docs.asaas.com/docs/digitalmanagerguru)) |
| **Hotmart** | Checkout de infoproduto | Assinaturas; Pix Automático via EBANX desde set/2025, com "+32 p.p. de retenção" ([EBANX](https://business.ebanx.com/en/press-room/press-releases/por-pix-autom%C3%A1tico-hotmart-aumenta-reten%C3%A7%C3%A3o-de-clientes-em-32-pontos-percentuais-ap%C3%B3s-lan%C3%A7ar-nova-funcionalidade-do-pix-com-ebanx)); até 5 tentativas por ciclo | E-mail | Não | Pix Automático agendado de 3 a 5 dias antes da data da cobrança ([help Hotmart](https://help.hotmart.com/pt-br/article/37393925452685/como-habilitar-o-pix-automatico-para-meu-produto)) |
| **Kiwify** | Checkout de infoproduto | Assinaturas | E-mail | Não | Retenção de 90 a 120 dias em bloqueios ([RA](https://www.reclameaqui.com.br/kiwify/bloqueio-de-saque-e-retencao-indevida-de-valores-por-120-dias-na-kiwify_Eo2SMffwjAY-VYgK/)) |
| **Stripe (Payment Links)** | Payment Links sem código, com produtos e preços | Subscriptions | E-mails (Billing) | Não (sem NFS-e BR) | Pix para empresa sediada no Brasil só por convite; cartão nacional em D+30 ([AbacatePay](https://www.abacatepay.com/blog/taxas-da-stripe)) |
| **Cobre Fácil** | Link de pagamento grátis, boleto, Pix (só no PRO) | Cobranças recorrentes | E-mail (WhatsApp não confirmado) | Não confirmado | Plano Básico grátis e PRO a R$ 49,90/mês ([planos](https://www.cobrefacil.com.br/planos)) |
| **Superlógica** | Assinaturas (recorrência, reajuste por índice) | Mensal até anual, com reajuste automático ([Superlógica](https://superlogica.com/recursos/crie-planos-e-integre-ao-seu-site/2/)) | Avisos de vencimento e 2ª via ([blog](https://blog.superlogica.com/assinaturas/sistema-gestao-de-pagamentos/)) | Não confirmado | Preço sob consulta; cobra por cliente na base |
| **Conta Azul** (ERP) | Cobrança integrada ao ERP; o produto se chama **"Receba Fácil"** | Contratos recorrentes com NF + cobrança automáticas | E-mail, SMS e WhatsApp antes e depois do vencimento ([Conta Azul](https://contaazul.com/funcionalidades/cobranca-automatica/)) | Sim, NF e cobrança geradas juntas na data do contrato | **Possível conflito de nome com "RecebeFácil"** ([contaazul.com/pro/receba-facil](https://contaazul.com/pro/receba-facil)) |
| **Efí (Gerencianet)** | Link de pagamento gratuito, boleto/Bolix, carnê, assinatura | Boleto, cartão e Pix Automático | E-mail e SMS | Não confirmado | Pix Automático a R$ 3,50 por cobrança liquidada [3º] |
| **PicPay Empresas** | Link de pagamento | Não encontrado | Não | Não | Taxa já embutida, de 1,49% a 3,99% conforme o prazo [3º, divergente] |
| **Nubank PJ (Nu Empresas)** | Boleto à vista ou em até 12x, Pix, link de pagamento | Recomenda Pix Automático para mensalidades [3º] | Juros e multa automáticos | Não | "Emita quantos boletos precisar, sem taxa por boleto pago" ([nubank.com.br](https://nubank.com.br/empresas/solucoes-para-cobranca)) |

### 1.2 Taxas típicas (pesquisa em 03/12/2026; as datas das fontes estão indicadas)

| Player | Pix | Boleto (pago) | Cartão à vista | Parcelado | Prazo do cartão | Fonte / status |
|---|---|---|---|---|---|---|
| Asaas | R$ 1,99 (R$ 0,99 nos 3 primeiros meses) | R$ 1,99 (há fonte com R$ 3,49) | 2,99% + R$ 0,49 | 3,49% (2-6x); 3,99% (7-12x) | D+32 (antecipação em 2 dias úteis) | [blog.asaas.com/taxas-asaas](https://blog.asaas.com/taxas-asaas/), [heropay](https://heropay.ai/compare/pagarme-vs-asaas) (out/2026). **[3º; não confirmado na página oficial]** |
| InfinitePay | 0% (checkout e cobrança) | 0%? (divergente) | 2,29% a 4,20%, conforme o prazo | até 16,66% em 12x (recebendo em 1 dia) | na hora, D+1 ou D+30 | [nacao.digital](https://nacao.digital/blog/taxas-infinitepay/) (nov/2026) **[3º]** |
| Mercado Pago | 0,99% | R$ 3,49 (há fonte com R$ 3,99) | 4,98% na hora; 4,49% em 14 dias; 3,98% em 30 dias | 4,59% a 17,28% | na hora, 14 ou 30 dias | [calculadoradetaxas](https://www.calculadoradetaxas.com.br/public/mercado-pago), [gimeven](https://gimeven.com.br/blog/gateway-de-pagamento) (set-nov/2026) **[3º]** |
| PagBank (link) | 0,99% | R$ 1,99 a 3,99% + R$ 0,40 (divergente) | 4,10% (promo de 0% no início) | 16,68% em 12x | D+14 padrão no link | [nacao.digital](https://nacao.digital/blog/link-de-pagamento/), [pagbank.com.br](https://pagbank.com.br/para-seu-negocio/online/link-de-pagamento) **[não confirmado]** |
| Cora | grátis | grátis até 100 por mês (10 para MEI), depois R$ 1,90 | não divulgado (link tem taxa) | até 12x | n/d | [cora.com.br/boletos](https://www.cora.com.br/boletos/), [RA Cora](https://www.reclameaqui.com.br/cora/taxa-de-boletos-compensados_MGVNtaZi1Hp9g12Q/) **[oficial parcial]** |
| Iugu (Essencial) | 0,99% | R$ 2,19 + R$ 0,40 | 3,34% + R$ 0,40 | 4,28% (2-6x); 4,79% (7-12x) | n/d | [iugu.com/planos](https://iugu.com/planos/?hsLang=pt-br) **[oficial]**, mais mensalidade |
| Vindi | 0,95% (mínimo R$ 1,60) | conforme o intermediador | conforme o intermediador | idem | idem | [vindi.com.br/formas-de-pagamentos/pix](https://vindi.com.br/formas-de-pagamentos/pix/) **[oficial]**, mais plano de R$ 299 a R$ 1.119 [3º] |
| Kiwify | 8,99% + R$ 2,49 (qualquer meio) | idem | idem | juros ao comprador | 15 dias (Pix em 2 dias) | [greenn](https://greenn.com.br/comparativos/kiwify-vs-hotmart/) **[3º]** |
| Hotmart | 9,9% + R$ 1,00 a R$ 2,49 (divergente) | idem | idem | | | [octoz](https://octoz.com.br/appmentoria/blog/taxa-hotmart-kiwify-eduzz/) **[não confirmado]** |
| Stripe BR | 1,19% (só por convite) | R$ 3,45 | 3,99% + R$ 0,39 | n/d | D+30 | [abacatepay](https://www.abacatepay.com/blog/taxas-da-stripe) **[3º]** |
| Cobre Fácil | só no PRO: R$ 0,99 | R$ 3,50 (Básico) / R$ 1,90 (PRO) | 4,14% (Básico) / 2,12% + 1,99% por parcela (PRO) | | | [cobrefacil.com.br/planos](https://www.cobrefacil.com.br/planos) **[oficial, página possivelmente antiga]** |
| Superlógica | sob consulta | sob consulta | sob consulta | | | [usealugo](https://usealugo.com.br/recursos/superlogica-alternativa-proprietario) **[não confirmado]** |
| Conta Azul | R$ 2,49 | R$ 3,50 (R$ 1,00 e R$ 1,50 com volume mínimo) | 3,99% + R$ 0,29 | + 1,39% por parcela | n/d | [ajuda.contaazul.com](https://ajuda.contaazul.com/hc/pt-br/articles/44609143017741-Cobran%C3%A7as-quais-s%C3%A3o-os-servi%C3%A7os-e-taxas-aplic%C3%A1veis-das-Cobran%C3%A7as-da-Conta-Azul) **[oficial]**, mais assinatura do ERP |
| Efí | 1,19% | R$ 3,45 | 3,49% | 3,99% (2-6x) | n/d | [heropay](https://heropay.ai/guias/taxas-de-pagamento) **[3º]**; Pix Automático a R$ 3,50 |
| PicPay Empresas | grátis (Pix PJ) | n/d | 3,49% | 16,45% em 12x | conforme o prazo | [imaquininhas](https://www.imaquininhas.com.br/picpay/link-de-pagamento-picpay/) **[não confirmado]** |
| Nubank PJ | grátis | grátis (oficial atual; fontes antigas citam R$ 3) | 2,69% (cartão Nu) / 4,20% (outros) | varia | n/d | [nubank.com.br](https://nubank.com.br/empresas/solucoes-para-cobranca) **[oficial para boleto]**; cartão **[não confirmado]** |

**Leitura rápida:**
- **Pix:** a tarifa de Pix virou commodity. Bancos digitais cobram zero e gateways cobram de 0,95% a 1,19% ou de R$ 0,99 a R$ 1,99.
- **Asaas:** cobra um valor fixo por Pix, o que é caro em tíquete baixo e barato em tíquete alto. Precisamos de margem sobre isso.
- **Diferença real entre os players:** está no prazo do cartão (D+14, D+30, D+32), na antecipação, na mensageria cobrada à parte e no risco de bloqueio.

---

## 2. Top 10 dores (com evidência)

> Fontes: páginas do Reclame Aqui, Capterra, B2B Stack e imprensa que apareceram nas buscas. Os trechos são citações curtas devolvidas pelo buscador. Os relatos são individuais e não formam uma amostra estatística.

### 1. Bloqueio de conta e saldo retido (a maior dor, presente em todos os players)

Padrão: conta aprovada, entra dinheiro, a conta vai para "reanálise", o saldo fica retido de 30 a 180 dias e a resposta da empresa é genérica.

- **Asaas:**
  - A conta é bloqueada e o saldo retido para reanálise: "operações incompatíveis com as regras do serviço... bloqueada por tempo indeterminado" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/conta-bloqueada-e-saldo-retido-para-reanalise-sem-suporte_ChifuX7y6Pf4JXVU/), [RA 22 dias](https://www.reclameaqui.com.br/asaas-gestao-financeira/minha-conta-asaas-esta-bloqueada-ha-22-dias-sem-solucao-e-meu-acesso-foi-suspenso_iILlyA1JU7zBUyd3/)).
  - Há relato de "conta reprovada após receber Pix e dinheiro retido por 30 dias" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/minha-conta-asaas-foi-reprovada-apos-receber-pix-e-o-dinheiro-esta-retido-por-30-dias_n8XKlrI0mkNp9WJe/)).
- **InfinitePay:** "Minha conta InfinitePay foi encerrada e meu dinheiro retido por 120 dias" ([RA](https://www.reclameaqui.com.br/infinite-pay/minha-conta-infinitepay-foi-encerrada-e-meu-dinheiro-retido-por-120-dias_twLJJpz0XOE_6s-l/)).
- **Kiwify:** retenção de "25% das vendas dos últimos 30 dias por 90 dias" ([RA](https://www.reclameaqui.com.br/kiwify/conta-bloqueada-ao-solicitar-saque-saldo-retido-por-90-dias-politica-abus_a5JKk8gfyKsgSKY9/)).
- **Efí:** "conta PJ encerrada... saldo disponível de R$ 20.000,00, o sistema não permite a transferência" ([RA](https://www.reclameaqui.com.br/efi/conta-pj-encerrada-efi-bank-impede-resgate-de-saldo-de-r-2000000_j9XSJCL9FlhdajY6/)).
- **Cora:** "conta foi bloqueada sem um aviso prévio" ([RA](https://www.reclameaqui.com.br/cora/bloqueio-de-conta_U4TXHnvdrCyjdLRt/)).
- **Iugu:** retém valores após o cancelamento da conta ([RA](https://www.reclameaqui.com.br/iugu/iugu-retem-valores-apos-cancelamento-de-conta-e-se-recusa-a-estornar-pagamentos_s3RG2G2bS5h2UG78/)).
- **Implicação para nós:** usamos subcontas Asaas, então **o bloqueio do Asaas vira o nosso problema**. Precisamos de onboarding que reduza a reprovação, de transparência sobre o status e de um canal de escalonamento.

### 2. Prazo de recebimento do cartão longo ou surpresa

- **PagBank:** "demora 14 dias para liberar o dinheiro das vendas" ([RA](https://www.reclameaqui.com.br/pagseguro/pagbankpagseguro-demora-14-dias-para-liberar-o-dinheiro-das-vendas-e-mau-atendimento_BcDvf5wK3ggBbjKB/)). Também: "Link de pagamento é furada" ([RA](https://www.reclameaqui.com.br/pagseguro/link-de-pagamento-e-furada_JB4CAa5SaLDne9eL/)). Num caso, o app mostrava 5 dias e a resposta da empresa falava em 14 ([RA](https://www.reclameaqui.com.br/pagseguro/e-um-absurdo-o-sistema-de-recebimento-por-link-de-pagamento_LK0xI4deL_yAth1U/)).
- **Asaas:** cartão em D+32 por padrão ([asaas.com](https://www.asaas.com/cobranca-cartao)).
- **Implicação:** o leigo não entende D+32. É preciso mostrar "quando cai" no momento de criar a cobrança e por pagamento.

### 3. Taxas escondidas ou cobradas sem o usuário perceber (mensageria, antecipação)

- **Asaas, mensageria:**
  - "cobrando por SMS mesmo sem envio" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/cobrancas-de-taxas-de-sms_ZIzCdYuz3Dq2pW3O/)).
  - "Cobrança duplicada de taxa de notificação por WhatsApp" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/cobranca-duplicada-de-taxa-de-notificacao-por-whatsapp_mEWexjvyQfxJbjmP/)).
  - "taxa de mensagem indevida em vendas online... sem opção de desabilitação" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/cobranca-de-taxa-de-mensagem-indevida-em-vendas-online-via-asaas-sem-opcao-de-desabilitacao_jhG-SFWQjy-3Jb7J/)).
  - Na API, a orientação da empresa é revisar os parâmetros "garantindo que nenhuma opção de notificação automática esteja habilitada" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/cobranca-indevida-de-taxa-mensageira_TgTOFjIWtwECeEwU/)).
- **Cora:** tarifa de boleto acima da franquia que não estava clara para o cliente ([RA](https://www.reclameaqui.com.br/cora/taxa-de-boletos-compensados_MGVNtaZi1Hp9g12Q/)).
- **Implicação técnica:** **sempre criar cobranças no Asaas com as notificações do Asaas desligadas** (`notificationDisabled` ou equivalente) e fazer a régua no nosso lado. Mostrar o custo real por cobrança antes de enviar.

### 4. Suporte por robô, lento ou inexistente

- **InfinitePay:**
  - "Só tem resposta automática, sem opção de falar com atendente" ([RA](https://www.reclameaqui.com.br/infinite-pay/so-tem-desposta-altomarica-sem-opcao-de-falar-com-atendente-parece-que-to_MI_gBiOlu3iPGdtB/)).
  - "O contato com o InfinitePay é impossível" ([RA](https://www.reclameaqui.com.br/infinite-pay/o-contato-com-o-infinitepay-e-impossivel__V9iInevzn-bT4SL/)).
- **Iugu:**
  - Tempo médio de resposta de cerca de 34 dias no RA ([RA Iugu](https://www.reclameaqui.com.br/empresa/iugu/)).
  - "No WhatsApp destinado ao suporte, ninguém responde há dias" ([RA](https://www.reclameaqui.com.br/iugu/nao-consigo-acessar-minha-conta-iugu-e-nao-tenho-suporte_9ublPqpgc2ot6_En/)).
- **Asaas:** responde a 100% das reclamações, mas leva de 6 a 9 dias em média, com nota de 8,3 a 8,5 ([RA Asaas](https://www.reclameaqui.com.br/empresa/asaas-gestao-financeira/)).

### 5. KYC e cadastro difícil ou reprovação sem motivo

- **Asaas:**
  - "Minha conta foi recusada e não consigo alterar meu cadastro" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/minha-conta-foi-recusada-e-nao-consigo-alterar-meu-cadastro_5uYnQozNJav4WdzN/)).
  - "Reprovação de conta e bloqueio de valores sem explicação" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/reprovacao-de-conta-e-bloqueio-de-valores-sem-explicacao_F323XYsFI32YEjSy/)).
  - Há também queixa sobre a impossibilidade de alterar o CNPJ via API (Capterra, [capterra.com/p/207097/ASAAS](https://www.capterra.com/p/207097/ASAAS/)).
- **PagBank:** a selfie "não parecia a da CNH" e a conta foi cancelada ([RA](https://www.reclameaqui.com.br/pagseguro/conta-bloqueada-e-excluida-indevidamente_gqyKpWyUNPGsOdIr/)).
- **Implicação:** fazer um pré-check de documentos e foto antes de enviar ao Asaas e explicar em linguagem simples por que cada dado é pedido.

### 6. Inadimplência e cobrança manual

- **Contexto:** a inadimplência empresarial bateu recorde, com 9,4 milhões de CNPJs negativados em setembro de 2026, dos quais 8,9 milhões são MPEs ([letsmoney/Serasa](https://www.letsmoney.com.br/credito/serasa-inadimplencia-empresas-setembro-2026/)). É um contexto macro, sem dado direto sobre cobrança manual. Serviços concentram cerca de 56% dos inadimplentes.
- **Assinaturas que dependem do lojista:** na Vindi, o consumidor não consegue cancelar a recorrência ([RA](https://www.reclameaqui.com.br/vindi/nao-consigo-cancelar-a-cobranca-recorrente_uX_ai3VunhTtiZU6/)). O intermediário joga a responsabilidade para o lojista, e isso gera chargeback.
- **RecebeAqui:** "recorrência reconhecida como cobrança única", com perda de pagamentos de mais de 20 clientes ([RA](https://www.reclameaqui.com.br/recebeaqui/erro-em-cobranca-recorrente-causa-prejuizo-ao-cliente-recebeaqui_Kbj8nK4OAPHTXMED/)).
- **Implicação:** uma régua automática por WhatsApp, cancelamento self-service pelo pagador e status claro da assinatura reduzem a inadimplência e as disputas.

### 7. Emissão de NF quebrada (Portal Nacional NFS-e, 2026)

- **Asaas:**
  - "Asaas não emite notas fiscais automaticamente desde 01/01/2026" ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/asaas-nao-emite-notas-fiscais-automaticamente-desde-0101-impactando-a-operacao-fiscal-e-contabil-da-empresa_tgKh1E7YpxAfyf8c/)).
  - "Código de tributação inválido" em Vila Velha ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/asaas-nao-emite-nfs-e-em-vila-velha-es-e-me-obriga-a-emitir-manualmente_djh9Zx_r3Rjwozkw/)).
  - Problemas após a migração para o Portal Nacional ([RA](https://www.reclameaqui.com.br/asaas-gestao-financeira/problemas-na-emissao-de-nfs-e-apos-migracao-para-portal-nacional-e-suporte-ineficiente-da-asaas_f1skWeWhEpWOaE7B/)).
- **Implicação:** NF é desejada, mas é um terreno minado (código de serviço, NBS, município). Convém oferecer um assistente de configuração e um "modo manual assistido", não prometer 100% de automação.

### 8. Baixa e conciliação (Pix sem identificação, boleto pago sem baixa)

- **Pix por chave estática:** chega sem identificador. Um projeto real registra "54 Pix sem vínculo em um mês" e diz que a sugestão automática por CPF não acertava ([GitHub PR](https://github.com/fn-edificacoes/fn-edificacoes-frontend/pull/84)). O Mercado Pago recomenda cruzar valor, horário e nome antes da baixa manual ([MP blog](https://www.mercadopago.com.br/blog/integrar-conciliacao-pix-sistema-gestao)).
- **Boleto:** "boleto pago, valor debitado, mas cobrança segue pendente" ([RA MP](https://www.reclameaqui.com.br/mercado-pago/pagamento-de-boleto-aceito-valor-debitado-mas-compra-nao-aprovada-e-cobranca-segue-pendente_v2cD4zA-EZizTkn7/)).
- **Iugu:** saque travado por cerca de 2 meses devido a um "erro sistêmico" no banco cadastrado ([RA](https://www.reclameaqui.com.br/iugu/saque-feito-e-travado-nao-vem-o-dinheiro_rp2bedi1oe5Skvtj/)).
- **Implicação:** usar sempre Pix dinâmico (QR por cobrança). Criar uma tela "pagamentos não identificados" com sugestão de vínculo. Manter webhook idempotente e uma reconciliação diária de segurança via API.

### 9. Pix Automático ainda pouco adotado ou mal entendido

- **Volume:** 8,92 milhões de transações em set/2026, ou 0,12% das transações Pix ([fintechnode](https://www.fintechnode.com.br/fintech/pix-automatico-8-9-milhoes-cobrancas-mes/)).
- **Barreiras citadas:** é preciso nova autorização do cliente; as empresas não modernizaram seus sistemas (Febraban); as regras de ciclo são rígidas (Adyen); a cobrança falha se não houver saldo ([Canaltech](https://canaltech.com.br/mercado/por-que-o-pix-automatico-ainda-nao-decolou-entenda-os-motivos-da-baixa-adesao/), [Finsiders](https://finsidersbrasil.com.br/pagamentos/pix/um-ano-depois-pix-automatico-ainda-nao-pegou-e-ha-um-motivo/)).
- **Oportunidade:** quem tornar a adesão trivial ganha. A Hotmart relata +32 p.p. de retenção ([CartaCapital](https://www.cartacapital.com.br/do-micro-ao-macro/pix-automatico-aumenta-retencao-da-hotmart-em-32-pontos-percentuais-com-integracao-via-ebanx/)).

### 10. Interface poluída ou complexa e produtos pensados para dev ou financeiro

- **Asaas:** "não gosto da visualização das cobranças no painel... muito poluído" (Capterra, [link](https://www.capterra.com/p/207097/ASAAS/)). Também: "a interface poderia ser atualizada" ([B2B Stack](https://www.b2bstack.com.br/compare/asaas-vs-vindi)).
- **Vindi, Iugu e Superlógica:** cobram mensalidade alta, exigem implantação ou consulta comercial e têm preço por cliente na base ([portalsoftware](https://portalsoftware.com.br/software/superlogica-assinaturas)). Não servem ao leigo.
- **InfinitePay:** até a FAQ se contradiz sobre aceitar Pix no link ([AbacatePay](https://www.abacatepay.com/blog/alternativas-a-infinitepay)). Essa confusão é uma dor de clareza.

---

## 3. Contexto regulatório

### 3.1 Pix Automático (BCB, em vigor desde 16/06/2025)

- **Como funciona:**
  - O recebedor cria a recorrência (valor fixo ou variável, periodicidade).
  - O pagador **autoriza uma única vez** no app do banco, por notificação (sem QR) ou por QR Code.
  - Na jornada com QR, a autorização pode vir junto com o primeiro pagamento imediato ([manual Banrisul](https://banrisul.com.br/bob/site/link/midias/46999_Manual-Pix-Automomatico-para-Empresa-Conveniada-Recebedora.pdf), [guia BCB](https://liftchallenge.bcb.gov.br/content/estabilidadefinanceira/pix/automatico/guia_pix_automatico.pdf)).
- **Regras operacionais (fontes secundárias; confirmar no regulamento do BCB):**
  - A instrução de cobrança deve chegar ao banco **de 2 a 10 dias antes** da liquidação ([nacao.digital](https://nacao.digital/blog/pix-automatico/)).
  - O pagador pode cancelar um débito até as 23h59 da véspera. Cancelar a autorização derruba os agendamentos futuros, mas **não cancela o contrato** ([autopix](https://autopix.com.br/pix-automatico)).
  - Retentativas nos 7 dias seguintes **só se a autorização permitir**. Uma falha não cancela a autorização.
  - O pagador define o limite. A autorização não é portável entre bancos.
  - Obrigatório para todos os bancos desde jan/2026, segundo [fintechnode](https://www.fintechnode.com.br/fintech/pix-automatico-8-9-milhoes-cobrancas-mes/).
  - A IN BCB 769 (set/2026) ajustou regras operacionais ([GX Capital](https://gx.capital/pix-automatico-bc-ajusta-regras-operacionais)).
  - A partir de 01/07/2027, contas-salário poderão autorizar.
- **Custo:** no Asaas, sai pelo preço do Pix normal, sem extra ([central Asaas](https://central.ajuda.asaas.com/hc/pt-br/articles/41912520942235-Quais-s%C3%A3o-as-taxas-do-Pix-Autom%C3%A1tico-no-Asaas)). Na Efí, cerca de R$ 3,50 por cobrança [3º].
- **O que muda para assinaturas:**
  1. É a primeira alternativa de recorrência **sem cartão de crédito** e sem boleto mensal. Atinge quem não tem cartão ou limite.
  2. É mais barata que o cartão e liquida na hora, não em D+30.
  3. **Elimina o "mandar o Pix todo mês"**, que hoje é a régua manual de muitos autônomos.
  4. Exige UX de adesão excelente: um link ou QR em que o primeiro pagamento já autoriza os próximos, com explicação clara do limite e do cancelamento.
  5. A régua precisa tratar falha por saldo: lembrar de deixar saldo, oferecer retentativa e trocar para Pix comum ou cartão como fallback.

### 3.2 Pix por aproximação

- **Lançamento:** Google Pay em 04/11/2024, com C6 e PicPay, e lançamento amplo previsto para 28/02/2025.
- **Como funciona:** roda via **Jornada Sem Redirecionamento (JSR)** do Open Finance. O usuário vincula a conta uma vez e define limites ([Finsiders](https://finsidersbrasil.com.br/noticias-sobre-fintechs/google-lanca-pix-por-aproximacao-com-itau-picpay-e-c6/)).
- **Limite:** padrão de R$ 500 por transação. A Resolução BCB 541 (18/12/2025) obriga a oferta ao público geral a partir de 22/04/2026 ([Finsiders](https://finsidersbrasil.com.br/reportagem-exclusiva-fintechs/pix-por-aproximacao-faz-um-ano-com-numeros-timidos-e-trava-da-apple/)).
- **Adoção:** os números ainda são tímidos e há uma "trava da Apple" (NFC no iPhone).
- **Para nós:** é relevante só para venda presencial (tap). **Não é MVP.** A JSR, porém, é a mesma base de um futuro "Pix por link sem copiar e colar".

### 3.3 Regras de split

- **No Asaas:**
  - O split é feito só via API e todas as partes precisam ter conta Asaas.
  - Pode ser em percentual sobre o **valor líquido** (após a taxa do Asaas) ou em valor fixo que não ultrapasse o líquido ([blog Asaas](https://blog.asaas.com/split-de-pagamento/), comentário de usuário).
  - As subcontas são financeiramente separadas. Algumas configurações, como os dados fiscais para NF, precisam ser feitas em cada subconta ([docs.asaas.com](https://docs.asaas.com/docs/creating-subaccounts)).
  - **Modelo de receita natural do RecebeFácil:** split fixo ou percentual de cada cobrança da subconta para a conta-mãe, ou mensalidade debitada da subconta.
- **BCB:**
  - A **Resolução BCB 522/2025** tornou obrigatória a participação de subcredenciadores (subadquirentes) na liquidação centralizada, como recebedores e pagadores, independentemente do volume. O prazo foi por volta de 11/05/2026 ([Barcellos Tucunduva](https://barcellostucunduva.com.br/2026/03/22/bcb-publica-nova-regra-sobre-arranjos-de-pagamento/), [NDM](https://ndmadvogados.com.br/artigo/liquidacao-centralizada-subadquirente/)).
  - **Para nós:** como o Asaas é a instituição de pagamento e nós orquestramos subcontas, **não somos subcredenciador**, desde que nunca custodiemos os recursos. Validar com jurídico.
- **Split payment tributário (reforma, IBS/CBS):** é outro conceito.
  - LC 214/2025 e Decreto 12.955/2026. Retenção automática dos tributos na liquidação.
  - Início **facultativo em 2027**, para B2B no regime regular via boleto, Pix e TED.
  - O Simples Nacional terá quitação automática a partir de 2027 (Resolução CGSN 190/2026, segundo [escaleicontabil](https://www.escaleicontabil.com.br/blog/split-payment-ibs-cbs-simples-nacional)).
  - Datas divergentes; confirmar ([JUS Braziliense](https://blogs.correiobraziliense.com.br/jusbraziliense/2026/07/29/split-payment-a-reforma-tributaria-vai-passar-pelo-caixa-da-sua-empresa/)).
  - O Asaas é quem terá de reter. Nós precisamos **exibir o valor líquido de impostos** no extrato no futuro.

---

## 4. O que o RecebeFácil deve entregar ("simples, funcional e intuitivo")

### 4.1 MVP (ordem de prioridade)

1. **Onboarding guiado que minimize reprovação no KYC do Asaas** (dor 5 e dor 1):
   - Wizard com CPF ou CNPJ, validação local de documento, selfie e comprovante (legibilidade, CPF e CNPJ ativos, nome igual ao documento).
   - Explicação de "por que pedimos isso".
   - Status da conta em linguagem humana (em análise, aprovada, pendente de X).
   - Aviso preventivo sobre atividades proibidas.
2. **Cadastro de produto ou serviço em 30 segundos:**
   - Nome, preço, tipo (avulso ou recorrente), periodicidade e foto opcional.
   - Template por nicho: aula, consulta, mensalidade, produto físico.
3. **Link de pagamento único por produto e por cobrança:**
   - Pix (QR dinâmico), boleto e cartão (parcelamento configurável, com quem paga os juros).
   - Página de checkout mobile-first com a marca do vendedor.
   - Compartilhamento por WhatsApp em 1 toque.
4. **Assinaturas com Pix Automático como opção de destaque**, além de cartão recorrente e boleto/Pix mensal:
   - Adesão em um passo (primeiro pagamento + autorização).
   - Cancelamento self-service pelo pagador, com link no recibo (reduz chargeback e reclamação; dor 6).
5. **Baixa automática à prova de falhas:**
   - Webhooks Asaas idempotentes, mais um job de reconciliação diário via API.
   - Status simples: aguardando, pago, atrasado, cancelado.
   - Sempre Pix dinâmico. **Nunca** pedir Pix por chave estática.
6. **Régua de cobrança própria, transparente e sem surpresa de custo** (dores 3 e 6):
   - Desligar as notificações nativas do Asaas na criação da cobrança.
   - Régua padrão D-3, D0, D+2, D+7 (referência de mercado: [zapext](https://www.zapext.com/blog/regua-de-cobranca-whatsapp)), editável.
   - E-mail grátis no MVP. WhatsApp com o **custo exibido antes de ativar**.
   - Botão "cobrar agora" com mensagem pronta.
7. **Painel "quanto vou receber e quando":**
   - Saldo disponível, a receber por data (deixando claro D+32 no cartão vs Pix na hora), taxas por cobrança e valor líquido.
   - Simulador "se cobrar R$ X por Y, você recebe Z em tal data".
8. **Transparência de taxas na criação de cada cobrança** (dor 3): mostrar a taxa do meio de pagamento e a taxa do RecebeFácil.
9. **Notificações para o vendedor:** "Fulano pagou R$ 150" (push ou e-mail) e um resumo diário.
10. **Suporte humano acessível com SLA e escalonamento para casos de bloqueio do Asaas** (dor 4): chat com humano em horário comercial e uma base de ajuda.
11. **Gestão básica de clientes:** cadastro, histórico de cobranças e exportação CSV.

### 4.2 Depois do MVP (v2 e v3)

- **NFS-e automática** com assistente de configuração (código de serviço, NBS, município, Portal Nacional) e fallback manual (dor 7). Pode ir para o MVP+ se o público-alvo for de serviços.
- **WhatsApp oficial (Cloud API)** como canal principal, com botão de pagamento na conversa.
- **Retentativa inteligente para cartão e Pix Automático**, com troca de meio de pagamento por link.
- **Antecipação de recebíveis** via Asaas, com custo explícito.
- **Carnê ou parcelamento em boleto e Pix**, desconto por pontualidade, juros e multa automáticos.
- **Conciliação de Pix não identificado** (sugestão por valor, horário e nome) e importação de pagamentos externos.
- **Split entre parceiros** (ex.: estúdio e professor).
- **Integração com contador:** exportação e acesso do contador.
- **Checkout embutível** (widget ou botão) para sites e Instagram.
- **Relatórios de MRR, churn e inadimplência** para assinaturas.
- **Pix por aproximação ou tap-to-pay** para venda presencial (baixa prioridade).
- **Preparação para o split payment de IBS/CBS** em 2027 (exibir valor líquido de tributos).

---

## 5. Diferenciais possíveis

1. **"Zero surpresa de taxa":**
   - Toda cobrança mostra quanto o vendedor recebe, quando e quanto pagou de taxa, incluindo mensageria.
   - É o oposto da dor nº 3 do Asaas.
2. **Pix Automático "para leigos":**
   - Poucos players fazem isso bem. Os grandes ou são para dev (Asaas API, Iugu) ou caros (Vindi).
   - Um "link de assinatura via Pix" com adesão em um passo e uma régua que trata falta de saldo é um posicionamento claro.
3. **Proteção anti-bloqueio:**
   - Onboarding que pré-valida documentos e educa sobre uso permitido.
   - Monitor de sinais de risco (pico de volume, muitos estornos) que alerta o vendedor antes do bloqueio do Asaas.
   - Canal de escalonamento direto. Nenhum concorrente vende isso.
4. **Régua no WhatsApp com tom humano e custo previsível:** franquia de mensagens no plano, em vez de cobrança por envio.
5. **Cancelamento e autoatendimento do pagador:**
   - Portal do pagador para ver faturas, trocar cartão, pagar atrasado e cancelar.
   - Reduz chargebacks e a carga de suporte do vendedor.
6. **Preço simples:**
   - Por exemplo, um plano grátis com taxa por transação e um plano fixo barato.
   - Contraponto: Vindi cobra R$ 299+, Iugu R$ 149+ e Superlógica é sob consulta.
7. **Clareza de prazo:** Pix como padrão (na hora) e cartão com um aviso "cai em D+32, antecipe por X%".
8. **Templates por vertical:** professores, personal trainers, clínicas, escolinhas e assinaturas de produto, com régua e textos prontos.

---

## 6. Riscos e alertas

- **Nome:** a Conta Azul tem um produto chamado **"Receba Fácil"** ([contaazul.com/pro/receba-facil](https://contaazul.com/pro/receba-facil)) e existe o domínio recebafacil.com. Também há a "Cobre Fácil" no mesmo segmento. **Fazer busca de marca no INPI antes de lançar.**
- **Dependência do Asaas:** as subcontas herdam a política de risco do Asaas e o bloqueio de uma subconta afeta a nossa reputação. Negociar SLA e canal de escalonamento, e ler os [Termos do Asaas](https://central.ajuda.asaas.com/hc/pt-br/articles/32096847160859-Termos-e-Condi%C3%A7%C3%B5es-de-Uso) sobre bloqueio e encerramento.
- **Custo unitário:** o Pix do Asaas, de R$ 1,99 por cobrança [3º], torna caro o tíquete baixo (ex.: R$ 20). Concorrentes como Cora, Nubank, InfinitePay e PicPay oferecem Pix grátis. Negociar tabela por volume com o Asaas.
- **NF no Portal Nacional:** instável em 2026. Não prometer automação total.

---

## 7. Fontes consultadas (apareceram nos resultados de busca; páginas não abertas por inteiro)

Todas as URLs citadas inline acima. Principais:
- **Asaas:**
  - [blog taxas](https://blog.asaas.com/taxas-asaas/)
  - [régua](https://www.asaas.com/regua-de-cobranca)
  - [cobrança cartão](https://www.asaas.com/cobranca-cartao)
  - [Pix Automático](https://central.ajuda.asaas.com/hc/pt-br/articles/41912520942235-Quais-s%C3%A3o-as-taxas-do-Pix-Autom%C3%A1tico-no-Asaas)
  - [subcontas](https://docs.asaas.com/docs/creating-subaccounts)
  - [RA](https://www.reclameaqui.com.br/empresa/asaas-gestao-financeira/)
- **Concorrentes:**
  - [iugu planos](https://iugu.com/planos/?hsLang=pt-br)
  - [Vindi Pix](https://vindi.com.br/formas-de-pagamentos/pix/)
  - [Conta Azul taxas](https://ajuda.contaazul.com/hc/pt-br/articles/44609143017741-Cobran%C3%A7as-quais-s%C3%A3o-os-servi%C3%A7os-e-taxas-aplic%C3%A1veis-das-Cobran%C3%A7as-da-Conta-Azul)
  - [Cobre Fácil planos](https://www.cobrefacil.com.br/planos)
  - [Nu Empresas](https://nubank.com.br/empresas/solucoes-para-cobranca)
  - [Cora boletos](https://www.cora.com.br/boletos/)
  - [InfinitePay gestão de cobrança](https://www.infinitepay.io/gestao-de-cobranca)
  - [MP assinaturas](https://www.mercadopago.com.br/ferramentas-para-vender/assinaturas)
- **Pix, regulação e mercado:**
  - [Guia BCB Pix Automático](https://liftchallenge.bcb.gov.br/content/estabilidadefinanceira/pix/automatico/guia_pix_automatico.pdf)
  - [Finsiders Pix Automático](https://finsidersbrasil.com.br/pagamentos/pix/um-ano-depois-pix-automatico-ainda-nao-pegou-e-ha-um-motivo/)
  - [Finsiders aproximação](https://finsidersbrasil.com.br/reportagem-exclusiva-fintechs/pix-por-aproximacao-faz-um-ano-com-numeros-timidos-e-trava-da-apple/)
  - [EBANX/Hotmart](https://business.ebanx.com/en/press-room/press-releases/por-pix-autom%C3%A1tico-hotmart-aumenta-reten%C3%A7%C3%A3o-de-clientes-em-32-pontos-percentuais-ap%C3%B3s-lan%C3%A7ar-nova-funcionalidade-do-pix-com-ebanx)
  - [Res. BCB 522](https://barcellostucunduva.com.br/2026/03/22/bcb-publica-nova-regra-sobre-arranjos-de-pagamento/)
  - [Serasa inadimplência](https://www.letsmoney.com.br/credito/serasa-inadimplencia-empresas-setembro-2026/)
- **Comparativos de taxas [3º]:**
  - [nacao.digital link de pagamento](https://nacao.digital/blog/link-de-pagamento/)
  - [heropay](https://heropay.ai/guias/taxas-de-pagamento)
  - [abacatepay Stripe](https://www.abacatepay.com/blog/taxas-da-stripe)
  - [calculadoradetaxas MP](https://www.calculadoradetaxas.com.br/public/mercado-pago)
