export const SCHEMA_SQL = `
create table if not exists organizations (
  id text primary key,
  viewer_key text not null unique,
  trade_name text not null,
  legal_name text not null,
  document text not null,
  email text not null,
  phone text not null,
  address text not null,
  timezone text not null,
  asaas_environment text not null,
  asaas_connected boolean not null,
  asaas_synced_at text,
  late_fine_bp integer not null default 200 check (late_fine_bp between 0 and 200),
  late_interest_monthly_bp integer not null default 100 check (late_interest_monthly_bp between 0 and 1000),
  created_at text not null
);
create table if not exists members (
  id text primary key,
  organization_id text not null references organizations(id),
  name text not null,
  email text not null,
  role text not null,
  permissions text not null default '[]',
  active boolean not null
);
alter table members add column if not exists permissions text not null default '[]';
create index if not exists members_org on members (organization_id);
create table if not exists clients (
  id text primary key,
  organization_id text not null references organizations(id),
  kind text not null,
  name text not null,
  document text not null,
  email text not null,
  phone text not null,
  whatsapp text not null,
  zip text not null,
  state text not null,
  city text not null,
  district text not null,
  street text not null,
  number text not null,
  complement text not null,
  notes text not null,
  active boolean not null,
  created_at text not null
);
create index if not exists clients_org_name on clients (organization_id, name);
create table if not exists catalog_items (
  id text primary key,
  organization_id text not null references organizations(id),
  kind text not null,
  name text not null,
  description text not null,
  category text not null,
  sku text not null,
  price_cents integer not null,
  billing text not null,
  stock_quantity integer,
  active boolean not null
);
create index if not exists catalog_org on catalog_items (organization_id);
create table if not exists sales (
  id text primary key,
  organization_id text not null references organizations(id),
  code text not null,
  client_id text not null references clients(id),
  sold_on text not null,
  discount_cents integer not null,
  total_cents integer not null,
  notes text not null,
  mode text not null,
  status text not null,
  installment_count integer,
  periodicity text,
  interest_monthly_bp integer not null default 0,
  adjust_yearly_bp integer not null default 0,
  entry_cents integer not null default 0,
  created_at text not null,
  check (discount_cents >= 0),
  check (total_cents > 0)
);
create index if not exists sales_org_date on sales (organization_id, sold_on);
create table if not exists sale_items (
  id text primary key,
  organization_id text not null references organizations(id),
  sale_id text not null references sales(id),
  catalog_item_id text,
  description text not null,
  kind text not null,
  quantity integer not null,
  unit_cents integer not null,
  total_cents integer not null,
  check (quantity > 0),
  check (unit_cents > 0)
);
create index if not exists sale_items_sale on sale_items (organization_id, sale_id);
create table if not exists quotes (
  id text primary key,
  organization_id text not null references organizations(id),
  code text not null,
  client_id text references clients(id),
  contact_label text not null default '',
  contact_phone text not null default '',
  status text not null check (status in ('rascunho', 'enviado', 'aprovado', 'recusado', 'cancelado')),
  quoted_on text not null,
  valid_until text not null,
  service_start text not null default '',
  service_end text not null default '',
  payment_kind text not null check (payment_kind in ('antecipado', 'metade', 'entrega')),
  not_included text not null default '',
  notes text not null default '',
  total_cents integer not null check (total_cents > 0),
  sent_at text,
  viewed_at text,
  decided_at text,
  accepted_name text not null default '',
  accepted_ip text not null default '',
  accepted_agent text not null default '',
  accepted_hash text not null default '',
  sale_id text references sales(id),
  revision integer not null default 1,
  adjustment_note text not null default '',
  adjustment_at text,
  followup_from text,
  followup_paused_at text,
  decline_reason text not null default '',
  decline_note text not null default '',
  created_at text not null,
  updated_at text not null
);
create unique index if not exists quotes_org_code on quotes (organization_id, code);
create index if not exists quotes_org_created on quotes (organization_id, created_at);
create table if not exists quote_items (
  id text primary key,
  organization_id text not null references organizations(id),
  quote_id text not null references quotes(id),
  position integer not null,
  catalog_item_id text,
  description text not null,
  includes text not null default '',
  kind text not null check (kind in ('mao_de_obra', 'material', 'outro')),
  quantity integer not null check (quantity > 0),
  unit_cents integer not null check (unit_cents > 0),
  removable boolean not null default false,
  chosen boolean not null default true
);
create index if not exists quote_items_quote on quote_items (organization_id, quote_id);
create table if not exists quote_followups (
  id text primary key,
  organization_id text not null references organizations(id),
  quote_id text not null references quotes(id) on delete cascade,
  revision integer not null,
  stage text not null,
  channel text not null,
  sent_at text not null
);
create unique index if not exists quote_followups_once on quote_followups (quote_id, revision, stage, channel);
create index if not exists quote_followups_org on quote_followups (organization_id, sent_at);
create table if not exists contracts (
  id text primary key,
  organization_id text not null references organizations(id),
  number text not null,
  client_id text not null references clients(id),
  sale_id text references sales(id),
  description text not null,
  total_cents integer not null,
  starts_on text not null,
  ends_on text,
  status text not null,
  terms text not null
);
create index if not exists contracts_org on contracts (organization_id);
create table if not exists recurrences (
  id text primary key,
  organization_id text not null references organizations(id),
  client_id text not null references clients(id),
  catalog_item_id text,
  description text not null,
  amount_cents integer not null,
  periodicity text not null,
  starts_on text not null,
  next_on text not null,
  ends_on text,
  status text not null
);
create index if not exists recurrences_org on recurrences (organization_id);
create table if not exists charges (
  id text primary key,
  organization_id text not null references organizations(id),
  code text not null,
  client_id text not null references clients(id),
  sale_id text,
  contract_id text,
  recurrence_id text,
  number integer,
  count integer,
  label text,
  amount_cents integer not null,
  paid_cents integer not null,
  due_on text not null,
  method text not null,
  status text not null,
  paid_on text,
  check (amount_cents > 0),
  check (paid_cents >= 0),
  check (paid_cents <= amount_cents)
);
create index if not exists charges_org_due on charges (organization_id, due_on);
create table if not exists payments (
  id text primary key,
  organization_id text not null references organizations(id),
  charge_id text not null references charges(id),
  amount_cents integer not null,
  fee_cents integer not null default 0 check (fee_cents >= 0),
  paid_on text not null,
  method text not null,
  note text not null,
  idempotency_key text,
  reversed_at text,
  check (amount_cents > 0)
);
create unique index if not exists payments_idempotency on payments (organization_id, idempotency_key);
create index if not exists payments_org on payments (organization_id, charge_id);
create table if not exists contacts (
  id text primary key,
  organization_id text not null references organizations(id),
  client_id text not null references clients(id),
  charge_id text,
  channel text not null,
  summary text not null,
  promise_on text,
  created_at text not null
);
create index if not exists contacts_org on contacts (organization_id);
create table if not exists due_changes (
  id text primary key,
  organization_id text not null references organizations(id),
  installment_id text,
  charge_id text references charges(id),
  previous_due text not null,
  next_due text not null,
  created_at text not null
);
create table if not exists integration_events (
  id text primary key,
  organization_id text not null references organizations(id),
  happened_at text not null,
  kind text not null,
  status text not null,
  description text not null
);
alter table catalog_items add column if not exists stock_quantity integer;
alter table catalog_items add column if not exists max_installments integer not null default 1;
create table if not exists subscriptions (
  id text primary key,
  organization_id text not null references organizations(id),
  plan_code text not null,
  status text not null,
  trial_ends_on text not null,
  period_ends_on text not null
);
create table if not exists platform_invoices (
  id text primary key,
  organization_id text not null references organizations(id),
  subscription_id text not null references subscriptions(id),
  amount_cents integer not null,
  status text not null,
  due_on text not null,
  paid_on text
);
create table if not exists fiscal_documents (
  id text primary key,
  organization_id text not null references organizations(id),
  sale_id text not null references sales(id),
  number integer,
  series text,
  status text not null,
  total_cents integer not null,
  access_key text,
  issued_at text,
  client_document text
);
create table if not exists stock_moves (
  id text primary key,
  organization_id text not null references organizations(id),
  catalog_item_id text not null references catalog_items(id),
  sale_id text references sales(id),
  quantity integer not null,
  reason text not null,
  created_at text not null
);
create table if not exists campaigns (
  id text primary key,
  organization_id text not null references organizations(id),
  body text not null,
  status text not null,
  created_at text not null
);
create table if not exists campaign_recipients (
  id text primary key,
  organization_id text not null references organizations(id),
  campaign_id text not null references campaigns(id),
  client_id text not null references clients(id),
  phone text not null,
  body text not null,
  status text not null
);
create table if not exists support_tickets (
  id text primary key,
  organization_id text not null references organizations(id),
  contact text not null,
  message text not null,
  created_at text not null
);
create table if not exists error_events (
  id text primary key,
  organization_id text not null references organizations(id),
  scope text not null,
  message text not null,
  created_at text not null
);
alter table contracts alter column sale_id drop not null;
alter table organizations add column if not exists late_fine_bp integer not null default 200 check (late_fine_bp between 0 and 200);
alter table organizations add column if not exists late_interest_monthly_bp integer not null default 100 check (late_interest_monthly_bp between 0 and 1000);
alter table sales add column if not exists installment_count integer;
alter table sales add column if not exists periodicity text;
alter table sales add column if not exists interest_monthly_bp integer not null default 0;
alter table sales add column if not exists adjust_yearly_bp integer not null default 0;
alter table sales add column if not exists entry_cents integer not null default 0;
alter table charges add column if not exists number integer;
alter table charges add column if not exists count integer;
alter table charges add column if not exists label text;
alter table payments add column if not exists fee_cents integer not null default 0 check (fee_cents >= 0);
alter table due_changes add column if not exists charge_id text references charges(id);
alter table due_changes alter column installment_id drop not null;
alter table organizations add column if not exists pix_key text not null default '';
alter table organizations add column if not exists payment_instructions text not null default '';
alter table catalog_items alter column billing set default 'pontual';
create table if not exists catalog_images (
  id text primary key,
  organization_id text not null references organizations(id),
  catalog_item_id text not null references catalog_items(id),
  mime text not null,
  bytes text not null,
  created_at text not null
);
create unique index if not exists catalog_images_item on catalog_images (catalog_item_id);
alter table organizations add column if not exists receiving_mode text not null default 'gestao' check (receiving_mode in ('gestao', 'integrado'));
alter table organizations add column if not exists asaas_wallet_id text not null default '';
alter table organizations add column if not exists asaas_account_name text not null default '';
alter table organizations alter column asaas_environment set default 'demonstracao';
alter table organizations alter column asaas_connected set default false;
alter table clients add column if not exists asaas_customer_id text;
alter table charges add column if not exists asaas_payment_id text;
alter table charges add column if not exists asaas_billing_type text;
alter table charges add column if not exists asaas_invoice_url text;
alter table charges add column if not exists asaas_bank_slip_url text;
alter table charges add column if not exists asaas_identification_field text;
alter table charges add column if not exists asaas_pix_payload text;
alter table charges add column if not exists asaas_pix_image text;
alter table charges add column if not exists asaas_pix_expires_at text;
alter table charges add column if not exists asaas_value_cents integer;
alter table charges add column if not exists asaas_synced_at text;
create unique index if not exists charges_org_asaas_payment on charges (organization_id, asaas_payment_id) where asaas_payment_id is not null;
create table if not exists platform_settings (
  id text primary key check (id = 'default'),
  asaas_environment text not null default 'sandbox' check (asaas_environment in ('sandbox', 'producao')),
  asaas_api_key_enc text not null default '',
  asaas_api_key_hint text not null default '',
  asaas_wallet_id text not null default '',
  asaas_account_name text not null default '',
  asaas_webhook_token_enc text not null default '',
  asaas_webhook_token_hint text not null default '',
  platform_fee_bp integer not null default 150 check (platform_fee_bp between 0 and 2000),
  plan_gestao_cents integer not null default 4990 check (plan_gestao_cents >= 0),
  plan_integrado_cents integer not null default 3990 check (plan_integrado_cents >= 0),
  updated_at text not null default '',
  updated_by text not null default ''
);
insert into platform_settings (id) values ('default') on conflict (id) do nothing;
alter table platform_settings add column if not exists margin_bp integer not null default 150 check (margin_bp between 0 and 1000);
alter table platform_settings add column if not exists margin_fixed_cents integer not null default 100 check (margin_fixed_cents between 0 and 1000);
create table if not exists asaas_webhook_events (
  id text primary key,
  event text not null,
  payment_id text,
  received_at text not null,
  processed_at text
);
alter table organizations add column if not exists asaas_customer_id text;
alter table subscriptions add column if not exists asaas_subscription_id text;
alter table platform_invoices add column if not exists asaas_payment_id text;
alter table platform_invoices add column if not exists invoice_url text;
create unique index if not exists subscriptions_asaas_subscription on subscriptions (asaas_subscription_id) where asaas_subscription_id is not null;
create unique index if not exists platform_invoices_asaas_payment on platform_invoices (asaas_payment_id) where asaas_payment_id is not null;
alter table organizations add column if not exists asaas_account_id text not null default '';
alter table organizations add column if not exists asaas_account_key_enc text not null default '';
alter table organizations add column if not exists asaas_account_status text not null default '';
create table if not exists withdrawals (
  id text primary key,
  organization_id text not null,
  amount_cents integer not null check (amount_cents > 0),
  fee_cents integer not null default 0,
  pix_key text not null,
  pix_key_type text not null,
  status text not null default 'pendente' check (status in ('pendente', 'processando', 'pago', 'falhou', 'cancelado')),
  asaas_transfer_id text,
  fail_reason text not null default '',
  created_at text not null,
  updated_at text not null
);
create index if not exists withdrawals_org on withdrawals (organization_id, created_at);
alter table sales add column if not exists source text not null default 'manual' check (source in ('manual', 'link'));
alter table clients add column if not exists opt_out_reminders boolean not null default false;
create table if not exists leads (
  id text primary key,
  organization_id text not null references organizations(id),
  catalog_item_id text not null references catalog_items(id),
  name text not null,
  whatsapp text not null,
  message text not null,
  created_at text not null
);
create index if not exists leads_org on leads (organization_id, created_at);
create unique index if not exists withdrawals_asaas_transfer on withdrawals (asaas_transfer_id) where asaas_transfer_id is not null;
alter table platform_settings add column if not exists whatsapp_access_token_enc text not null default '';
alter table platform_settings add column if not exists whatsapp_phone_number_id text not null default '';
alter table platform_settings add column if not exists whatsapp_app_secret_enc text not null default '';
alter table platform_settings add column if not exists whatsapp_verify_token_enc text not null default '';
alter table platform_settings add column if not exists smtp_host text not null default '';
alter table platform_settings add column if not exists smtp_port integer not null default 465;
alter table platform_settings add column if not exists smtp_user text not null default '';
alter table platform_settings add column if not exists smtp_password_enc text not null default '';
alter table platform_settings add column if not exists smtp_from_name text not null default '';
create table if not exists users (
  id text primary key,
  email text not null,
  name text not null,
  password_hash text not null,
  created_at text not null
);
create unique index if not exists users_email on users (lower(email));
create table if not exists user_sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null,
  expires_at text not null,
  created_at text not null
);
create unique index if not exists user_sessions_token on user_sessions (token_hash);
create index if not exists user_sessions_user on user_sessions (user_id);
alter table users add column if not exists email_verified_at text;
create table if not exists email_verifications (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null,
  expires_at text not null,
  used_at text,
  created_at text not null
);
create unique index if not exists email_verifications_token on email_verifications (token_hash);
create table if not exists attempts (
  id text primary key,
  key text not null,
  at text not null
);
create index if not exists attempts_key_at on attempts (key, at);
create table if not exists password_resets (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null,
  expires_at text not null,
  used_at text,
  created_at text not null
);
create unique index if not exists password_resets_token on password_resets (token_hash);
create table if not exists reminder_log (
  id text primary key,
  organization_id text not null references organizations(id),
  charge_id text not null,
  stage text not null,
  status text not null default 'pendente' check (status in ('pendente', 'enviado', 'entregue', 'lido', 'falhou')),
  attempts integer not null default 0 check (attempts >= 0),
  message_id text,
  error text not null default '',
  created_at text not null,
  updated_at text not null
);
create unique index if not exists reminder_log_charge_stage on reminder_log (charge_id, stage);
create index if not exists reminder_log_org on reminder_log (organization_id, created_at);
create index if not exists reminder_log_message on reminder_log (message_id);
create table if not exists receipts (
  id text primary key,
  organization_id text not null references organizations(id),
  client_name text not null,
  client_document text not null default '',
  amount_cents integer not null check (amount_cents > 0),
  description text not null,
  paid_on text not null,
  created_at text not null
);
create index if not exists receipts_org on receipts (organization_id, created_at);
alter table receipts add column if not exists text text not null default '';
alter table organizations add column if not exists receipt_text text not null default '';
create table if not exists organization_logos (
  organization_id text primary key references organizations(id),
  mime text not null,
  bytes text not null,
  created_at text not null
);create table if not exists platform_entries (
  id text primary key,
  asaas_payment_id text not null,
  kind text not null check (kind in ('mensalidade', 'margem')),
  reversal boolean not null,
  organization_id text not null references organizations(id),
  occurred_on text not null,
  gross_cents integer not null,
  asaas_fee_cents integer not null,
  merchant_cents integer not null,
  platform_cents integer not null,
  created_at text not null
);
create unique index if not exists platform_entries_payment on platform_entries (asaas_payment_id, reversal);
create index if not exists platform_entries_occurred on platform_entries (occurred_on);
create table if not exists financial_entries (
  id text primary key,
  organization_id text not null references organizations(id),
  charge_id text not null,
  payment_id text not null,
  kind text not null check (kind in ('recebimento', 'estorno')),
  method text not null,
  gross_cents integer not null,
  processor_fee_cents integer not null,
  platform_fee_cents integer not null,
  net_cents integer not null,
  occurred_on text not null,
  available_on text not null,
  price_table_version text not null,
  reason text not null,
  rule text not null,
  reverses_entry_id text,
  source_key text not null,
  created_at text not null
);
create unique index if not exists financial_entries_org_source on financial_entries (organization_id, source_key);
create index if not exists financial_entries_org_available on financial_entries (organization_id, available_on);
create index if not exists financial_entries_org_charge on financial_entries (organization_id, charge_id);
create table if not exists whatsapp_accounts (
  organization_id text primary key references organizations(id),
  waba_id text not null,
  phone_number_id text not null,
  display_phone text not null default '',
  access_token_enc text not null,
  template_status text not null default 'pendente' check (template_status in ('pendente', 'aprovado', 'recusado')),
  connected_at text not null,
  updated_at text not null
);
create table if not exists email_reminders (
  id text primary key,
  organization_id text not null references organizations(id),
  charge_id text not null,
  stage text not null,
  sent_at text not null
);
create unique index if not exists email_reminders_charge_stage on email_reminders (charge_id, stage);
create index if not exists email_reminders_org on email_reminders (organization_id, sent_at);
create table if not exists courtesies (
  organization_id text primary key references organizations(id),
  ends_on text,
  granted_by text not null,
  created_at text not null
);
create table if not exists promotions (
  id text primary key,
  name text not null,
  percent_off integer not null check (percent_off between 1 and 100),
  months integer not null check (months between 1 and 36),
  starts_on text not null,
  ends_on text not null,
  max_signups integer check (max_signups is null or max_signups > 0),
  created_at text not null
);
create index if not exists promotions_ends on promotions (ends_on);
`;

// Blocos com ponto e vírgula interno rodam inteiros, na ordem, depois do SCHEMA_SQL.
// Todos convergem para o mesmo estado se rodarem de novo.
const dedupe = (table: string, column: string, order: string) =>
  `update ${table} t set ${column} = t.${column} || '-' || d.rn from (select id, row_number() over (partition by organization_id, ${column} order by ${order}) rn from ${table}) d where t.id = d.id and d.rn > 1`;

// Duplicata antiga não se funde sozinha (há pagamento pendurado). O índice fica de fora e o aviso vai ao log.
const bestEffortUnique = (ddl: string) =>
  `do $$ begin ${ddl}; exception when unique_violation then raise warning 'indice unico ignorado: dados antigos duplicados'; end $$`;

export const MIGRATION_STATEMENTS = [
  `do $$ declare r record; begin
    if to_regclass('installments') is not null then
      for r in select conname from pg_constraint where conrelid = 'installments'::regclass and contype = 'f' loop
        execute format('alter table installments drop constraint %I', r.conname);
      end loop;
      execute 'update charges c set number = i.number, count = i.count, label = i.label from installments i where c.installment_id = i.id and c.number is null';
      execute 'update due_changes d set charge_id = c.id from charges c where d.charge_id is null and d.installment_id is not null and c.installment_id = d.installment_id and c.organization_id = d.organization_id';
    end if;
  end $$`,
  `update charges set status = case when paid_cents > 0 then 'parcial' else 'pendente' end where status = 'estornada'`,
  `update sales s set
    installment_count = case when s.mode = 'parcelado' then (select count(*) from charges c where c.organization_id = s.organization_id and c.sale_id = s.id and c.number is not null and coalesce(c.label, '') <> 'Entrada') else 1 end,
    entry_cents = coalesce((select sum(c.amount_cents) from charges c where c.organization_id = s.organization_id and c.sale_id = s.id and c.label = 'Entrada'), 0)
    where s.installment_count is null`,
  dedupe("sales", "code", "created_at, id"),
  dedupe("charges", "code", "id"),
  dedupe("contracts", "number", "id"),
  "create unique index if not exists sales_org_code on sales (organization_id, code)",
  "create unique index if not exists charges_org_code on charges (organization_id, code)",
  "create unique index if not exists contracts_org_number on contracts (organization_id, number)",
  // Fase 3: a nota pendente não tem número, série, chave nem data. Banco antigo converte; o índice só vale com número.
  "alter table fiscal_documents alter column number drop not null",
  "alter table fiscal_documents alter column series drop not null",
  "alter table fiscal_documents alter column access_key drop not null",
  "alter table fiscal_documents alter column issued_at drop not null",
  "alter table fiscal_documents add column if not exists client_document text",
  "drop index if exists fiscal_documents_org_series_number",
  bestEffortUnique("create unique index fiscal_documents_org_series_number on fiscal_documents (organization_id, series, number) where number is not null"),
  bestEffortUnique("create unique index if not exists charges_recurrence_due on charges (recurrence_id, due_on) where recurrence_id is not null"),
  // "Mensalidade" virou um tipo do catálogo. A coluna billing fica só como espelho do tipo.
  `update catalog_items set kind = 'mensalidade' where billing = 'recorrente' and kind <> 'mensalidade'`,
  `update catalog_items set billing = 'recorrente' where kind = 'mensalidade' and billing <> 'recorrente'`,
  `update catalog_items set billing = 'pontual' where kind <> 'mensalidade' and billing <> 'pontual'`,
  // A assinatura de mentira tinha outros planos e o status "trial". Os dois planos reais são gestao e integrado.
  `update subscriptions set status = 'teste' where status = 'trial'`,
  `update subscriptions set plan_code = 'gestao' where plan_code not in ('gestao', 'integrado')`,
  // Empresa criada antes dos planos reais ganha um teste de 14 dias a partir de agora. A demonstração pública não assina.
  `insert into subscriptions (id, organization_id, plan_code, status, trial_ends_on, period_ends_on)
    select gen_random_uuid()::text, o.id, 'gestao', 'teste', to_char(current_date + 14, 'YYYY-MM-DD'), to_char(current_date + 14, 'YYYY-MM-DD')
    from organizations o
    where o.viewer_key <> 'public:demonstracao' and not exists (select 1 from subscriptions s where s.organization_id = o.id)`,
  bestEffortUnique("create unique index if not exists subscriptions_organization on subscriptions (organization_id)"),
  // A régua ganhou as etapas de 7 e 15 dias de atraso.
  `do $$ begin
    if not exists (select 1 from pg_constraint where conname = 'reminder_log_stage_check' and pg_get_constraintdef(oid) like '%atraso_15%') then
      alter table reminder_log drop constraint if exists reminder_log_stage_check;
      alter table reminder_log add constraint reminder_log_stage_check check (stage in ('antes', 'no_dia', 'depois', 'atraso_7', 'atraso_15'));
    end if;
  end $$`,
  "alter table subscriptions add column if not exists promotion_id text",
  "alter table subscriptions add column if not exists discount_percent integer not null default 0",
  "alter table subscriptions add column if not exists discount_months integer not null default 0",
  "alter table subscriptions add column if not exists welcome_sent_at text",
  "alter table platform_settings add column if not exists meta_app_id text not null default ''",
  "alter table platform_settings add column if not exists meta_config_id text not null default ''",
  "alter table reminder_log add column if not exists via text not null default ''",
  "alter table quotes add column if not exists acceptance_sent_at text",
  "alter table quotes add column if not exists confirmation_sent_at text",
  "alter table quotes add column if not exists receipt_sent_at text",
  "alter table quotes alter column client_id drop not null",
  "alter table quotes add column if not exists contact_label text not null default ''",
  "alter table quotes add column if not exists contact_phone text not null default ''",
  "alter table quotes add column if not exists revision integer not null default 1",
  "alter table quotes add column if not exists adjustment_note text not null default ''",
  "alter table quotes add column if not exists adjustment_at text",
  "alter table quotes add column if not exists followup_from text",
  "alter table quotes add column if not exists followup_paused_at text",
  "alter table quotes add column if not exists decline_reason text not null default ''",
  "alter table quotes add column if not exists decline_note text not null default ''",
  `create table if not exists quote_followups (
  id text primary key,
  organization_id text not null references organizations(id),
  quote_id text not null references quotes(id) on delete cascade,
  revision integer not null,
  stage text not null,
  channel text not null,
  sent_at text not null
)`,
  "create unique index if not exists quote_followups_once on quote_followups (quote_id, revision, stage, channel)",
  "create index if not exists quote_followups_org on quote_followups (organization_id, sent_at)",
  `create table if not exists idempotency_keys (
  id text primary key,
  organization_id text not null references organizations(id),
  scope text not null,
  key text not null,
  fingerprint text not null,
  resource_id text not null,
  created_at text not null
)`,
  "create unique index if not exists idempotency_keys_org_scope_key on idempotency_keys (organization_id, scope, key)",
  `create table if not exists outbox_events (
  id text primary key,
  organization_id text not null references organizations(id),
  topic text not null,
  dedupe_key text not null,
  payload text not null,
  status text not null default 'pendente' check (status in ('pendente', 'processando', 'concluido', 'morto')),
  attempts integer not null default 0,
  available_at text not null,
  last_error text not null default '',
  created_at text not null,
  updated_at text not null,
  processed_at text
)`,
  "create unique index if not exists outbox_events_org_topic_dedupe on outbox_events (organization_id, topic, dedupe_key)",
  "create index if not exists outbox_events_due on outbox_events (status, available_at)",
  "create index if not exists outbox_events_org_status on outbox_events (organization_id, status)",
  "alter table catalog_items add column if not exists bump_item_id text not null default ''",
  "alter table catalog_items add column if not exists digital_delivery_url text not null default ''",
  "alter table catalog_items add column if not exists digital_delivery_text text not null default ''",
  "alter table catalog_items add column if not exists format text not null default ''",
  "alter table catalog_items add column if not exists anchor_price_cents integer",
  "alter table catalog_items add column if not exists guarantee_days integer not null default 7",
  "alter table catalog_items add column if not exists thank_you_text text not null default ''",
  "alter table catalog_items add column if not exists thank_you_url text not null default ''",
  `create table if not exists risk_retentions (
  id text primary key,
  organization_id text not null references organizations(id),
  payment_id text not null,
  charge_id text not null,
  amount_cents integer not null,
  percent_bp integer not null,
  status text not null default 'ativa' check (status in ('ativa', 'liberada', 'consumida')),
  reason text not null,
  rule text not null,
  rule_version text not null,
  starts_on text not null,
  release_on text not null,
  source_key text not null,
  created_at text not null
)`,
  "create unique index if not exists risk_retentions_org_source on risk_retentions (organization_id, source_key)",
  "create index if not exists risk_retentions_org_status on risk_retentions (organization_id, status, release_on)",
  `create table if not exists guarantee_fund_entries (
  id text primary key,
  organization_id text not null references organizations(id),
  payment_id text not null,
  kind text not null check (kind in ('aporte_markup', 'aporte_antecipacao', 'uso_ponte', 'recomposicao')),
  amount_cents integer not null,
  occurred_on text not null,
  reason text not null,
  source_key text not null,
  created_at text not null
)`,
  "create unique index if not exists guarantee_fund_org_source on guarantee_fund_entries (organization_id, source_key)",
  "create index if not exists guarantee_fund_occurred on guarantee_fund_entries (occurred_on)",
  `create table if not exists disputes (
  id text primary key,
  organization_id text not null references organizations(id),
  payment_id text not null,
  charge_id text not null,
  amount_cents integer not null,
  status text not null default 'aberta' check (status in ('aberta', 'defesa_enviada', 'ganha', 'perdida')),
  opened_on text not null,
  deadline_on text not null,
  evidence text not null default '[]',
  defense_sent_at text,
  source_key text not null,
  created_at text not null,
  updated_at text not null
)`,
  "create unique index if not exists disputes_org_source on disputes (organization_id, source_key)",
  "create index if not exists disputes_org_status on disputes (organization_id, status, opened_on)",
  "alter table organizations add column if not exists meta_pixel_id text not null default ''",
  "alter table organizations add column if not exists google_tag_id text not null default ''",
  "alter table organizations add column if not exists tiktok_pixel_id text not null default ''",
  "alter table organizations add column if not exists sale_webhook_url text not null default ''",
  "alter table organizations add column if not exists sale_webhook_secret_enc text not null default ''",
  "alter table sales add column if not exists offer_id text not null default ''",
  "alter table sales add column if not exists coupon_code text not null default ''",
  "alter table sales add column if not exists utm text not null default '{}'",
  `create table if not exists catalog_offers (id text primary key, organization_id text not null, catalog_item_id text not null, name text not null, price_cents integer not null, anchor_price_cents integer, max_installments integer not null default 1, active boolean not null default true, created_at text not null)`,
  "create index if not exists catalog_offers_item on catalog_offers (organization_id, catalog_item_id)",
  `create table if not exists catalog_coupons (id text primary key, organization_id text not null, catalog_item_id text not null, code text not null, kind text not null, value integer not null, valid_from text not null default '', valid_until text not null default '', max_uses integer, used_count integer not null default 0, active boolean not null default true, created_at text not null)`,
  "create unique index if not exists catalog_coupons_code on catalog_coupons (organization_id, catalog_item_id, code)",
  `create table if not exists catalog_bumps (id text primary key, organization_id text not null, catalog_item_id text not null, bump_item_id text not null, sort_order integer not null default 0)`,
  "create unique index if not exists catalog_bumps_pair on catalog_bumps (organization_id, catalog_item_id, bump_item_id)",
  "alter table catalog_items add column if not exists upsell_item_id text not null default ''",
  "alter table catalog_items add column if not exists downsell_item_id text not null default ''",
  "alter table sales add column if not exists parent_sale_id text not null default ''",
  `create table if not exists member_contents (id text primary key, organization_id text not null, catalog_item_id text not null, title text not null, url text not null default '', text text not null default '', sort_order integer not null default 0, active boolean not null default true, created_at text not null)`,
  "create index if not exists member_contents_item on member_contents (organization_id, catalog_item_id, sort_order)",
  // Tabela de preço 2026-12-22: aplica a nova margem uma única vez, sem tocar vendas históricas
  // nem sobrescrever ajuste posterior do dono a cada inicialização.
  "alter table platform_settings add column if not exists price_table_applied_version text not null default ''",
  "update platform_settings set margin_bp = 150, margin_fixed_cents = 100, price_table_applied_version = '2026-12-22' where price_table_applied_version <> '2026-12-22'",
  // Fatia 4a: login do comprador, módulos/progresso, pixel servidor e galeria/R2.
  "alter table organizations add column if not exists meta_conversions_token_enc text not null default ''",
  "alter table catalog_images add column if not exists storage_key text not null default ''",
  "alter table catalog_images add column if not exists size_bytes integer not null default 0",
  "alter table catalog_images add column if not exists sort_order integer not null default 0",
  "update catalog_images set size_bytes = greatest(0, (length(bytes) * 3 / 4) - 2) where size_bytes = 0 and bytes <> ''",
  "drop index if exists catalog_images_item",
  "create index if not exists catalog_images_item on catalog_images (organization_id, catalog_item_id, sort_order)",
  `create table if not exists member_modules (id text primary key, organization_id text not null, catalog_item_id text not null, title text not null, sort_order integer not null default 0, active boolean not null default true, release_after_days integer not null default 0, created_at text not null, updated_at text not null default '')`,
  "create index if not exists member_modules_item on member_modules (organization_id, catalog_item_id, sort_order)",
  "alter table member_contents add column if not exists module_id text not null default ''",
  "alter table member_contents add column if not exists kind text not null default 'link'",
  "alter table member_contents add column if not exists release_after_days integer not null default 0",
  "alter table member_contents add column if not exists updated_at text not null default ''",
  `create table if not exists buyer_users (id text primary key, email text not null, name text not null default '', password_hash text not null default '', email_verified_at text, created_at text not null)`,
  "create unique index if not exists buyer_users_email on buyer_users (email)",
  `create table if not exists buyer_sessions (id text primary key, buyer_id text not null, token_hash text not null, expires_at text not null, created_at text not null)`,
  "create unique index if not exists buyer_sessions_token on buyer_sessions (token_hash)",
  "create index if not exists buyer_sessions_buyer on buyer_sessions (buyer_id)",
  `create table if not exists buyer_magic_links (id text primary key, buyer_id text not null, token_hash text not null, expires_at text not null, used_at text, created_at text not null)`,
  "create unique index if not exists buyer_magic_links_token on buyer_magic_links (token_hash)",
  `create table if not exists buyer_progress (id text primary key, buyer_id text not null, content_id text not null, completed_at text not null)`,
  "create unique index if not exists buyer_progress_once on buyer_progress (buyer_id, content_id)",

  // Fatia 4b: créditos WhatsApp, pedidos, mensagens e opt-out específico.
  "alter table clients add column if not exists opt_out_whatsapp boolean not null default false",
  `create table if not exists whatsapp_settings (organization_id text primary key, enabled boolean not null default false, recovery_enabled boolean not null default false, sender_mode text not null default 'plataforma', template_marketing text not null default '', template_utility text not null default '', template_service text not null default '', template_language text not null default 'pt_BR', daily_cap integer not null default 200, automation_active_until text not null default '', updated_at text not null default '')`,
  `create table if not exists whatsapp_credit_lots (id text primary key, organization_id text not null, kind text not null, source text not null, quantity integer not null, expires_at text not null, source_key text not null, created_at text not null)`,
  "create unique index if not exists whatsapp_lots_org_source on whatsapp_credit_lots (organization_id, source_key)",
  "create index if not exists whatsapp_lots_org_kind_expiry on whatsapp_credit_lots (organization_id, kind, expires_at)",
  `create table if not exists whatsapp_credit_entries (id text primary key, organization_id text not null, lot_id text not null, kind text not null, entry_kind text not null, quantity integer not null, message_id text not null default '', reason text not null default '', source_key text not null, created_at text not null)`,
  "create unique index if not exists whatsapp_entries_org_source on whatsapp_credit_entries (organization_id, source_key)",
  "create index if not exists whatsapp_entries_org_lot on whatsapp_credit_entries (organization_id, lot_id)",
  "create index if not exists whatsapp_entries_message on whatsapp_credit_entries (message_id)",
  `create table if not exists whatsapp_credit_orders (id text primary key, organization_id text not null, package_code text not null, kind text not null, quantity integer not null, amount_cents integer not null, status text not null default 'pendente', payment_ref text not null default '', created_at text not null, paid_at text)`,
  "create index if not exists whatsapp_orders_org on whatsapp_credit_orders (organization_id, created_at)",
  `create table if not exists whatsapp_messages (id text primary key, organization_id text not null, client_id text not null default '', charge_id text not null default '', sale_id text not null default '', kind text not null, purpose text not null, template_name text not null default '', to_phone text not null, parameters text not null default '[]', status text not null default 'pendente', provider_message_id text not null default '', credit_lot_id text not null default '', reservation_cycle integer not null default 0, attempts integer not null default 0, error text not null default '', dedupe_key text not null, created_at text not null, updated_at text not null, delivered_at text, read_at text)`,
  "create unique index if not exists whatsapp_messages_org_dedupe on whatsapp_messages (organization_id, dedupe_key)",
  "create index if not exists whatsapp_messages_provider on whatsapp_messages (provider_message_id)",
  "create index if not exists whatsapp_messages_org_status on whatsapp_messages (organization_id, status, created_at)",

  // Cobrança da plataforma ao lojista: créditos, Automação e mínimo mensal (23/12/2026).
  `create table if not exists platform_charges (id text primary key, organization_id text not null, kind text not null, reference_key text not null, description text not null, amount_cents integer not null, offset_cents integer not null default 0, status text not null default 'pendente', asaas_payment_id text not null default '', invoice_url text not null default '', due_on text not null, paid_on text, created_at text not null, updated_at text not null default '')`,
  "create unique index if not exists platform_charges_org_reference on platform_charges (organization_id, reference_key)",
  "create index if not exists platform_charges_org_status on platform_charges (organization_id, status, created_at)",
  "create index if not exists platform_charges_asaas_payment on platform_charges (asaas_payment_id)",
  // Livro da plataforma passa a aceitar pacote/créditos e mínimo mensal.
  "alter table platform_entries drop constraint if exists platform_entries_kind_check",
  `do $$ begin alter table platform_entries add constraint platform_entries_kind_check check (kind in ('mensalidade', 'margem', 'pacote', 'minimo')); exception when duplicate_object then null; end $$`,

  // Mediação de cancelamento/reembolso: fila do pedido do comprador ao débito do lojista.
  `create table if not exists refund_requests (id text primary key, organization_id text not null, charge_id text not null, sale_id text, client_id text not null, payment_id text not null default '', buyer_email text not null, reason text not null, description text not null default '', status text not null default 'aguardando_lojista' check (status in ('aguardando_lojista', 'mediacao_com_prova', 'processando_reembolso', 'reembolsado', 'encerrado')), amount_cents integer not null, gross_cents integer not null, processor_fee_cents integer not null default 0, platform_fee_cents integer not null default 0, net_cents integer not null default 0, product_kind text not null default '', digital_consumed boolean not null default false, return_status text not null default 'nao_aplicavel', return_note text not null default '', legal_regret boolean not null default false, requested_at text not null, received_at text not null, merchant_deadline_at text, merchant_action text not null default '', merchant_note text not null default '', merchant_responded_at text, refunded_cents integer not null default 0, merchant_debit_cents integer not null default 0, markup_returned_cents integer not null default 0, processor_cost_cents integer not null default 0, decision_note text not null default '', source_key text not null, decided_at text, created_at text not null, updated_at text not null default '')`,
  "create unique index if not exists refund_requests_org_source on refund_requests (organization_id, source_key)",
  "create index if not exists refund_requests_org_status on refund_requests (organization_id, status, merchant_deadline_at)",
  "create index if not exists refund_requests_charge on refund_requests (charge_id, status)",
  "create index if not exists refund_requests_buyer on refund_requests (buyer_email, created_at)",

  // Vitrine/afiliados/anti-pirataria (25/12/2026): opt-in desligado por padrão.
  "alter table organizations add column if not exists marketplace_status text not null default 'ativo'",
  "alter table organizations add column if not exists marketplace_status_reason text not null default ''",
  "alter table organizations add column if not exists marketplace_status_at text not null default ''",
  "alter table catalog_items add column if not exists showcase_enabled boolean not null default false",
  "alter table catalog_items add column if not exists affiliate_commission_bp integer not null default 0",
  "alter table catalog_items add column if not exists affiliate_approval text not null default 'manual'",
  "alter table catalog_items add column if not exists ownership_declared boolean not null default false",
  "alter table catalog_items add column if not exists showcase_terms_version text not null default ''",
  "alter table catalog_items add column if not exists showcase_terms_accepted_at text not null default ''",
  "alter table catalog_items add column if not exists showcase_status text not null default ''",
  "alter table sales add column if not exists affiliate_link_id text not null default ''",
  "alter table sales add column if not exists affiliate_organization_id text not null default ''",
  "alter table sales add column if not exists affiliate_commission_bp integer not null default 0",
  `create table if not exists affiliate_links (id text primary key, merchant_organization_id text not null, catalog_item_id text not null, affiliate_organization_id text not null, code text not null, commission_bp integer not null, status text not null default 'pendente', decision_note text not null default '', created_at text not null, decided_at text not null default '')`,
  "create unique index if not exists affiliate_links_code on affiliate_links (code)",
  "create unique index if not exists affiliate_links_once on affiliate_links (catalog_item_id, affiliate_organization_id)",
  "create index if not exists affiliate_links_merchant on affiliate_links (merchant_organization_id, status)",
  "create index if not exists affiliate_links_affiliate on affiliate_links (affiliate_organization_id, status)",
  `create table if not exists affiliate_commissions (id text primary key, merchant_organization_id text not null, affiliate_organization_id text not null, affiliate_link_id text not null, catalog_item_id text not null default '', sale_id text not null default '', charge_id text not null, payment_id text not null, gross_cents integer not null, processor_fee_cents integer not null default 0, platform_fee_cents integer not null default 0, net_cents integer not null, commission_bp integer not null, commission_cents integer not null, merchant_cents integer not null, status text not null default 'aguardando_janela', paid_on text not null, available_on text not null, source_key text not null, created_at text not null, updated_at text not null default '')`,
  "create unique index if not exists affiliate_commissions_source on affiliate_commissions (source_key)",
  "create index if not exists affiliate_commissions_affiliate on affiliate_commissions (affiliate_organization_id, available_on)",
  "create index if not exists affiliate_commissions_merchant on affiliate_commissions (merchant_organization_id, created_at)",
  "create index if not exists affiliate_commissions_payment on affiliate_commissions (payment_id)",
  `create table if not exists content_reports (id text primary key, protocol text not null, merchant_organization_id text not null, catalog_item_id text not null, reporter_name text not null, reporter_email text not null, original_work text not null, evidence text not null, good_faith boolean not null default false, status text not null default 'recebida', defense text not null default '', defense_at text not null default '', decision text not null default '', sanction text not null default '', decided_by text not null default '', decided_at text not null default '', appeal text not null default '', appeal_at text not null default '', appeal_decision text not null default '', appeal_decided_by text not null default '', created_at text not null, updated_at text not null default '')`,
  "create unique index if not exists content_reports_protocol on content_reports (protocol)",
  "create index if not exists content_reports_merchant on content_reports (merchant_organization_id, status)",
  "create index if not exists content_reports_item on content_reports (catalog_item_id, status)",
  `create table if not exists moderation_events (id text primary key, report_id text not null default '', merchant_organization_id text not null, catalog_item_id text not null default '', actor text not null, action text not null, reason text not null default '', created_at text not null)`,
  "create index if not exists moderation_events_merchant on moderation_events (merchant_organization_id, created_at)",
  "create index if not exists moderation_events_report on moderation_events (report_id)",
  // Medidor/travas/aceite/LGPD (25/12/2026).
  "alter table organizations add column if not exists risk_score integer not null default 0",
  "alter table organizations add column if not exists risk_level integer not null default 0",
  "alter table organizations add column if not exists risk_reason text not null default ''",
  "alter table organizations add column if not exists risk_locked_at text not null default ''",
  "alter table organizations add column if not exists risk_next_review_on text not null default ''",
  `create table if not exists acceptance_logs (id text primary key, user_id text not null, email text not null, version text not null, items_hash text not null, ip text not null default '', user_agent text not null default '', created_at text not null)`,
  "create index if not exists acceptance_logs_user on acceptance_logs (user_id, created_at)",
  `create table if not exists risk_events (id text primary key, organization_id text not null, level integer not null, score integer not null, reason text not null, rule text not null, amount_cents integer not null default 0, snapshot text not null default '{}', defense text not null default '', defense_at text not null default '', decision text not null default '', decided_by text not null default '', appeal text not null default '', appeal_at text not null default '', appeal_decision text not null default '', appeal_decided_by text not null default '', next_review_on text not null default '', created_at text not null, updated_at text not null default '')`,
  "create index if not exists risk_events_org on risk_events (organization_id, created_at)",
  `create table if not exists banned_identifiers (id text primary key, organization_id text not null, kind text not null, value_hash text not null, reason text not null, review_on text not null, created_at text not null)`,
  "create unique index if not exists banned_identifiers_once on banned_identifiers (kind, value_hash)",
  "create index if not exists banned_identifiers_review on banned_identifiers (review_on)",

];
