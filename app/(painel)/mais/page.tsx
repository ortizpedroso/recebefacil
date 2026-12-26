import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { eq } from "drizzle-orm";
import { Title } from "@/components/ui";
import { isRealEstate } from "@/lib/pay-page";
import { isPlatformOwner } from "@/lib/platform-owner";
import { catalogItems } from "@/lib/schema";
import { requireSession } from "@/lib/session";

const LINKS = [
  { href: "/orcamentos", title: "Orçamentos", hint: "Propostas para o cliente aprovar", phoneOnly: true },
  { href: "/recibos", title: "Recibos", hint: "Comprovantes dos pagamentos que você recebeu", phoneOnly: true },
  { href: "/clientes", title: "Clientes", hint: "Quem compra de você", phoneOnly: true },
  { href: "/leads", title: "Interessados", hint: "Quem pediu informação sobre seus imóveis", phoneOnly: true, realEstateOnly: true },
  { href: "/produtos", title: "Produtos e serviços", hint: "O que você vende, com foto e preço", phoneOnly: true },
  { href: "/relatorios", title: "Relatórios", hint: "Vendas, recebimentos e atrasos", phoneOnly: true },
  { href: "/recebimentos", title: "Recebimentos", hint: "Como você recebe: Gestão ou Integrado com Asaas, chave Pix e instruções" },
  { href: "/configuracoes", title: "Minha empresa", hint: "Nome, CNPJ, fuso horário, multa e juros por atraso" },
  { href: "/equipe", title: "Equipe", hint: "Adicionar pessoas e definir o que cada uma pode fazer" },
  { href: "/assinatura", title: "Plano", hint: "Seu plano, teste grátis e mensalidades", phoneOnly: true },
  { href: "/planos", title: "O que o RecebeFácil faz", hint: "Página com os planos e as perguntas frequentes, boa para mostrar a outras pessoas" },
  { href: "/ajuda", title: "Ajuda", hint: "Perguntas frequentes e fale com o suporte" },
];

const PLATFORM_LINK = { href: "/plataforma", title: "Plataforma", hint: "Credenciais do Asaas, taxa e planos (só o dono vê)" };
const STATUS_LINK = { href: "/status", title: "Status do sistema", hint: "Checklist de conexões: banco, Asaas, e-mail, WhatsApp (só o dono vê)" };

export default async function MaisPage() {
  const session = await requireSession();
  const owner = isPlatformOwner(session);
  const categories = await session.db.select({ category: catalogItems.category }).from(catalogItems).where(eq(catalogItems.organizationId, session.org.id));
  const hasRealEstate = categories.some((item) => isRealEstate(item.category));
  const visible = LINKS.filter((link) => !("realEstateOnly" in link) || hasRealEstate);
  const links: ((typeof LINKS)[number] | typeof PLATFORM_LINK)[] = owner ? [...visible, PLATFORM_LINK, STATUS_LINK] : visible;
  return (
    <div>
      <Title hint="Atalhos, ajustes, plano e suporte da sua conta.">Mais</Title>
      <nav className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-sm" aria-label="Mais">
        {links.map((link) => (
          <Link key={link.href} href={link.href} className={`items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50 ${"phoneOnly" in link ? "flex md:hidden" : "flex"}`}>
            <span className="min-w-0">
              <span className="block font-semibold text-slate-900">{link.title}</span>
              <span className="block text-[13px] text-slate-500">{link.hint}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
