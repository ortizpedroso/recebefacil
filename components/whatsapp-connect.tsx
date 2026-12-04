"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { connectWhatsAppAction, disconnectWhatsAppAction, saveMetaSignupAction } from "@/app/actions";
import type { SignupConfig, WhatsAppAccountView } from "@/lib/whatsapp-connect";
import { ConfirmAction } from "./confirm-action";
import { FormError } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Card, Field, inputClass, smallButtonClass } from "./ui";

type FacebookSdk = {
  init(options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>): void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_URL = "https://connect.facebook.net/pt_BR/sdk.js";

// Carrega o SDK uma vez. O FB.login precisa ser chamado direto no clique, senão o navegador bloqueia a janela da Meta.
function useFacebookSdk(config: SignupConfig | null): "carregando" | "pronto" | "falhou" {
  const [state, setState] = useState<"carregando" | "pronto" | "falhou">("carregando");
  useEffect(() => {
    if (!config) return;
    if (window.FB) {
      window.FB.init({ appId: config.appId, autoLogAppEvents: true, xfbml: false, version: config.graphVersion });
      setState("pronto");
      return;
    }
    window.fbAsyncInit = () => {
      window.FB?.init({ appId: config.appId, autoLogAppEvents: true, xfbml: false, version: config.graphVersion });
      setState("pronto");
    };
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => setState("falhou");
    document.body.appendChild(script);
  }, [config]);
  return state;
}

type SignupData = { wabaId: string; phoneNumberId: string; coexistence: boolean };

const TEMPLATE_TEXT: Record<"pendente" | "aprovado" | "recusado", string> = {
  pendente: "A Meta está analisando a mensagem de lembrete. Costuma levar de minutos a algumas horas. Enquanto isso, os lembretes seguem na fila de um toque.",
  aprovado: "Pronto. Os lembretes saem sozinhos do seu número, todo dia.",
  recusado: "A Meta recusou a mensagem de lembrete. Desconecte e conecte de novo, ou fale com o suporte. Enquanto isso, os lembretes seguem na fila de um toque.",
};

export function WhatsAppConnect({ config, account, allowed }: { config: SignupConfig | null; account: WhatsAppAccountView; allowed: boolean }) {
  const router = useRouter();
  const sdk = useFacebookSdk(allowed && !account.connected ? config : null);
  const signup = useRef<SignupData | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (!/(^|\.)facebook\.com$/.test(new URL(event.origin).hostname)) return;
      let payload: { type?: string; event?: string; data?: { waba_id?: string; phone_number_id?: string } };
      try {
        payload = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (payload?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (payload.event === "CANCEL") {
        setPending(false);
        return;
      }
      if (payload.data?.waba_id && payload.data.phone_number_id) {
        signup.current = { wabaId: payload.data.waba_id, phoneNumberId: payload.data.phone_number_id, coexistence: payload.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" };
      }
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const connect = () => {
    if (!config || !window.FB) return;
    setError("");
    setPending(true);
    window.FB.login(
      (response) => {
        const code = response.authResponse?.code;
        // A janela manda os ids por mensagem um pouco antes do retorno do login. Espera um instante por eles.
        window.setTimeout(async () => {
          const data = signup.current;
          if (!code || !data) {
            setPending(false);
            if (code) setError("A Meta não devolveu o número escolhido. Tente de novo.");
            return;
          }
          const result = await connectWhatsAppAction({ code, ...data });
          setPending(false);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          toast("WhatsApp conectado.");
          router.refresh();
        }, 500);
      },
      { config_id: config.configId, response_type: "code", override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: "3" } },
    );
  };

  return (
    <div id="whatsapp" className="scroll-mt-28">
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold text-slate-900">Lembretes automáticos pelo seu WhatsApp</h2>
        <p className="text-sm text-slate-600">
          Conecte o número da sua empresa e os lembretes da régua saem sozinhos, do seu número, sem você tocar em nada. O cliente vê o nome da sua empresa. Você continua usando o WhatsApp Business no celular normalmente.
        </p>
      </div>

      {!allowed ? (
        <p className="text-sm text-slate-600">
          O envio automático faz parte do plano Integrado.{" "}
          <Link href="/assinatura" className="font-semibold text-teal-700 underline">
            Ver planos
          </Link>
          . Sem ele, os lembretes seguem na fila de um toque da tela inicial e por e-mail.
        </p>
      ) : account.connected ? (
        <div className="space-y-2 text-sm">
          <p className="text-slate-800">
            Conectado{account.displayPhone ? ` ao número ${account.displayPhone}` : ""}. {TEMPLATE_TEXT[account.templateStatus]}
          </p>
          <ConfirmAction label="Desconectar" confirmLabel="Desconectar" message="Os lembretes automáticos param de sair do seu número e voltam para a fila de um toque." action={() => disconnectWhatsAppAction()} className={smallButtonClass} />
        </div>
      ) : config ? (
        <div className="space-y-2">
          <button type="button" className={buttonClass} onClick={connect} disabled={sdk !== "pronto" || pending}>
            {pending ? "Conectando..." : sdk === "pronto" ? "Conectar meu WhatsApp" : "Carregando..."}
          </button>
          {sdk === "falhou" && <FormError message="Não deu para abrir a janela da Meta. Desative o bloqueador de anúncios para este site e recarregue a página." />}
          <p className="text-xs text-slate-500">
            Abre uma janela da Meta. Entre com o Facebook da empresa e escolha o número. A Meta cobra cerca de R$ 0,035 por lembrete entregue, direto no cartão que você cadastrar lá.
          </p>
          <FormError message={error} />
        </div>
      ) : (
        <p className="text-sm text-slate-600">A conexão com a Meta ainda não foi liberada pela plataforma. Enquanto isso, os lembretes seguem na fila de um toque e por e-mail.</p>
      )}
    </Card>
    </div>
  );
}

export function MetaSignupForm({ appId, configId, hasSecret }: { appId: string; configId: string; hasSecret: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold text-slate-900">Cadastro incorporado da Meta</h2>
        <p className="text-sm text-slate-600">
          Libera o botão &quot;Conectar meu WhatsApp&quot; para os lojistas. Use o app da Meta aprovado como Tech Provider, com o produto WhatsApp e uma configuração de cadastro incorporado. No app, o domínio do site precisa estar em Login do Facebook, domínios permitidos.
        </p>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setPending(true);
          setError("");
          const result = await saveMetaSignupAction(new FormData(event.currentTarget));
          setPending(false);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          toast("Cadastro incorporado salvo.");
          router.refresh();
        }}
      >
        <Field label="ID do app">
          <input name="appId" inputMode="numeric" className={inputClass} defaultValue={appId} required />
        </Field>
        <Field label="ID da configuração">
          <input name="configId" inputMode="numeric" className={inputClass} defaultValue={configId} required />
        </Field>
        <Field label="Chave secreta do app" hint={hasSecret ? "em branco mantém a salva" : undefined}>
          <input name="appSecret" type="password" autoComplete="new-password" className={inputClass} />
        </Field>
        <div className="sm:col-span-3">
          <button type="submit" className={buttonClass} disabled={pending}>
            {pending ? "Salvando..." : "Salvar"}
          </button>
          <FormError message={error} />
        </div>
      </form>
    </Card>
  );
}
