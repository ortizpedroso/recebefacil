# Plano de marketing do RecebeFácil

Data de dezembro de 2026. Este plano complementa `docs/plano-de-negocio.md`. A análise de concorrentes vem de `docs/pesquisa-mercado.md` e não foi refeita aqui. As etiquetas seguem o plano de negócio, com [oficial], [terceiros], [estimativa] e [proposta].

## 1. Posicionamento

Frase de posicionamento [proposta].

> RecebeFácil é o jeito simples de cobrar seus clientes por link, Pix, boleto ou cartão. O lembrete vai sozinho no WhatsApp e você vê a taxa antes de cobrar.

Por que este ângulo, com base na pesquisa.

| Concorrente (pesquisa) | O que oferece | Onde ficamos |
| --- | --- | --- |
| Asaas direto | Régua paga por envio (WhatsApp R$ 0,55) [oficial]. Painel descrito como poluído no Capterra [terceiros] | Régua inclusa no plano até a cota. Telas em português simples |
| InfinitePay | Lembretes sem custo segundo o próprio marketing [terceiros]. Suporte por robô é queixa frequente no Reclame Aqui | Atendimento humano e taxa mostrada antes da cobrança |
| Cobre Fácil | Plano PRO a R$ 49,90 por mês [oficial, página possivelmente antiga] | Mesmo preço no Gestão, com régua no WhatsApp |
| Conta Azul | Cobrança dentro de um ERP, com assinatura do ERP [oficial] | Para quem não quer ERP, só cobrar e receber |
| Vindi e Iugu | Mensalidade de R$ 149 a R$ 1.119 [terceiros] | Preço de autônomo, sem implantação |

Três mensagens centrais.

1. Zero surpresa de taxa. Você vê quanto recebe e quando, antes de mandar o link.
2. O lembrete vai sozinho. A régua de cobrança no WhatsApp cuida do "e aquele pagamento?".
3. Feito para quem não é do financeiro. Cobrar leva três perguntas.

Não citar concorrentes pelo nome em anúncios. Comparações ficam no site, com fonte e data, e só com números verificáveis.

## 2. Público-alvo (ICP)

| Perfil | Dor principal | Plano indicado | Gancho |
| --- | --- | --- | --- |
| Personal trainer | Mensalidade atrasada e cobrança constrangedora | Integrado | "Pare de cobrar aluno no privado" |
| Prestador de serviço (eletricista, diarista, técnico) | Cliente some depois do serviço | Integrado | "Termina o serviço, manda o link, recebe" |
| Advogado autônomo | Honorários parcelados e boletos soltos | Integrado | "Honorários parcelados sem planilha" |
| Confeiteira e cozinheira por encomenda | Sinal e restante do pedido | Integrado | "Sinal pago antes de ligar o forno" |
| Professor particular e escolinha | Mensalidades de várias famílias | Integrado | "Todo mês, sem lembrar ninguém" |
| Salão, manicure, esteticista | Pacotes e fiado | Gestão ou Integrado | "Pacote vendido, pacote pago" |
| Psicólogo e terapeuta | Sessões avulsas e recibo | Integrado | "Recibo sai junto com o pagamento" |
| Vendedor ambulante e feirante | Venda pequena e fiado anotado no caderno | Gestão | "Seu caderno de fiado no celular" |

O ambulante tem tíquete baixo. A tarifa Pix do Asaas de R$ 1,99 [terceiros] pesa numa venda de R$ 20. Para ele, o Gestão faz mais sentido. Os primeiros 90 dias focam em personal, prestador de serviço e confeiteira. São perfis com mensalidade ou encomenda, que usam bastante o link.

## 3. Pilares de conteúdo

| Pilar | Objetivo | Exemplos |
| --- | --- | --- |
| Cobrar sem constrangimento | Atrair quem tem a dor | Modelo de mensagem para cobrar, como lidar com cliente que some |
| Dinheiro claro | Educar e gerar confiança | Quanto cai de um Pix, quando cai o cartão, o que é antecipação |
| RecebeFácil em 30 segundos | Mostrar o produto | Tela por tela, criar cobrança, ver quem pagou |
| Bastidores do fundador | Gerar proximidade sem inventar | Número real de usuários, o que mudou na semana, erros e correções |

## 4. Canais e cadência

| Canal | Por que | Formato |
| --- | --- | --- |
| Instagram | É onde personal, confeiteira e salão já vendem | Carrossel, reels e stories |
| Status do WhatsApp | Alcança a rede do dono sem custo | Reaproveita stories e o vídeo da semana |
| Google Meu Negócio | Aparece em buscas locais por "sistema de cobrança" | Um post por semana e respostas a perguntas |
| YouTube Shorts | Vídeo curto com vida útil maior que o reel | Mesmo vídeo do reel, sem marca d'água |

Cadência semanal [proposta].

| Peça | Quantidade | Pilar mais usado |
| --- | --- | --- |
| Post no feed (2 carrosséis e 1 imagem) | 3 | Cobrar sem constrangimento e Dinheiro claro |
| Stories | 2 dias com sequência de 3 a 5 telas | Bastidores e enquetes |
| Reel (também vai para o Shorts) | 1 | RecebeFácil em 30 segundos |
| Post no Google Meu Negócio | 1 | Dinheiro claro |

## 5. Pipeline automatizado de criativos com Claude

### 5.1 O que o dono entrega toda semana (cerca de 15 minutos)

- Números da semana anterior (cadastros, pagantes, churn, CPL) da tabela do plano de negócio.
- Novidades do produto, se houver, com um print de tela.
- Perguntas e objeções reais que ouviu de clientes ou de quem testou.
- Datas reais da semana (fim de campanha, feriado, dia de pagamento).
- Aprovação ou correção do calendário da semana anterior.

### 5.2 O que Claude produz na sessão

| Entrega | Como | Formato |
| --- | --- | --- |
| Textos dos posts | A partir dos pilares e das perguntas reais | Markdown |
| Carrosséis | Cada lâmina é um HTML com as cores e fontes da marca, renderizado em PNG 1080 x 1350 com Playwright | PNG por lâmina |
| Roteiro de reel | Gancho de 3 segundos, cenas, texto na tela, fala e chamada final | Markdown com tempos |
| Legendas | Texto, chamada para ação e 5 a 10 hashtags de nicho | Markdown |
| Calendário | Data, hora, canal, formato, pilar, arquivo, legenda e status | CSV |

Os arquivos ficam numa pasta por semana fora do código do app, por exemplo `marketing/2026-s50/`. O Playwright não está no `package.json` do projeto. Ele é instalado só na sessão para renderizar as lâminas.

Colunas do CSV [proposta].

```
data,hora,canal,formato,pilar,tema,arquivo,legenda_arquivo,status
2027-01-05,12:00,instagram,carrossel,dinheiro-claro,"Quanto cai de um Pix",s01/carrossel-1/,s01/legendas.md#1,aguardando-aprovacao
```

### 5.3 Como publicar

| Fase | Como funciona | O que precisa |
| --- | --- | --- |
| Agora | O dono sobe as peças e agenda no Meta Business Suite. Leva cerca de 20 minutos por semana | Conta do Instagram profissional ligada a uma Página do Facebook |
| Depois | Publicação pela API do Instagram (Meta Graph API) | Conta Business ou Criador, Página do Facebook vinculada, app na Meta for Developers com permissão de publicação de conteúdo e um token de acesso. A imagem precisa estar num endereço público |

Regras para publicar a partir da sessão na nuvem.

- A sessão só publica com credencial do dono. O token é salvo como segredo do ambiente, nunca colado no chat.
- Cada publicação precisa de aprovação explícita do dono na conversa, peça por peça.
- Há limite diário de publicações pela API e regras de revisão do app. Confirmar na documentação da Meta antes de ligar.
- Enquanto a API não estiver pronta, o Business Suite é o caminho.

## 6. Teste de anúncio pago

### 6.1 Desenho

| Item | Valor | Etiqueta |
| --- | --- | --- |
| Verba | R$ 30 por dia por 14 dias, R$ 420 no total | [proposta] |
| Objetivo da campanha | Cadastros no teste grátis | [proposta] |
| Conjuntos | 3 públicos (personal e beleza, prestador de serviço, confeiteira e encomendas) | [proposta] |
| Criativos | 2 por conjunto, um carrossel e um reel | [proposta] |
| Destino | Página de criação de conta, com UTM por conjunto | [proposta] |

Antes de começar, o cadastro precisa gravar a origem (UTM). Sem isso não dá para calcular CPL nem CAC.

### 6.2 O que medir

| Métrica | Fórmula | Quando olhar |
| --- | --- | --- |
| CTR | Cliques divididos por impressões | Diário |
| CPL | Verba dividida por cadastros | Diário, decisão a cada R$ 100 gastos por conjunto |
| Ativação | Cadastros que criaram cobrança em 48 horas | Semanal |
| Teste para pago | Pagantes divididos por cadastros | No dia 28, depois que os testes de 14 dias terminam |
| CAC | Verba dividida por pagantes | No dia 28 |

### 6.3 Regras de parar ou seguir [estimativa]

| Situação | Ação |
| --- | --- |
| CTR abaixo de 0,8% depois de 1.500 impressões | Trocar o criativo |
| Conjunto gastou R$ 100 sem nenhum cadastro | Pausar o conjunto |
| CPL acima de R$ 30 depois de R$ 150 gastos | Pausar o conjunto |
| CPL de R$ 15 ou menos e ativação de 40% ou mais | Manter e passar verba dos conjuntos pausados para este |
| No dia 28, CAC de R$ 125 ou menos | Repetir o teste com o dobro da verba |
| No dia 28, CAC acima de R$ 250 | Parar anúncios. Rever oferta, página e público antes de gastar de novo |

O limite de R$ 125 vem do plano de negócio. É cerca de 3 meses de margem de contribuição no cenário base.

## 7. Gatilhos mentais permitidos

| Use (verdadeiro e verificável) | Não use |
| --- | --- |
| Prazo real da campanha de desconto, com a data que está cadastrada no sistema | "Últimas vagas" sem limite de vagas configurado |
| Economia real calculada pelas taxas da tabela, com a data da tabela | Contador falso de pessoas vendo a página |
| Teste grátis de 14 dias sem cartão | Depoimento inventado ou foto de banco de imagem como cliente |
| Número real de usuários, mesmo que pequeno | "Milhares de clientes" ou logotipos de quem não é cliente |
| Depoimento real, com autorização por escrito | Promessa de receber mais ou de zerar a inadimplência |
| Vagas limitadas só quando a campanha tem limite de vagas no sistema | Preço "de" inventado para parecer desconto |

## 8. Primeiras 4 semanas de conteúdo

| Semana | Dia | Formato | Pilar | Tema | Gancho |
| --- | --- | --- | --- | --- | --- |
| 1 | Seg | Carrossel | Cobrar sem constrangimento | 3 mensagens para cobrar sem climão | "Cobrar não é falta de educação. Sumir sem pagar é." |
| 1 | Qua | Imagem | Bastidores | Por que criamos o RecebeFácil | "Estamos começando do zero. Vamos mostrar tudo." |
| 1 | Sex | Reel | RecebeFácil em 30 segundos | Criar uma cobrança e mandar no WhatsApp | "Do serviço feito ao link enviado em 30 segundos" |
| 1 | Sáb | Carrossel | Dinheiro claro | Quanto cai de um Pix, boleto e cartão | "Você sabe quanto chega de um Pix de R$ 100?" |
| 2 | Seg | Carrossel | Cobrar sem constrangimento | Personal trainer, a mensalidade que atrasa | "Aluno atrasou? A culpa não é sua." |
| 2 | Qua | Imagem | Dinheiro claro | Quando cai o cartão (32 dias) e o que é antecipar | "Vendeu no cartão hoje, o dinheiro chega quando?" |
| 2 | Sex | Reel | RecebeFácil em 30 segundos | A régua de lembretes funcionando | "O lembrete vai sozinho. Você só vê o pago." |
| 2 | Sáb | Carrossel | Cobrar sem constrangimento | Confeiteira, sinal antes da encomenda | "Bolo pronto e cliente sumido? Peça o sinal." |
| 3 | Seg | Carrossel | Dinheiro claro | Caderno de fiado contra controle no celular | "Quanto você tem para receber agora?" |
| 3 | Qua | Imagem | Bastidores | Números reais do primeiro mês | "Mês 1 em números, sem enfeite" |
| 3 | Sex | Reel | RecebeFácil em 30 segundos | Ver quem pagou e quem atrasou | "Abra o app e saiba quem te deve" |
| 3 | Sáb | Carrossel | Cobrar sem constrangimento | Prestador de serviço, cobrar na hora | "Serviço feito, cobrança feita" |
| 4 | Seg | Carrossel | Dinheiro claro | Gestão ou Integrado, qual plano escolher | "Você recebe por fora ou quer baixa automática?" |
| 4 | Qua | Imagem | Bastidores | O que mudou no app por pedido de usuário | "Vocês pediram, entrou" (só se for verdade) |
| 4 | Sex | Reel | RecebeFácil em 30 segundos | Recibo enviado depois do pagamento | "Pagou, o recibo já foi" |
| 4 | Sáb | Carrossel | Cobrar sem constrangimento | Advogado, honorários parcelados | "Honorários em 5 vezes sem planilha" |

Os stories da semana repetem o tema do carrossel com uma enquete. O post do Google Meu Negócio usa o tema de Dinheiro claro da semana.

## 9. Como medir o marketing

| Indicador | Meta das 4 primeiras semanas [estimativa] |
| --- | --- |
| Peças publicadas no prazo | 90% do calendário |
| Cadastros vindos do orgânico | Contar por UTM do link da bio |
| Salvamentos por carrossel | Acompanhar, sem meta até ter base |
| Mensagens recebidas no direct ou no WhatsApp | Responder em até 1 dia útil |

Toda segunda-feira o dono traz os números e Claude ajusta os temas da semana pelo que funcionou.
