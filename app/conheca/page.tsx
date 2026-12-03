import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { money } from "@/components/ui";
import { getDb } from "@/lib/db";
import { loadPlatformSettings } from "@/lib/platform-settings";
import "./landing.css";

export const dynamic = "force-dynamic";

const description = "Cadastre o que você vende, mande o link pelo WhatsApp e receba no Pix. Lembretes de cobrança prontos e baixa do pagamento. 14 dias grátis, sem cartão.";

export const metadata: Metadata = {
  title: { absolute: "RecebeFácil: mande o link no WhatsApp e receba no Pix" },
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "pt_BR", siteName: "RecebeFácil", title: "Mande o link. Receba no Pix.", description, url: "/" },
  robots: { index: true, follow: true },
};

const STEPS: [string, string][] = [
  ["3 dias antes", "Um lembrete gentil, com o link de pagamento."],
  ["No dia", "Avisa que vence hoje e manda o link de novo."],
  ["2 dias depois", "Mostra o valor com multa e juros já calculados."],
  ["7 dias depois", "Oferece ajuda para combinar um jeito de pagar."],
  ["15 dias depois", "Propõe uma condição para quitar, sem briga."],
];

const QUESTIONS: [string, string][] = [
  ["Preciso de cartão de crédito para testar?", "Não. Basta nome, e-mail e senha."],
  ["Para onde vai o dinheiro?", "No Pix pela sua chave, direto para a sua conta. No plano Integrado, para a sua conta no Asaas, já sem as taxas."],
  ["E se o cliente não tiver WhatsApp?", "Copie o link e mande por onde preferir."],
  ["Posso cancelar quando quiser?", "Pode. O acesso segue até o fim do período pago."],
];

export default async function ConhecaPage() {
  const settings = await loadPlatformSettings(await getDb());
  const from = Math.min(settings.planGestaoCents, settings.planIntegradoCents);
  const signedOn = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date());

  return (
    <div data-theme="coral" className={`hm ${GeistSans.variable} ${GeistMono.variable}`}>
      <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
        <filter id="press">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
        </filter>
      </svg>

      <header className="mast">
        <div className="container">
          <a className="wordmark" href="/">RecebeFácil</a>
          <nav aria-label="Conta">
            <a href="/entrar">Entrar</a>
            <a className="btn btn--ink" href="/criar-conta">Começar grátis</a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="container">
            <div className="intro">
              <h1 id="hero-title">Mande o link. Receba no Pix.</h1>
              <p className="lead">Cadastre o que vende, envie pelo WhatsApp e veja quem já pagou.</p>
              <div className="actions">
                <a className="btn btn--ink" href="/criar-conta">Começar grátis</a>
                <a className="btn btn--card" href="/demo">Ver a demonstração</a>
              </div>
              <p className="terms">14 dias grátis, sem cartão de crédito.</p>
            </div>

            <figure className="table" aria-label="Exemplo de cobrança paga pelo RecebeFácil">
              <article className="sheet stock">
                <div className="sheet-head">
                  <strong>Doces da Ana</strong>
                  <small>Cobrança</small>
                </div>
                <dl>
                  <dt>Para</dt>
                  <dd>Carla Mendes</dd>
                  <dt>Vence</dt>
                  <dd>Hoje</dd>
                  <dt>Forma</dt>
                  <dd>Pix copia e cola</dd>
                </dl>
                <div className="sheet-line">
                  <span>Bolo de aniversário</span>
                  <span className="fig">R$ 180,00</span>
                </div>
                <span className="paid">Pago</span>
              </article>
              <aside className="note stock" aria-label="Mensagem enviada pelo WhatsApp">
                <b>WhatsApp</b>
                <p>
                  Olá, Carla! Aqui é da Doces da Ana. Segue o link do seu pagamento de R$ 180,00, com vencimento hoje: <u>pagar</u>
                </p>
              </aside>
            </figure>
          </div>
        </section>

        <section className="section" aria-labelledby="dor-title">
          <div className="container">
            <div className="head">
              <h2 id="dor-title">Cobrar cliente não devia dar vergonha.</h2>
              <p className="lead">Cada dia de atraso é dinheiro seu parado na mão de outro.</p>
            </div>
            <ul className="pains">
              <li>
                <p>Mandar o terceiro “e aquele pagamento?”</p>
                <p>A mensagem sai pronta, no dia certo.</p>
              </li>
              <li>
                <p>Abrir o extrato para saber quem pagou.</p>
                <p>Com o Pix integrado, a baixa é sozinha.</p>
              </li>
              <li>
                <p>Deixar a multa de lado porque dá trabalho.</p>
                <p>Multa e juros entram já calculados.</p>
              </li>
            </ul>
          </div>
        </section>

        <section className="section section--alt" aria-labelledby="stack-title">
          <div className="container stack">
            <div className="pane">
              <h2 id="stack-title">Do pedido ao Pix, no celular.</h2>
              <p className="lead">Do vendedor de rua ao escritório de advocacia, o caminho é o mesmo.</p>
              <a className="btn btn--ink" href="/criar-conta">Começar grátis</a>
            </div>
            <div className="shots">
              <figure className="shot">
                <span className="stock"><img src="/landing/cobrar.jpg" width={390} height={844} alt="Tela Cobrar do RecebeFácil no celular, com o bolo de aniversário de R$ 180,00 para Carla Mendes e o botão Gerar cobrança" loading="lazy" /></span>
                <figcaption>
                  <h3>Quem, quanto e como, numa tela</h3>
                  <p>Quem paga, o quê e como: à vista, parcelado ou todo mês.</p>
                </figcaption>
              </figure>
              <figure className="shot">
                <span className="stock"><img src="/landing/pagar.jpg" width={390} height={765} alt="Página de pagamento que a Carla recebe, com o botão Copiar código Pix de R$ 180,00" loading="lazy" /></span>
                <figcaption>
                  <h3>Seu cliente paga em dois toques</h3>
                  <p>O código Pix já vem com o valor. Ele copia, cola no banco e pronto.</p>
                </figcaption>
              </figure>
              <figure className="shot">
                <span className="stock"><img src="/landing/fila.jpg" width={358} height={174} alt="Lista Cobrar hoje pelo WhatsApp, com a Carla Mendes e o botão Enviar" loading="lazy" /></span>
                <figcaption>
                  <h3>Quem cobrar hoje</h3>
                  <p>Todo dia, a lista de quem lembrar, com a mensagem pronta para o seu WhatsApp.</p>
                </figcaption>
              </figure>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="regua-title">
          <div className="container">
            <div className="head">
              <h2 id="regua-title">Cinco lembretes, nenhum constrangimento.</h2>
              <p className="lead">O tom muda com o atraso. Você só confere e envia.</p>
            </div>
            <table className="rules">
              <tbody>
                {STEPS.map(([when, what]) => (
                  <tr key={when}>
                    <th scope="row">{when}</th>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="board" aria-labelledby="preco-title">
          <div className="container">
            <div className="price">
              <h2 id="preco-title" className="visually-hidden">Preço</h2>
              <p className="muted">A partir de</p>
              <p className="price-figure">
                <strong>{money(from)}</strong>
                <span>por mês</span>
              </p>
            </div>
            <div>
              <ul className="includes">
                <li>Link de pagamento pelo WhatsApp</li>
                <li>Pix, boleto e cartão no plano Integrado</li>
                <li>Lembretes em cinco etapas</li>
                <li>Recibo em PDF para cada pagamento</li>
              </ul>
              <div className="offer stock">
                <p>Teste 14 dias sem cartão. Se não servir, é só não assinar.</p>
                <a className="btn btn--ink" href="/criar-conta">Começar grátis</a>
                <a href="/planos">Comparar os dois planos</a>
              </div>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="duvidas-title">
          <div className="container faq">
            <h2 id="duvidas-title">Antes do primeiro cliente</h2>
            <dl>
              {QUESTIONS.map(([question, answer]) => (
                <div key={question}>
                  <dt>{question}</dt>
                  <dd>{answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="letter">
        <div className="container">
          <p className="signoff">Boas vendas, e que o Pix caia rápido.</p>
          <small>Equipe RecebeFácil, {signedOn}</small>
          <a className="btn btn--ink" href="/criar-conta">Começar grátis</a>
          <nav className="links" aria-label="Rodapé">
            <a href="/entrar">Entrar</a>
            <a href="/planos">Planos</a>
            <a href="/termos">Termos</a>
            <a href="/privacidade">Privacidade</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
