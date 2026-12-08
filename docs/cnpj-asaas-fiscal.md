# CNPJ, subcontas Asaas e fiscal (pesquisa de dez/2026)

Registro da pesquisa. Nada aqui foi implementado. Rótulos: **fonte** (li o texto oficial ou a doc), **terceiros** (blog, tabela não oficial), **inferência**, **pendente**.

## Decisão atual

- Enquanto o CNPJ não sai, o sistema segue como **PF** (conta Asaas atual). Nenhuma mudança de código.
- RecebeFácil e eventosbr são da mesma empresa. A eventosbr está em produção e não se mexe nela.
- Modelo: mensalidade (SaaS) mais comissão por transação. O split do Asaas paga o parceiro direto, a conta da plataforma só recebe a parte dela. A nota fiscal é só sobre mensalidade e comissão.

## Asaas, subcontas (fonte: docs.asaas.com)

- Só conta **CNPJ** cria subconta. PF não cria.
- **Não BaaS**: o titular recebe e-mail de ativação e usa a UI da Asaas.
- **BaaS** (ex White Label): a plataforma conduz a jornada, o cliente não acessa a Asaas. Exige habilitação prévia pelo gerente de conta. Sandbox: Configurações > Sandbox, "BaaS para subcontas" e "Autoaprovação de subcontas".
- Fluxo BaaS: `POST /v3/accounts` (campos `taxRegime`, `webhooks`, `loginEmail`, `accessTokenConfig`), esperar 15 s, `GET /v3/myAccount/documents`, `onboardingUrl` (link externo, sem upload por API) ou `POST /v3/myAccount/documents/{id}`, `GET /v3/myAccount/status` (`general` = APPROVED), webhooks `ACCOUNT_STATUS_*` (idempotência pelo `id` do evento).
- Confirmação anual de dados comerciais: `EXPIRING_SOON` 40 dias antes, `EXPIRED` restringe a API, correção por `POST /v3/myAccount/commercialInfo`.
- Chaves de API de subconta só no BaaS, após o período de avaliação.
- Período de avaliação: até 10 subcontas, R$ 2.000 em cobranças por subconta, até 60 dias. Sai com homologação regulatória, que pode ser pedida a qualquer momento. Saldo nunca é bloqueado.
- Textos obrigatórios de marca e responsabilidade (Resoluções Conjuntas 16/17, Playbook enviado sob pedido). Pode haver taxa de criação de subconta.
- Código atual: `lib/subaccount.ts`, `lib/asaas.ts` (`createAccount` sem `taxRegime` e `webhooks`), `lib/asaas-webhook.ts` (só eventos de pagamento, sem `ACCOUNT_STATUS`).
- Mudanças propostas, **não feitas**: `taxRegime`/`loginEmail`/`webhooks` no `createAccount`, endpoints de documentos e `commercialInfo`, handler de `ACCOUNT_STATUS`, etapa `onboardingUrl` em `/recebimentos`, alertas da confirmação anual, colunas aditivas no banco.

## Enquadramento

- **MEI não serve** (terceiros): atividades de software e intermediação não constam, e o teto é R$ 81 mil.
- Recomendação (inferência): **ME no Simples Nacional**. O contador confirma.
- CNAE (terceiros): principal 6203-1/00 (software não customizável, SaaS). Secundário 7490-1/04 (intermediação e agenciamento). Candidato 7990-2/00 (reservas e venda de ingressos). Não se aplicam 8230-0/01 (organização de eventos, a eventosbr só intermedeia) e 6619-3/99.
- LC 123, art. 17 XI (vedação a intermediação) está **revogado** (fonte).
- Art. 17 I veda "administração de contas a pagar e a receber". **Pendente** se pega a plataforma (leitura jurídica).
- Anexo III ou V (fonte, LC 123 art. 18 §5º-B, D, I, J, M): intermediação e consultoria vão ao Anexo V se folha/receita < 28% e ao III se ≥ 28% (Fator R, pró-labore conta, art. 24).
- Faixas Anexo III: até 180 mil 6%, 360 mil 11,2% (PD 9.360), 720 mil 13,5% (PD 17.640), 1,8 mi 16% (PD 35.640). Anexo V: 15,5%, 18% (PD 4.500), 19,5% (PD 9.900), 20,5% (PD 17.100), 23% (PD 62.100). Alíquota efetiva = (RBT12 × alíq − PD) / RBT12.
- Projeção: R$ 50 mil por mês dá III 10,56% = R$ 5.280/mês e V 17,85% = R$ 8.925/mês. R$ 50 mil por ano dá III 6% = R$ 3.000 e V 15,5% = R$ 7.750.
- Tabela DAS de 2027: **pendente**, não achei a oficial.

## Nota fiscal

- LC 116 (fonte): 1.05 licenciamento/cessão de uso de programas, 10.02 intermediação de títulos e contratos quaisquer, 10.04 leasing/franquia/factoring, 10.05 bens móveis ou imóveis.
- Códigos nacionais (terceiros): 01.05.01 licenciamento de programas (mensalidade), 10.02.01 títulos e valores, 10.02.02 contratos quaisquer (mais próximo da comissão, inferência). 10.05.01 ou 10.05.02 diverge entre fontes. Anexo B oficial em gov.br/nfse **não foi acessado**.
- NFS-e Nacional obrigatória para ME/EPP do Simples a partir de 01/11/2026 (terceiros, CGSN 191/2026).
- Asaas (fonte): NFS-e por conta com configuração fiscal própria (`/v3/fiscalInfo`), `POST /v3/invoices` ligada a cobrança ou avulsa. Que a Asaas emita a avulsa da comissão a partir da conta que a recebe **não está documentado**, só o gerente responde.
- Prática de mercado (terceiros, só Sympla achada): o organizador emite a nota do ingresso, a plataforma emite uma nota mensal consolidada da sua taxa ao organizador, no início do mês seguinte.

## Reforma tributária 2027 (fonte: LC 214/2025, LC 227/2026, doc Asaas)

- 2026: CBS 0,9% e IBS 0,1% (teste). 2027–2028: IBS 0,05% + 0,05%, CBS = referência − 0,1 p.p.
- Referência da CBS 2027 (terceiros e Senado): TCU calculou 11,3468% (≈ 11,3%). Resolução do Senado **pendente** (prazo 15 ou 22/12/2026, fontes divergem). Se valer, IBS 0,1% e CBS 11,2%.
- Simples pode optar pelo regime regular de IBS/CBS (LC 214 art. 41 §3; LC 123 art. 13 §§9–11, semestres em jan/jul, opção em set/mar).
- Art. 22 da LC 214 (plataforma digital): responsabilidade solidária se o fornecedor não emite documento fiscal ou a plataforma não presta informação. Porto seguro via split payment mais informações (§5–7). Opções §12 (emitir em nome do fornecedor e recolher) e §13 (substituta tributária). Não vale se a plataforma não controla cobrança, pagamento, termos e entrega (§11). **Pendente** enquadrar RecebeFácil e eventosbr.
- Split payment tributário: arts. 31–35, data de início **pendente**.
- ISS e ICMS: marco 2033 (inferência, EC 132). Não li o dispositivo que os extingue.
- Cronograma Asaas para NFS-e: 01/10/2026 regra geral, 01/12/2026 cenários específicos, 01/01/2027 IBS/CBS para Simples. Campos novos em `taxes`: `nbsCode`, `taxSituationCode`, `taxClassificationCode`, `operationIndicatorCode`. `federalServiceTaxCode` fica no cadastro do serviço municipal.

## Perguntas para o contador

1. ME no Simples, CNAEs 6203-1/00 e 7490-1/04 e o 7990-2/00. Anexo III ou V e Fator R com pró-labore.
2. O art. 17 I da LC 123 atinge a plataforma que recebe e repassa por split?
3. A plataforma é "plataforma digital" do art. 22 da LC 214? Vale §12 ou §13?
4. Ficar no Simples ou optar pelo regime regular de IBS/CBS, e quando.
5. Item da LC 116 e código nacional para mensalidade e para comissão. Nota mensal consolidada ou por transação.
6. Obrigações acessórias do split payment tributário.

## Perguntas para o gerente da Asaas

1. Habilitação BaaS para a empresa, prazo e taxas de criação de subconta.
2. Homologação regulatória para sair do período de avaliação.
3. A Asaas emite NFS-e avulsa da comissão a partir da conta que a recebe? Como configurar.
4. Como a Asaas vai tratar o split payment tributário.
5. Playbook de adequação (textos de marca e responsabilidade).
