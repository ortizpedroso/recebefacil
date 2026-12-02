"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { generateWebhookTokenAction, jevsKeyAction, savePlatformAction, saveWhatsAppAction, testPlatformConnectionAction } from "@/app/actions";
import { maskMoney } from "@/lib/masks";
import { formatPercentBp } from "@/lib/money";
import type { PlatformSettingsView } from "@/lib/platform-settings";
import { CopyButton } from "./copy-button";
import { FormError } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Card, Field, inputClass, secondaryButtonClass } from "./ui";

const reais = (value: number) => maskMoney(String(value));
const ENVIRONMENT_LABEL = { sandbox: "Sandbox", producao: "Produção" } as const;

function secretPlaceholder(secret: PlatformSettingsView["apiKey"], empty: string) {
  return secret.configured ? `configurada ••••${secret.hint}` : empty;
}

function WhatsAppSection({ view, webhookUrl }: { view: PlatformSettingsView["whatsapp"]; webhookUrl: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const stored = (saved: boolean, empty: string) => (saved ? "configurado ••••••••" : empty);

  return (
    <Card>
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setPending(true);
          setError("");
          const result = await saveWhatsAppAction(new FormData(form));
          setPending(false);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          // Os segredos voltam em branco: o que foi salvo nunca volta para a tela.
          form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => (input.value = ""));
          toast("Configuração do WhatsApp salva.");
          router.refresh();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">WhatsApp (lembretes de cobrança)</h2>
          <span
            data-testid="whatsapp-status"
            className={`rounded-full px-3 py-1 text-xs font-semibold ${view.configured ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}
          >
            {view.configured ? "Configurado" : "Não configurado"}
          </span>
        </div>
        <p className="text-sm text-slate-600">Credenciais da API de Nuvem do WhatsApp (Meta), únicas da plataforma. Ficam cifradas e nunca voltam para a tela. Campo de segredo em branco mantém o valor salvo.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Token de acesso" hint="deixe em branco para manter">
            <input name="whatsappAccessToken" type="password" autoComplete="new-password" className={inputClass} placeholder={stored(view.accessToken, "cole o token de acesso permanente")} />
          </Field>
          <Field label="Phone number ID" hint="só dígitos">
            <input name="whatsappPhoneNumberId" inputMode="numeric" className={inputClass} defaultValue={view.phoneNumberId} placeholder="ID do número na Meta" />
          </Field>
          <Field label="App secret" hint="deixe em branco para manter; confere a assinatura do webhook">
            <input name="whatsappAppSecret" type="password" autoComplete="new-password" className={inputClass} placeholder={stored(view.appSecret, "segredo do app na Meta")} />
          </Field>
          <Field label="Verify token" hint="deixe em branco para manter; você escolhe o texto">
            <input name="whatsappVerifyToken" type="password" autoComplete="new-password" className={inputClass} placeholder={stored(view.verifyToken, "texto que você também informa na Meta")} />
          </Field>
        </div>
        <FormError message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={buttonClass} disabled={pending}>
            {pending ? "Salvando..." : "Salvar WhatsApp"}
          </button>
          <p className="text-sm text-slate-500">
            {view.configured ? "Pronto para enviar lembretes." : "Informe o token de acesso e o phone number ID para ligar o envio."}
            {view.configured && !view.appSecret ? " Falta o app secret: sem ele os avisos de entrega da Meta são recusados." : ""}
            {view.configured && !view.verifyToken ? " Falta o verify token: a Meta não consegue verificar o webhook." : ""}
          </p>
        </div>
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <p className="text-sm text-slate-600">No painel da Meta, em WhatsApp, Configuração, Webhook, use este endereço e o verify token acima, e assine o campo messages.</p>
          <div className="flex gap-2">
            <input readOnly value={webhookUrl} aria-label="Endereço do webhook do WhatsApp" className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800" />
            <CopyButton text={webhookUrl} className={secondaryButtonClass} doneMessage="Endereço copiado">
              Copiar
            </CopyButton>
          </div>
        </div>
      </form>
    </Card>
  );
}

function JevSection({ view }: { view: PlatformSettingsView["jevsApiKey"] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  return (
    <Card>
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setPending(true);
          setError("");
          const result = await jevsKeyAction(new FormData(form));
          setPending(false);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          // A chave salva nunca volta para a tela.
          form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => (input.value = ""));
          toast("Chave do Jev salva.");
          router.refresh();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">Jev (TypeSafe AI)</h2>
          <span
            data-testid="jev-status"
            className={`rounded-full px-3 py-1 text-xs font-semibold ${view.configured ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}
          >
            {view.configured ? "Configurado" : "Não configurado"}
          </span>
        </div>
        <p className="text-sm text-slate-600">O Jev é o modelo de decisão da TypeSafe AI. Informe a chave para usar o Jev no RecebeFácil. Este campo é opcional e fica guardado na plataforma.</p>
        <Field label="Chave da API do Jev (TypeSafe AI)" hint="opcional — deixe em branco para manter">
          <input name="jevsApiKey" type="password" autoComplete="new-password" className={inputClass} placeholder={secretPlaceholder(view, "cole a chave de API do Jev")} />
        </Field>
        <FormError message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={buttonClass} disabled={pending}>
            {pending ? "Salvando..." : "Salvar chave do Jev"}
          </button>
        </div>
      </form>
    </Card>
  );
}

export function PlatformForm({ view, webhookUrl, whatsappWebhookUrl, events }: { view: PlatformSettingsView; webhookUrl: string; whatsappWebhookUrl: string; events: string[] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [newToken, setNewToken] = useState("");
  const [testing, setTesting] = useState(false);
  const [connection, setConnection] = useState<{ ok: true; text: string } | { ok: false; text: string } | null>(null);

  async function generate() {
    setError("");
    const result = await generateWebhookTokenAction();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNewToken(result.token);
    router.refresh();
  }

  function show(result: Awaited<ReturnType<typeof testPlatformConnectionAction>>) {
    setConnection(result.ok ? { ok: true, text: `Conectado a ${result.accountName || "uma conta Asaas"} · ambiente ${ENVIRONMENT_LABEL[result.environment]} · carteira ••••${result.walletTail}` } : { ok: false, text: result.error });
  }

  async function test() {
    setTesting(true);
    setConnection(null);
    const result = await testPlatformConnectionAction();
    setTesting(false);
    show(result);
    if (result.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="space-y-5"
          autoComplete="off"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            setPending(true);
            setError("");
            const result = await savePlatformAction(new FormData(form));
            setPending(false);
            if (!result.ok) {
              setError(result.error);
              return;
            }
            // Os campos de segredo voltam em branco: o que foi salvo nunca volta para a tela.
            form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => (input.value = ""));
            if (result.connection) show(result.connection);
            toast(result.connection && !result.connection.ok ? "Configuração salva, mas o Asaas recusou a conexão." : "Configuração da plataforma salva.");
            router.refresh();
          }}
        >
          <h2 className="font-bold text-slate-900">Conexão com o Asaas</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Ambiente" hint="comece pelo Sandbox">
              <select name="environment" className={inputClass} defaultValue={view.environment}>
                <option value="sandbox">Sandbox (testes)</option>
                <option value="producao">Produção (dinheiro de verdade)</option>
              </select>
            </Field>
            <Field label="Chave de API do Asaas" hint="deixe em branco para manter">
              <input name="apiKey" type="password" autoComplete="new-password" className={inputClass} placeholder={secretPlaceholder(view.apiKey, "cole a chave da conta da plataforma")} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Token do webhook" hint="deixe em branco para manter">
                <div className="flex gap-2">
                  <input name="webhookToken" type="password" autoComplete="new-password" className={inputClass} placeholder={secretPlaceholder(view.webhookToken, "gere um token ou cole o seu (32 a 255 caracteres)")} />
                  <button type="button" className={secondaryButtonClass} onClick={generate}>
                    Gerar token
                  </button>
                </div>
              </Field>
            </div>
          </div>
          {newToken ? (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-900">Copie este token agora e cole no Asaas. Ele não será mostrado de novo.</p>
              <div className="flex gap-2">
                <input readOnly value={newToken} aria-label="Token do webhook gerado" className="min-w-0 flex-1 rounded-lg border border-amber-200 bg-white px-3 py-2 font-mono text-xs text-slate-800" />
                <CopyButton text={newToken} className={secondaryButtonClass} doneMessage="Token copiado">
                  Copiar
                </CopyButton>
              </div>
              <button type="button" className="text-sm font-semibold text-amber-900 hover:underline" onClick={() => setNewToken("")}>
                Já copiei, esconder
              </button>
            </div>
          ) : null}

          <h2 className="pt-2 font-bold text-slate-900">Taxa e planos</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Taxa da plataforma por transação (%)" hint="fica na sua conta Asaas">
              <input name="fee" className={inputClass} inputMode="decimal" defaultValue={formatPercentBp(view.feeBp)} />
            </Field>
            <Field label="Preço do plano Gestão (R$)">
              <input name="planGestao" className={inputClass} inputMode="numeric" defaultValue={reais(view.planGestaoCents)} onChange={(event) => (event.target.value = maskMoney(event.target.value))} />
            </Field>
            <Field label="Preço do plano Integrado (R$)">
              <input name="planIntegrado" className={inputClass} inputMode="numeric" defaultValue={reais(view.planIntegradoCents)} onChange={(event) => (event.target.value = maskMoney(event.target.value))} />
            </Field>
          </div>

          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonClass} disabled={pending}>
              {pending ? "Salvando..." : "Salvar"}
            </button>
            <p className="text-sm text-slate-500">{view.updatedAt ? `Salvo por ${view.updatedBy || "alguém"}.` : "Ainda não foi salvo."}</p>
          </div>
        </form>
      </Card>

      <JevSection view={view.jevsApiKey} />

      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Testar a conexão</h2>
        <p className="text-sm text-slate-600">Ao salvar, a carteira da plataforma é buscada no Asaas com a chave salva. Use este botão para conferir de novo.</p>
        <p className="text-sm text-slate-600">Se a conta Asaas usa lista de IPs autorizados, o Asaas recusa tudo que vem de um IP fora dela. No Asaas, abra Integrações, Mecanismos de segurança, Lista de IPs autorizados e adicione o IP de saída deste servidor.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={buttonClass} disabled={testing || !view.apiKey.configured} onClick={test}>
            {testing ? "Testando..." : "Testar conexão"}
          </button>
          {view.walletId && !connection ? (
            <p className="text-sm text-emerald-700">
              Conectado a {view.accountName || "uma conta Asaas"} · ambiente {ENVIRONMENT_LABEL[view.environment]} · carteira ••••{view.walletId.slice(-6)}
            </p>
          ) : null}
        </div>
        {connection ? <p className={`rounded-lg px-3 py-2 text-sm ${connection.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{connection.text}</p> : null}
        <p className="text-sm text-slate-500">{view.ready ? "Tudo pronto: os lojistas já podem ligar o modo Integrado." : "Falta chave válida ou token do webhook para os lojistas poderem usar o modo Integrado."}</p>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Webhook no Asaas</h2>
        <p className="text-sm text-slate-600">No Asaas, abra Configurações da conta, Integrações, Webhooks e crie um webhook de cobranças e assinaturas com o endereço e o token abaixo. Deixe a fila sequencial e ative os eventos listados. Os de assinatura (SUBSCRIPTION) valem para a mensalidade dos lojistas.</p>
        <div className="flex gap-2">
          <input readOnly value={webhookUrl} aria-label="Endereço do webhook" className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800" />
          <CopyButton text={webhookUrl} className={secondaryButtonClass} doneMessage="Endereço copiado">
            Copiar
          </CopyButton>
        </div>
        <ul className="grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
          {events.map((name) => (
            <li key={name} className="font-mono text-xs">
              {name}
            </li>
          ))}
        </ul>
      </Card>

      <WhatsAppSection view={view.whatsapp} webhookUrl={whatsappWebhookUrl} />
    </div>
  );
}
