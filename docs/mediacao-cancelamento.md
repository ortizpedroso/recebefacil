# Mediação de cancelamento/reembolso — fila ponta a ponta

Fecha o ciclo que a base pura (`lib/refund-mediation.ts`, PR #67) só decidia:
pedido do comprador, prazo do lojista, execução do reembolso e débito.

## Fluxo

1. **Comprador pede** em `/aluno` (login por link mágico/senha), na compra paga:
   motivo (arrependimento, garantia, defeito, política da loja), valor opcional
   (parcial permitido), descrição e, no digital, se já consumiu.
2. **Relógio do lojista** (`lib/refund-queue.ts` + cron `/api/cron/asaas`):
   - Arrependimento legal (7 dias corridos do recebimento): **24 horas**.
   - Garantia/defeito/política: **72 horas úteis**.
3. **Lojista responde** no Financeiro → "Cancelamentos e mediação":
   - **Aprova** (total ou parcial): reembolso executado no processador e débito lançado.
   - **Discorda com defesa**: registrada. No arrependimento legal não trava o
     comprador (reembolsa e debita mesmo assim); nos demais motivos vira
     **mediação com prova**, sem reembolso automático.
   - **Não responde**: vencido o prazo, arrependimento legal reembolsa e debita;
     garantia/defeito/política vira mediação com prova.
4. **Conta do reembolso** (snapshot da venda no pedido):
   - Comprador recebe o valor integral do pedido aprovado/automático.
   - **Markup devolvido só no arrependimento legal**, proporcional no parcial.
   - **Custo do processador sempre do lojista** (o processador não devolve).
   - Débito do lojista = reembolso − markup devolvido, lançado no ledger como
     estorno com data de hoje (`sourceKey mediacao:<pedido>`).
   - Sem saldo (já sacou): saldo negativo visível, **saque bloqueado**
     (`assertCanWithdraw`) e compensação nas próximas vendas.

## Travas anti-duplo

- Um pedido aberto por cobrança; clique duplo devolve o mesmo pedido.
- Execução reserva o pedido (`processando_reembolso`) com trava na cobrança;
  falha do processador devolve à fila **sem lançamento**.
- Teto pelo restante: reembolsos da mediação + estornos de fora (chargeback)
  nunca passam do bruto da venda; markup devolvido também tem teto.
- **Chargeback em aberto** na cobrança pausa a execução (mediação com prova,
  motivo visível) para o comprador não receber duas vezes.
- Webhook de chargeback/refund **depois** do reembolso da mediação não debita
  de novo: `recordReversalEntries` só debita o restante do bruto, se houver.

## Registros

- Digital consumido: entra como prova; não trava arrependimento legal e, na
  garantia com defesa do lojista, sustenta a mediação com prova.
- Físico: `aguardando_devolucao` → `devolvido`/`nao_devolvido` registrado pelo
  lojista, sem desfazer reembolso já feito.
- Outbox: `mediacao.pedido`, `mediacao.defesa`, `mediacao.reembolsado`
  (consumidores de e-mail/WhatsApp são fatia própria).

## Limitações honestas

- Reembolso parcial no Asaas usa `value` no `POST /payments/{id}/refund`;
  **não validado em sandbox real** nesta fatia (testes usam executor falso).
  Validar com a chave sandbox antes de ligar para cliente real.
- Venda que não passou pelo processador (manual) não tem reembolso pela
  plataforma: a execução recusa com motivo e o lojista devolve por fora.
- O ledger não debita saque; a dívida visível após reembolso é o saldo do
  ledger (líquido − débito). O débito integral fica registrado no pedido
  (`merchantDebitCents`) e o saque fica bloqueado até compensar.
- Mediação com prova não tem decisão automática nem tela de operador da
  plataforma: o fechamento é o lojista aprovar (total/parcial) na fila.
- Parcelado: o pedido é por cobrança/parcela paga, não pela venda inteira.
