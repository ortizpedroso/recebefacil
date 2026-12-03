#!/bin/sh
# Backup diário do Postgres em deploy/backups, guardando os últimos 14 dias.
set -u
while true; do
  file="/backups/recebefacil-$(date +%Y-%m-%d).dump"
  if pg_dump -h recebefacil_db -U recebefacil -d recebefacil --format=custom --no-owner --file="$file"; then
    echo "backup $file"
  else
    echo "backup falhou" >&2
  fi
  find /backups -name 'recebefacil-*.dump' -mtime +14 -delete
  sleep 86400
done
