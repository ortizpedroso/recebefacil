# Produção na VPS da Hostinger

O RecebeFácil roda na VPS em `https://recebefacil.inovesw.com.br`, com cinco containers definidos em `deploy/docker-compose.yml`:

| Container | O que faz |
| --- | --- |
| `app` | O RecebeFácil (Next.js, build `standalone`) |
| `db` | Postgres 17, com os dados num volume do Docker |
| `caddy` | Recebe as portas 80 e 443, emite e renova o certificado HTTPS sozinho |
| `cron` | Confere o Asaas de hora em hora e roda os lembretes uma vez por dia |
| `backup` | Faz um backup do banco por dia em `deploy/backups` e guarda os últimos 14 |

## 1. DNS

Na zona DNS de `inovesw.com.br`, na Hostinger, fica só um registro para o subdomínio:

| Tipo | Nome | Aponta para | TTL |
| --- | --- | --- | --- |
| A | recebefacil | 187.77.240.125 | 300 a 14400 |

Não pode existir um `ALIAS` ou `CNAME` com o nome `recebefacil` apontando para `cdn.hstgr.net`. Esse endereço é da hospedagem de sites, não da VPS, e impede o certificado HTTPS.

## 2. Entrar na VPS

No hPanel, em VPS, Visão geral, pegue a senha de root ou cadastre uma chave SSH. No seu computador:

```bash
ssh root@187.77.240.125
```

## 3. Docker e firewall

Se a VPS não foi criada com o modelo "Ubuntu com Docker", instale o Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

Libere só SSH, HTTP e HTTPS. Se o firewall da VPS estiver ligado no hPanel, crie as mesmas três regras lá também.

```bash
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```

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

## 6. Subir

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f app caddy
```

O primeiro build leva alguns minutos. Quando o Caddy mostrar `certificate obtained successfully`, abra `https://recebefacil.inovesw.com.br`.

## 7. Primeiro acesso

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
| O site não abre | `docker compose ps` e `docker compose logs caddy`. Confira se o DNS já aponta para 187.77.240.125 |
| Erro no certificado | O registro A precisa existir e as portas 80 e 443 precisam estar abertas |
| Erro 500 | `docker compose logs app` |
| Lembretes ou baixas do Asaas parados | `docker compose logs cron` |
