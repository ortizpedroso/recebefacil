# Validação Asaas — sandbox e produção (23/12/2026)

Sandbox valida o fluxo técnico; não valida a conta real para vender. São duas
validações diferentes e nenhuma finge ser a outra.

## A. Técnica em sandbox

Automatizado e testado no código (suíte com Asaas de mentira, mesmo contrato):

- ambiente sandbox separado de produção, chave nunca impressa nem no repositório
  (fica cifrada no banco, digitada na página Plataforma);
- cobrança Pix/boleto/cartão com split conforme a tabela vigente
  (Pix/boleto R$ 2,99; cartão a partir de 4,49% + R$ 1,49);
- webhook de pagamento confirmado com idempotência: repetir o evento não duplica
  venda, ledger, e-mail, entrega, pixel servidor nem crédito de pacote;
- ledger com data de liberação, retenção de conta nova, saldo e saque;
- reembolso/estorno como lançamento reverso e dívida do lojista;
- cobrança da plataforma ao lojista (créditos, Automação, mínimo) só liberando
  após pagamento confirmado.

Para rodar contra o sandbox real do Asaas, com a chave fora do chat:

```bash
ASAAS_SANDBOX_API_KEY=<chave sandbox> npx tsx scripts/validar-asaas-sandbox.ts
```

O script recusa chave de produção e cobre conta/carteira, saldo, cliente de
teste, saldo semeado, cobrança Pix, QR Code, confirmação pela rota própria do
sandbox, releitura e reembolso com espera de liberação. Rodado na VPS em
24/12/2026: conta aprovada, Pix confirmado como `RECEIVED`, líquido de
R$ 17,91 em cobrança de R$ 19,90 e reembolso simulado concluído.

Depende de acesso que só o dono tem (registrado, não fingido): a chave sandbox
configurada na página Plataforma do ambiente publicado e o webhook apontando
para o domínio de teste, para conferir subconta de lojista teste + KYC simulado
e o split ponta a ponta com a carteira da subconta.

## B. Comercial/regulatória para produção (preparar, não resolver em sandbox)

1. Habilitação BaaS/white-label na conta PJ com o gerente do Asaas.
2. Avaliação regulatória: até 10 subcontas, até R$ 2.000 por subconta, até 60
   dias; pedir homologação cedo.
3. Descritor da fatura: ASAAS + nome do estabelecimento, avisado sem esconder.
4. 3DS em produção: habilitar com o suporte, confirmar custo e rota direta.
5. Taxa de criação de subconta e demais custos do contrato.
6. NFS-e do lojista: configuração fiscal do município, inscrição municipal,
   regime e certificado A1/credenciais; custo por nota. A plataforma emite nota
   só sobre o que recebe do lojista (margem, pacotes, mínimo); a nota da venda
   ao comprador é do lojista, com ativação opcional pela plataforma.
7. Webhook de produção, domínio, HTTPS, SPF/DKIM/DMARC e venda teste real
   pequena só com autorização específica do dono para valor real.
