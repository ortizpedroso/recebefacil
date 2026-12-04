# Plano de negócio do RecebeFácil

Data de dezembro de 2026. O ponto de partida é zero clientes pagantes. Por isso não existe dado de demanda, de conversão ou de cancelamento. Todo número de mercado vem de `docs/pesquisa-mercado.md` e `docs/revisao-geral.md`. Esta pesquisa não foi refeita aqui.

## 0. Como ler os números

Cada número leva uma etiqueta.

| Etiqueta | Significado |
| --- | --- |
| [oficial] | Preço nosso no código ou página do próprio fornecedor |
| [terceiros] | Valor de blog, agregador ou tabela de referência não conferida na fonte |
| [estimativa] | Suposição deste plano. O dono deve trocar pelo valor real assim que tiver |
| [proposta] | Preço ou regra sugerida, ainda não existe no produto |

As contas foram feitas em planilha simples e arredondadas para o centavo. Os clientes são arredondados para cima.

## 1. O que vendemos e quanto cobramos

| Item | Valor | Etiqueta |
| --- | --- | --- |
| Plano Gestão | R$ 49,90 por mês, sem taxa por cobrança | [oficial] preço configurado em Plataforma |
| Plano Integrado | R$ 39,90 por mês | [oficial] |
| Margem da plataforma no Integrado | R$ 0,50 por cobrança paga pelo link, mais 1 ponto percentual sobre o valor no cartão | [oficial] `lib/fees.ts`, `DEFAULT_MARGIN_FIXED_CENTS = 50` e `DEFAULT_MARGIN_BP = 100` |
| Teste grátis | 14 dias, sem cartão | [oficial] `lib/billing.ts`, `TRIAL_DAYS = 14` |
| Campanha de desconto | Percentual de 1% a 90% nos N primeiros meses, uma campanha por vez | [oficial] `lib/promotions.ts` |
| Cortesia | Empresa usa sem mensalidade e sem margem | [oficial] `lib/subscription.ts` e `lib/asaas-checkout.ts` |

A margem e os preços são editáveis na tela Plataforma. Se o dono mudar, as contas abaixo mudam junto.

### Taxas que o lojista paga ao Asaas (não são custo nosso)

| Meio | Taxa Asaas | Etiqueta |
| --- | --- | --- |
| Pix | R$ 1,99 | [terceiros] tabela de jul/2026 em `lib/fees.ts`. Em nov/2026 o site mostrava R$ 2,15 com promoção de R$ 1,08 |
| Boleto | R$ 1,99 | [terceiros] |
| Cartão à vista | 2,99% + R$ 0,49 | [terceiros] |
| Notificação WhatsApp do Asaas | R$ 0,55 por envio | [oficial] página da régua do Asaas, citada na pesquisa |
| Pacote e-mail + SMS do Asaas | R$ 0,99 | [oficial] |

Estas taxas saem da subconta do lojista. Elas importam para o discurso de venda, não para a nossa margem.

## 2. Custos variáveis por cliente

| Custo | Valor por cliente por mês | Etiqueta |
| --- | --- | --- |
| Tarifa Pix da fatura da mensalidade (cobrada pelo Asaas na nossa conta) | R$ 1,99 | [estimativa] |
| WhatsApp pelo número da plataforma, cota de 150 mensagens usada inteira | 150 x R$ 0,035 = R$ 5,25 | [oficial] preço Meta Brasil para utilidade. Uso cheio da cota é [estimativa] pessimista |
| E-mail pelo SMTP da Hostinger | R$ 0,00 marginal | [estimativa] já incluso no plano de hospedagem |
| Imposto sobre a receita, cenário A | 6% | [estimativa] Simples Nacional, faixa inicial |
| Imposto sobre a receita, cenário B | 15,5% | [estimativa] Simples Nacional com enquadramento menos favorável |

A Meta cobra R$ 0,035 por mensagem entregue de utilidade, autenticação e serviço. A categoria marketing custa R$ 0,3217 [oficial]. Os lembretes de cobrança devem ficar cadastrados como utilidade. Se a Meta reclassificar um modelo como marketing, o custo por mensagem sobe nove vezes. Vale revisar a categoria de cada modelo todo mês.

Uma régua completa usa até 5 mensagens por cobrança. A cota de 150 cobre a régua inteira de 30 cobranças por mês.

A tributação do SaaS depende do CNAE e do Fator R. O enquadramento no Anexo III ou no Anexo V muda muito o imposto. Contrate um contador antes da primeira fatura.

## 3. Margem de contribuição por plano

Margem de contribuição = receita menos custos variáveis. É o que sobra de cada cliente para pagar os custos fixos e virar lucro.

### 3.1 Plano Gestão

| Linha | Cenário A (6%) | Cenário B (15,5%) |
| --- | --- | --- |
| Receita | R$ 49,90 | R$ 49,90 |
| Tarifa Pix da fatura | R$ 1,99 | R$ 1,99 |
| WhatsApp (cota cheia) | R$ 5,25 | R$ 5,25 |
| Imposto | R$ 2,99 | R$ 7,73 |
| **Margem de contribuição** | **R$ 39,67** | **R$ 34,93** |

### 3.2 Plano Integrado com N cobranças pagas pelo link

Premissa [estimativa] de tíquete médio de R$ 100, com 70% Pix ou boleto e 30% cartão. A margem média fica em R$ 0,50 + 30% x R$ 1,00 = R$ 0,80 por cobrança paga.

| Cobranças pagas no mês | Receita (39,90 + N x 0,80) | Imposto A | Margem A (6%) | Imposto B | Margem B (15,5%) |
| --- | --- | --- | --- | --- | --- |
| 0 | R$ 39,90 | R$ 2,39 | R$ 30,27 | R$ 6,18 | R$ 26,48 |
| 20 | R$ 55,90 | R$ 3,35 | R$ 45,31 | R$ 8,66 | R$ 40,00 |
| 50 | R$ 79,90 | R$ 4,79 | R$ 67,87 | R$ 12,38 | R$ 60,28 |
| 100 | R$ 119,90 | R$ 7,19 | R$ 105,47 | R$ 18,58 | R$ 94,08 |

Todas as linhas descontam R$ 1,99 da fatura e R$ 5,25 de WhatsApp. Acima de 30 cobranças a régua completa passa da cota de 150 mensagens. Aí entra o pacote de mensagens da seção 7.

Leitura. O Integrado só supera o Gestão quando o lojista recebe mais de 12 cobranças por mês pelo link. Por isso o Integrado precisa de uso real, não só de assinatura.

### 3.3 Cenário base usado no resto do plano

| Premissa | Valor | Etiqueta |
| --- | --- | --- |
| Mistura de planos | 50% Gestão e 50% Integrado com 20 cobranças | [estimativa] |
| Imposto | 6% | [estimativa] |
| Margem de contribuição média | (39,67 + 45,31) / 2 = R$ 42,49 | calculado |
| Cenário conservador | 50% Gestão e 50% Integrado sem cobranças, imposto de 15,5% | R$ 30,71 |

## 4. Custos fixos mensais

| Item | Valor | Etiqueta |
| --- | --- | --- |
| Parte do VPS Hostinger (dividido com outro produto) | R$ 150 | [estimativa] troque pelo valor real, faixa de R$ 100 a R$ 200 |
| Domínio | R$ 5 | [estimativa] cerca de R$ 60 por ano |
| E-mail Hostinger | R$ 20 | [estimativa] pode já estar no plano |
| Contador | R$ 400 | [estimativa] |
| Ferramentas (IA, design, agenda de posts) | R$ 200 | [estimativa] |
| Certificado digital e taxas do CNPJ | R$ 25 | [estimativa] |
| **Total** | **R$ 800** | [estimativa] |

O pró-labore não está aqui. O "líquido" deste plano é o que sobra para os sócios depois de tudo. Com 10 SaaS, VPS, contador e ferramentas podem ser divididos, e o fixo de cada produto cai.

Na escala de R$ 20 mil líquido o custo fixo sobe. Haverá suporte de meio período, servidor próprio e mais ferramentas. Usamos R$ 4.000 como fixo de escala [estimativa].

## 5. Meta de clientes

### 5.1 Fórmula

Líquido = clientes x (margem de contribuição − churn x CAC) − custo fixo.

O termo "churn x CAC" é o custo de repor quem cancela. Com 5% de churn e CAC de R$ 100, cada cliente "custa" R$ 5 por mês em reposição.

### 5.2 Sem custo de aquisição (só indicação e conteúdo orgânico)

| Meta | Cenário base (R$ 42,49) | Conservador (R$ 30,71) |
| --- | --- | --- |
| Empate (R$ 0 líquido) | 19 clientes | 27 clientes |
| R$ 2.000 líquido | 66 clientes | 92 clientes |
| R$ 20.000 líquido | 490 clientes | 678 clientes |

### 5.3 Com churn e CAC (cenário base, fixo de R$ 800)

Clientes pagantes para R$ 2.000 líquido por mês.

| Churn mensal | CAC R$ 50 | CAC R$ 100 | CAC R$ 200 |
| --- | --- | --- | --- |
| 3% | 69 | 71 | 77 |
| 5% | 71 | **75** | 87 |
| 8% | 73 | 82 | 106 |

Clientes pagantes para R$ 20.000 líquido por mês.

| Churn mensal | CAC R$ 50 | CAC R$ 100 | CAC R$ 200 |
| --- | --- | --- | --- |
| 3% | 508 | 527 | 571 |
| 5% | 521 | **555** | 641 |
| 8% | 541 | 604 | 786 |

Com o fixo de escala de R$ 4.000, a meta de R$ 20 mil com churn de 5% e CAC de R$ 100 sobe para 641 clientes.

No cenário conservador, com churn de 5% e CAC de R$ 100, os números viram 109 clientes para R$ 2 mil e 810 para R$ 20 mil.

**Cenário base escolhido** (churn de 5% e CAC de R$ 100, ambos [estimativa]). Empate em 22 clientes, R$ 2 mil líquido com 75 clientes, R$ 20 mil líquido com 555 clientes (641 com fixo de escala).

### 5.4 Payback e valor do cliente

| Indicador | CAC R$ 50 | CAC R$ 100 | CAC R$ 200 |
| --- | --- | --- | --- |
| Payback (CAC / margem de R$ 42,49) | 1,2 mês | 2,4 meses | 4,7 meses |

| Churn mensal | Vida média | Valor do cliente (margem / churn) |
| --- | --- | --- |
| 3% | 33 meses | R$ 1.416 |
| 5% | 20 meses | R$ 850 |
| 8% | 12,5 meses | R$ 531 |

Regra prática. O CAC não deve passar de R$ 125, que equivale a 3 meses de margem. Acima disso o caixa sofre antes do retorno.

### 5.5 Quanto tempo leva

A base cresce com novos pagantes por mês e perde o churn. Com churn de 5%, o teto da base é novos por mês dividido por 0,05.

| Novos pagantes por mês | Meses até 75 clientes | Meses até 555 clientes |
| --- | --- | --- |
| 10 | 9 | nunca (teto de 200) |
| 20 | 4 | nunca (teto de 400) |
| 40 | 2 | 23 |
| 60 | 1,3 | 12 |

Para R$ 20 mil com um único SaaS em um ano é preciso trazer cerca de 60 pagantes novos por mês. Isso é aquisição paga constante, não só conteúdo.

## 6. A meta "10 SaaS rendendo R$ 20 mil líquido"

| Leitura | O que exige | Avaliação |
| --- | --- | --- |
| R$ 20 mil no total, cerca de R$ 2 mil por SaaS | Cerca de 75 clientes em cada um, 750 no total, com 10 produtos para manter | Possível em prazo longo. O esforço se espalha em 10 marcas, 10 funis e 10 suportes |
| R$ 20 mil por SaaS, R$ 200 mil no total | Cerca de 555 a 641 clientes em cada um, 5.500 ou mais no total | Não é realista para uma equipe pequena partindo de zero. Exige time de vendas, suporte e marketing dedicados |

Recomendação. Trate R$ 20 mil líquido no total como a meta. O caminho mais curto até ela é provavelmente um SaaS forte com 555 a 641 clientes, e não 10 produtos com 75 cada. O número total de clientes é parecido. Um produto só concentra marca, conteúdo, anúncios e aprendizado.

Os outros SaaS fazem sentido quando reaproveitam a mesma base técnica (login, cobrança, régua, VPS) e o mesmo público. Lançar o SaaS número 2 antes do número 1 ter tração divide a atenção e atrasa os dois.

### 6.1 Portões de decisão

| Portão | Quando | Critério para seguir | Se não bater |
| --- | --- | --- | --- |
| Portão 1, validação | Dia 90 | 10 clientes pagantes (pagaram ao menos 1 fatura depois do teste). Conversão de teste para pago de 15% ou mais. Ao menos 3 lojistas no Integrado com cobranças pagas | Com menos de 5 pagantes, parar anúncios. Fazer 15 entrevistas com quem testou e não pagou. Rever oferta ou público |
| Portão 2, tração | Antes de iniciar o SaaS número 2 | 75 pagantes (R$ 2 mil líquido). Churn de 5% ou menos por 3 meses seguidos. CAC de R$ 125 ou menos. Suporte abaixo de 5 horas por semana | Não iniciar o próximo SaaS. Investir no gargalo (ativação, churn ou aquisição) |
| Portão 3, escala | Para aumentar a verba de anúncios | Payback abaixo de 3 meses por 2 meses seguidos | Manter a verba e melhorar criativo e página |

Todos os limites acima são [estimativa]. Revise depois de 3 meses de dados reais.

## 7. Pacotes de mensagens [proposta]

Custo de referência R$ 0,035 por mensagem de utilidade [oficial]. Para comparar, o Asaas cobra R$ 0,55 por notificação de WhatsApp [oficial].

| Pacote extra | Preço sugerido | Preço por mensagem | Custo Meta | Margem (Pix de R$ 1,99 e imposto de 6%) |
| --- | --- | --- | --- | --- |
| 500 mensagens | R$ 49,90 | R$ 0,10 | R$ 17,50 | R$ 27,42 |
| 1.000 mensagens | R$ 89,90 | R$ 0,09 | R$ 35,00 | R$ 47,52 |
| 2.000 mensagens | R$ 159,90 | R$ 0,08 | R$ 70,00 | R$ 78,32 |

O lojista paga até cinco vezes menos que pelo WhatsApp do Asaas. Nós mantemos margem acima de 50%. O pacote precisa avisar que vale só para mensagens de cobrança (utilidade). O produto ainda não vende pacotes. Antes de vender, é preciso contar as mensagens por empresa e bloquear o envio quando o saldo acabar.

## 8. Plano de lançamento de 90 dias

| Semanas | Foco | Entregas |
| --- | --- | --- |
| 1 e 2 | Preparar | Busca de marca no INPI (risco de nome citado na pesquisa). Asaas em produção. Home pública com preços e taxas. Contador contratado. Modelos de WhatsApp aprovados como utilidade |
| 3 e 4 | Lançamento fechado | 20 a 30 convites para conhecidos dos públicos-alvo. Campanha real de desconto (exemplo 50% nos 3 primeiros meses, com data de fim verdadeira). Ligação de 15 minutos com cada pessoa que testar |
| 5 e 6 | Conteúdo | Cadência de `docs/plano-de-marketing.md` rodando. Google Meu Negócio ativo. Primeiras perguntas reais viram posts |
| 7 e 8 | Teste pago | R$ 30 por dia por 14 dias (R$ 420), com as regras de parada do plano de marketing |
| 9 e 10 | Medir | Conversão de teste para pago dos cadastros do anúncio. Entrevistas com quem não converteu |
| 11 e 12 | Decidir | Revisão do Portão 1. Ajuste de preço ou público se preciso |

### 8.1 Métricas semanais

| Métrica | Como medir | Alvo inicial [estimativa] |
| --- | --- | --- |
| Visitas na home | Analytics do site | Crescer semana a semana |
| Cadastros (testes iniciados) | Contas criadas na semana | 10 ou mais por semana a partir da semana 5 |
| Ativação | Teste que criou a primeira cobrança em 48 horas | 40% ou mais |
| Teste para pago | Pagantes divididos pelos testes que terminaram na semana | 15% ou mais |
| Pagantes ativos | Assinaturas com fatura paga | Rumo a 10 no dia 90 |
| Receita recorrente mensal | Soma das mensalidades ativas mais margem do Integrado | Acompanhar |
| Churn | Cancelados divididos pelos pagantes do início do mês | 5% ou menos |
| Cobranças pagas pelo link | Contagem no Integrado | Acompanhar |
| Mensagens WhatsApp enviadas | Por empresa e por categoria | Nenhuma em marketing |
| Custo por cadastro (CPL) | Verba dividida por cadastros com origem no anúncio | R$ 15 ou menos |
| CAC | Verba dividida por pagantes vindos do anúncio | R$ 125 ou menos |
| Horas de suporte | Registro manual | Menos de 5 por semana |

## 9. Riscos e cuidados

- Sem clientes, todos os percentuais de conversão e churn deste plano são [estimativa]. Troque pelos reais depois de 90 dias.
- O bloqueio de subconta pelo Asaas afeta a nossa reputação. A pesquisa aponta essa como a maior dor do mercado.
- A tarifa Pix do Asaas encarece tíquetes baixos. O ambulante com venda de R$ 20 pode preferir o plano Gestão.
- A Conta Azul tem um produto chamado "Receba Fácil". Consulte o INPI antes de investir em anúncio.
- Nada de depoimento inventado, número de clientes inflado ou prova social falsa no site e nos anúncios.
