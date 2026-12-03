import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { PlanCards } from "@/components/plan-cards";
import { buttonClass, money, secondaryButtonClass } from "@/components/ui";
import { TRIAL_DAYS } from "@/lib/billing";
import { getDb } from "@/lib/db";
import { loadPlatformSettings } from "@/lib/platform-settings";
import { reminderText, STAGES } from "@/lib/reminder";

export const dynamic = "force-dynamic";

const description = "Cadastre o que você vende, mande o link de pagamento pelo WhatsApp e receba no Pix. Lembretes de cobrança prontos e baixa do pagamento. 14 dias grátis, sem cartão.";

export const metadata: Metadata = {
  title: { absolute: "RecebeFácil: mande o link no WhatsApp e receba no Pix" },
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "pt_BR", siteName: "RecebeFácil", title: "Mande o link no WhatsApp. Receba no Pix.", description, url: "/" },
  robots: { index: true, follow: true },
};

// Exemplo fixo: as mensagens abaixo saem da mesma função que monta o lembrete de verdade.
const EXAMPLE = { clientName: "Carla Mendes", company: "Doces da Ana", title: "Bolo de aniversário", dueOn: "2026-12-10", openCents: 18_000, link: "[link do pagamento]" };
const EXAMPLE_LATE = { lateFineBp: 200, lateInterestMonthlyBp: 100 };
const WHEN: Record<string, string> = { antes: "3 dias antes", no_dia: "No dia", depois: "2 dias depois", atraso_7: "7 dias depois", atraso_15: "15 dias depois" };

function shiftIso(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const WAYS: [string, string, string][] = [
  ["À vista", "Bolo de aniversário", "R$ 180,00 no Pix"],
  ["Parcelado", "Honorários do inventário", "3 × R$ 500,00, com juros se quiser"],
  ["Todo mês", "Aulas de personal", "R$ 250,00 cobrados todo dia 5"],
];

const QUESTIONS: [string, string][] = [
  ["Preciso de cartão de crédito para testar?", `Não. Você usa tudo por ${TRIAL_DAYS} dias só com nome, e-mail e senha.`],
  ["Para onde vai o dinheiro?", "No plano Gestão, o cliente paga no Pix da sua chave e o dinheiro cai na sua conta. No Integrado, ele paga por Pix, boleto ou cartão e o dinheiro vai para a sua conta no Asaas, com a baixa automática."],
  ["Preciso de CNPJ?", "Não. Dá para usar com CPF."],
  ["E se o cliente não tiver WhatsApp?", "Copie o link e mande por onde preferir: e-mail, SMS ou Instagram."],
  ["Posso cancelar quando quiser?", "Pode. O acesso continua até o fim do período pago, e nada é cobrado depois."],
];

function Phone({ src, alt, width, height, className = "" }: { src: string; alt: string; width: number; height: number; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-[2rem] border-[6px] border-slate-900 bg-white shadow-xl ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} width={width} height={height} className="block h-auto w-full" />
    </div>
  );
}

function Logo() {
  return (
    <Link href="/" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold text-slate-900">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
        <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" />
      </span>
      RecebeFácil
    </Link>
  );
}

export default async function ConhecaPage() {
  const settings = await loadPlatformSettings(await getDb());
  const from = Math.min(settings.planGestaoCents, settings.planIntegradoCents);
  const messages = STAGES.map(({ stage, offset }) => ({
    stage,
    text: reminderText({ ...EXAMPLE, today: shiftIso(EXAMPLE.dueOn, offset), late: EXAMPLE_LATE, stage }),
  }));

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <header className="border-b border-slate-100">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Logo />
          <nav aria-label="Conta" className="flex items-center gap-1 text-sm font-semibold sm:gap-3">
            <a href="#planos" className="hidden rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-50 sm:inline-flex">
              Planos
            </a>
            <Link href="/entrar" className="inline-flex min-h-11 items-center rounded-lg px-3 text-slate-700 hover:bg-slate-50">
              Entrar
            </Link>
            <Link href="/criar-conta" className={`${buttonClass} whitespace-nowrap`}>
              Criar conta
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section aria-labelledby="hero-title" className="bg-slate-50">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 md:grid-cols-[1.1fr_1fr] md:py-20">
            <div>
              <h1 id="hero-title" className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
                Mande o link no WhatsApp. <span className="block">Receba no Pix.</span>
              </h1>
              <p className="mt-4 max-w-xl text-lg text-slate-600">
                Você diz quem paga, o quê e quanto. O RecebeFácil monta o link de pagamento, lembra o cliente no dia certo e mostra quem já pagou.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/criar-conta" className={`${buttonClass} px-5 py-3 text-base`}>
                  Começar grátis
                </Link>
                <a href="/demo" className={`${secondaryButtonClass} px-5 py-3 text-base`}>
                  Ver a demonstração
                </a>
              </div>
              <p className="mt-3 text-sm text-slate-500">{TRIAL_DAYS} dias grátis, sem cartão. Depois, a partir de {money(from)} por mês.</p>
            </div>
            <div className="relative mx-auto w-full max-w-[22rem] md:max-w-none">
              <Phone src="/landing/cobrar.jpg" alt="Tela Cobrar do RecebeFácil: Carla Mendes, bolo de aniversário de R$ 180,00 e o botão Gerar cobrança" width={780} height={1688} className="w-[78%] md:w-[62%]" />
              <Phone
                src="/landing/pagar.jpg"
                alt="Página que a cliente recebe, com o código Pix de R$ 180,00 para copiar"
                width={780}
                height={1530}
                className="absolute bottom-[-1.5rem] right-0 w-[52%] md:w-[44%]"
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="passos-title" className="mx-auto max-w-6xl px-5 py-16 md:py-24">
          <h2 id="passos-title" className="text-3xl font-bold tracking-tight">
            Do pedido ao dinheiro na conta
          </h2>
          <ol className="mt-10 grid gap-10 md:grid-cols-3">
            <li>
              <p className="text-sm font-semibold text-teal-700">1. Você cobra</p>
              <h3 className="mt-1 text-xl font-semibold">Quem, o quê e quanto, numa tela</h3>
              <p className="mt-2 text-slate-600">Escolha o cliente, o produto ou serviço e como ele vai pagar. O link sai pronto para o WhatsApp.</p>
            </li>
            <li>
              <p className="text-sm font-semibold text-teal-700">2. O cliente paga</p>
              <h3 className="mt-1 text-xl font-semibold">Abre o link e copia o Pix</h3>
              <p className="mt-2 text-slate-600">Ele vê o que comprou, o valor e o código Pix já com o valor certo. Não precisa baixar nada nem criar conta.</p>
            </li>
            <li>
              <p className="text-sm font-semibold text-teal-700">3. Você acompanha</p>
              <h3 className="mt-1 text-xl font-semibold">Todo dia, a lista de quem cobrar</h3>
              <p className="mt-2 text-slate-600">A tela inicial mostra quem vence e quem atrasou, com a mensagem pronta. Um toque abre o seu WhatsApp.</p>
            </li>
          </ol>
        </section>

        <section aria-labelledby="regua-title" className="bg-slate-50">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:grid-cols-[1fr_1.2fr] md:py-24">
            <div>
              <h2 id="regua-title" className="text-3xl font-bold tracking-tight">
                As mensagens já vão escritas
              </h2>
              <p className="mt-4 text-slate-600">
                São cinco lembretes por cobrança. Depois do vencimento, o valor já inclui multa e juros dentro da lei, e o tom abre espaço para conversar.
              </p>
              <p className="mt-4 text-slate-600">Você confere e toca em Enviar. A mensagem sai do seu próprio WhatsApp, com o nome do seu negócio.</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/landing/fila.jpg"
                alt="Lista Cobrar hoje pelo WhatsApp, com Carla Mendes e o botão Enviar"
                width={716}
                height={348}
                loading="lazy"
                className="mt-6 w-full max-w-sm rounded-xl border border-slate-200 shadow-sm"
              />
              <p className="mt-6 text-sm text-slate-500">As mensagens são de uma cobrança de exemplo de R$ 180,00, com multa de 2% e juros de 1% ao mês.</p>
            </div>
            <ol className="space-y-4 rounded-2xl bg-[#e7ded3] p-4 sm:p-6" aria-label="Mensagens de lembrete de uma cobrança de exemplo">
              {messages.map(({ stage, text }) => (
                <li key={stage}>
                  <p className="mb-1 text-xs font-semibold text-slate-600">{WHEN[stage]}</p>
                  <p className="max-w-[34rem] rounded-xl rounded-tl-none bg-white px-3.5 py-2.5 text-[15px] leading-relaxed text-slate-800 shadow-sm">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="jeitos-title" className="mx-auto max-w-6xl px-5 py-16 md:py-24">
          <h2 id="jeitos-title" className="text-3xl font-bold tracking-tight">
            Serve para o que você vende
          </h2>
          <p className="mt-3 max-w-2xl text-slate-600">Produto ou serviço, para quem vende na rua ou para um escritório. Cada cobrança escolhe um jeito de pagar.</p>
          <dl className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
            {WAYS.map(([way, what, how]) => (
              <div key={way} className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr_1fr] sm:items-baseline">
                <dt className="font-semibold text-teal-700">{way}</dt>
                <dd className="font-medium">{what}</dd>
                <dd className="text-slate-600">{how}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="planos" aria-labelledby="planos-title" className="bg-slate-50">
          <div className="mx-auto max-w-4xl px-5 py-16 md:py-24">
            <h2 id="planos-title" className="text-3xl font-bold tracking-tight">
              Dois planos, {TRIAL_DAYS} dias grátis nos dois
            </h2>
            <p className="mt-3 text-slate-600">Comece sem cartão. Você escolhe o plano quando o teste acabar.</p>
            <div className="mt-8">
              <PlanCards
                prices={settings}
                feeBp={settings.platformFeeBp}
                cta={(code) => (
                  <Link href={`/criar-conta?plano=${code}`} className={`${buttonClass} w-full`}>
                    Começar grátis
                  </Link>
                )}
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="duvidas-title" className="mx-auto max-w-3xl px-5 py-16 md:py-24">
          <h2 id="duvidas-title" className="text-3xl font-bold tracking-tight">
            Perguntas frequentes
          </h2>
          <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
            {QUESTIONS.map(([question, answer]) => (
              <details key={question} className="py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center py-3 font-semibold marker:hidden">{question}</summary>
                <p className="pb-4 text-slate-600">{answer}</p>
              </details>
            ))}
          </div>
          <div className="mt-12 flex flex-wrap items-center gap-4">
            <Link href="/criar-conta" className={`${buttonClass} px-5 py-3 text-base`}>
              Começar grátis
            </Link>
            <p className="text-sm text-slate-500">{TRIAL_DAYS} dias grátis, sem cartão.</p>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-100">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
          <p>
            RecebeFácil é um produto da{" "}
            <a href="https://inovesw.com.br/" className="font-semibold text-slate-900 underline underline-offset-2">
              InoveSw
            </a>
            .
          </p>
          <nav aria-label="Rodapé" className="flex flex-wrap gap-x-5 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
            <Link href="/entrar">Entrar</Link>
            <a href="#planos">Planos</a>
            <Link href="/termos">Termos</Link>
            <Link href="/privacidade">Privacidade</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
