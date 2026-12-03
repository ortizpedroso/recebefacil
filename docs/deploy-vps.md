# Produção na VPS da Hostinger

O RecebeFácil roda em `https://recebefacil.inovesw.com.br`, na mesma VPS do eventosbr, que está em produção. O guia foi escrito para não mexer no eventosbr além de um bloco no Caddyfile dele.

| Container | O que faz |
| --- | --- |
| `recebefacil_app` | O RecebeFácil (Next.js, build `standalone`) |
| `db` | Postgres 17 do RecebeFácil, pelo nome `recebefacil_db`, com os dados num volume próprio |
| `cron` | Confere o Asaas de hora em hora e roda os lembretes uma vez por dia |
| `backup` | Faz um backup do banco por dia em `deploy/backups` e guarda os últimos 14 |

O HTTPS fica com a borda comum dos SaaS da InoveSw (`/opt/borda`), um Caddy dono das portas 80 e 443 com um arquivo por SaaS. Só o container do app entra na rede `borda`, com o nome `recebefacil_app`. O banco, o agendador e o backup ficam numa rede só do RecebeFácil. O banco atende pelo nome `recebefacil_db`, para não se confundir com o `db` de outro SaaS.

Enquanto a borda não existir, o passo 7 usa o Caddy do eventosbr. A migração para a borda está em andamento.

## 1. DNS

Na zona DNS de `inovesw.com.br`, na Hostinger, fica só um registro para o subdomínio:

| Tipo | Nome | Aponta para | TTL |
| --- | --- | --- | --- |
| A | recebefacil | 187.77.240.125 | 300 a 14400 |

Não pode existir um `ALIAS` ou `CNAME` com o nome `recebefacil` apontando para `cdn.hstgr.net`.

## 2. Entrar na VPS

No hPanel, em VPS, Visão geral, pegue a senha de root ou cadastre uma chave SSH. No seu computador:

```bash
ssh root@187.77.240.125
```

## 3. Docker e firewall

O Docker e o firewall já estão prontos, porque o eventosbr usa os dois. Não mexa neles.

## 4. Baixar o código

O repositório é privado. Crie uma chave só de leitura para a VPS:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/recebefacil -N "" -C "vps-recebefacil"
cat ~/.ssh/recebefacil.pub
```

No GitHub, abra o repositório, Settings, Deploy keys, Add deploy key. Cole a chave, deixe "Allow write access" desmarcado e salve. Depois:

```bash
cd /opt
GIT_SSH_COMMAND="ssh -i ~/.ssh/recebefacil" git clone git@github.com:ortizpedroso/recebefacil.git
cd recebefacil
git config core.sshCommand "ssh -i ~/.ssh/recebefacil"
```

## 5. Configurar

```bash
cd /opt/recebefacil/deploy
cp .env.example .env
openssl rand -hex 24   # copie para POSTGRES_PASSWORD
openssl rand -hex 32   # copie para RECEBEFACIL_SECRET
nano .env
```

Preencha também `PLATFORM_OWNER_EMAILS` com o seu e-mail e `PLATFORM_OWNER_CODE` com um código de pelo menos 12 caracteres.

Guarde o `RECEBEFACIL_SECRET` num gerenciador de senhas, fora da VPS. Se ele se perder, os links de pagamento já enviados e as credenciais do Asaas e do SMTP salvas no banco deixam de funcionar.

## 6. Subir o RecebeFácil

A VPS tem 2 vCPUs. O build ocupa os dois por alguns minutos e pode deixar o eventosbr mais lento nesse tempo, então faça fora do horário de pico.

```bash
cd /opt/recebefacil/deploy
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

O app está pronto quando o log mostrar `Ready`. Até o passo 7, ele ainda não aparece no endereço público.

## 7. Ligar o domínio no Caddy do eventosbr

O Caddyfile do eventosbr está no Git dele, e o `scripts/deploy-vps.sh` do eventosbr restaura o arquivo a cada deploy. Por isso o bloco abaixo precisa entrar no repositório do eventosbr, na seção de sites de outros apps, e não só na VPS:

```
recebefacil.inovesw.com.br {
        encode gzip zstd
        reverse_proxy recebefacil_app:3000
}
```

Um bloco com o domínio explícito vence o bloco genérico `https://` dos organizadores. Sem ele, a API do eventosbr nega o certificado.

Depois do commit no eventosbr, traga o arquivo para a VPS do jeito de sempre e confira se o container do Caddy já enxerga o bloco:

```bash
docker exec eventosbr-caddy-1 grep -A3 recebefacil /etc/caddy/Caddyfile
```

O Caddyfile entra no container como um arquivo montado. Quando o Git troca o arquivo, o container às vezes continua vendo a versão antiga. Se o `grep` não mostrar o bloco, não recarregue. Me avise, porque aí a troca pede recriar o container do Caddy, o que tira o eventosbr do ar por alguns segundos.

Se o bloco aparecer, valide e recarregue. O `reload` só é aplicado se a validação passar e não derruba conexões:

```bash
docker exec eventosbr-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker exec eventosbr-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Acompanhe o certificado:

```bash
docker logs --since 5m eventosbr-caddy-1 2>&1 | grep -i recebefacil
```

Quando aparecer `certificate obtained successfully`, abra `https://recebefacil.inovesw.com.br`. Confira também que `https://eventosbr.app.br` continua normal.

## 8. Primeiro acesso

1. Em `/criar-conta`, crie a sua conta com o e-mail do `PLATFORM_OWNER_EMAILS`, marque "Sou o dono da plataforma" e informe o código.
2. Em Mais, Plataforma, E-mail, preencha o SMTP da Hostinger (`smtp.hostinger.com`, porta 465) e envie o e-mail de teste.
3. Em Plataforma, configure o Asaas como descrito no README. O webhook fica em `https://recebefacil.inovesw.com.br/api/webhooks/asaas`.
4. Se a conta Asaas usa lista de IPs autorizados, adicione `187.77.240.125`.

## Atualizar

Depois de cada merge na `main`:

```bash
cd /opt/recebefacil && git pull && cd deploy && docker compose up -d --build
```

As migrações do banco rodam sozinhas quando o app sobe.

## Backups

Os arquivos ficam em `/opt/recebefacil/deploy/backups`, um por dia. Um backup que só existe na VPS some junto com ela, então copie de vez em quando para fora. Do seu computador:

```bash
scp root@187.77.240.125:/opt/recebefacil/deploy/backups/*.dump .
```

Para restaurar um backup num banco vazio:

```bash
docker compose exec -T db pg_restore -U recebefacil -d recebefacil --clean --if-exists --no-owner < backups/recebefacil-AAAA-MM-DD.dump
```

## Quando algo não funciona

| Sintoma | Onde olhar |
| --- | --- |
| O site não abre | `docker compose ps` e `docker logs eventosbr-caddy-1`. Confira se o DNS aponta para 187.77.240.125 |
| Erro no certificado | Falta o bloco do domínio no Caddyfile do eventosbr, ou o Caddy não recarregou |
| Erro 502 só no RecebeFácil | O container `recebefacil_app` está parado ou fora da rede `eventosbr_eventosbr_internal` |
| Erro 500 | `docker compose logs app` |
| Lembretes ou baixas do Asaas parados | `docker compose logs cron` |
