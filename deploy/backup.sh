#!/bin/sh
# Backup diário do Postgres em deploy/backups, guardando os últimos 14 dias.
# Grava em arquivo temporário, confere que o dump abre (pg_restore --list) e só
# então substitui o do dia: backup quebrado nunca apaga o último bom.
set -u
while true; do
  file="/backups/recebefacil-$(date +%Y-%m-%d).dump"
  tmp="$file.tmp"
  if pg_dump -h recebefacil_db -U recebefacil -d recebefacil --format=custom --no-owner --file="$tmp" \
     && [ -s "$tmp" ] && pg_restore --list "$tmp" >/dev/null 2>&1; then
    mv "$tmp" "$file"
    echo "backup $file conferido"
  else
    rm -f "$tmp"
    echo "backup falhou ou não conferiu; mantido o anterior" >&2
  fi
  find /backups -name 'recebefacil-*.dump' -mtime +14 -delete
  sleep 86400
done
