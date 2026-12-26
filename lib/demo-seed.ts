import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createUser, hashPassword } from "./auth";
import type { DB } from "./db";
import { registerPayment } from "./ledger";
import { decideAffiliation, requestAffiliation } from "./marketplace-db";
import { cents } from "./money";
import { submitBuyerForm } from "./pay-buyer";
import { parsePhoto, saveCatalogPhotos } from "./photos";
import {
  affiliateCommissions, affiliateLinks, catalogImages, catalogItems, charges,
  financialEntries, memberContents, sales, memberModules, organizations, payments, subscriptions, users,
} from "./schema";
import { ensureOrganization, insertCatalog, updateCatalog, viewerKeyOf } from "./tenant";

// Demonstração comercial idempotente (26/12/2026): 30 produtos com textos
// reais, imagens reais de uso livre buscadas na hora (LoremFlickr/Picsum,
// fotos públicas gratuitas), 3 infoprodutos para baixar, vitrine/afiliado e
// duas compras simuladas (com e sem afiliado) sem dinheiro real e sem chamar
// o Asaas. Rodar de novo atualiza os mesmos SKUs DEMO-* e não duplica vendas.

type DemoProduct = {
  name: string; description: string; category: string; priceCents: number;
  format: "fisico" | "digital" | "servico"; keyword: string;
  showcase?: boolean; commissionBp?: number; download?: string;
};

export const DEMO_PRODUCTS: DemoProduct[] = [
  { name: "Planilha de fluxo de caixa para pequenos negócios", description: "Modelo pronto para controlar entradas, saídas, contas a pagar e a receber, com painel mensal e instruções passo a passo para baixar e usar hoje.", category: "Educação", priceCents: 4700, format: "digital", keyword: "spreadsheet,finance", showcase: true, commissionBp: 5000, download: "planilha-fluxo-caixa.txt" },
  { name: "Guia prático de vendas pelo WhatsApp", description: "Roteiros de abordagem, recuperação de carrinho e pós-venda para vender pelo WhatsApp sem parecer insistente, em material direto para baixar.", category: "Marketing", priceCents: 6700, format: "digital", keyword: "whatsapp,smartphone,sales", showcase: true, commissionBp: 6000, download: "guia-vendas-whatsapp.txt" },
  { name: "Checklist de abertura de empresa sem dor de cabeça", description: "Lista completa do que conferir antes de abrir o CNPJ: CNAE, regime tributário, conta PJ, nota fiscal, endereço e primeiros documentos.", category: "Negócios", priceCents: 3700, format: "digital", keyword: "business,documents,office", showcase: true, commissionBp: 4000, download: "checklist-abertura-empresa.txt" },
  { name: "Curso de fotografia com celular", description: "Aulas curtas de luz, composição e edição no próprio celular para fotos de produto que vendem mais nas redes sociais.", category: "Educação", priceCents: 19700, format: "digital", keyword: "photography,smartphone", showcase: true, commissionBp: 5000 },
  { name: "E-book Receitas rápidas para a semana", description: "Cinquenta receitas práticas com lista de compras organizada para cozinhar bem sem passar horas na cozinha.", category: "Culinária", priceCents: 2900, format: "digital", keyword: "cooking,food", showcase: true, commissionBp: 6000 },
  { name: "Treino em casa sem equipamentos — 8 semanas", description: "Programa progressivo de força e condicionamento usando só o peso do corpo, com calendário e vídeos de execução.", category: "Saúde", priceCents: 9700, format: "digital", keyword: "fitness,home,workout", showcase: true, commissionBp: 5000 },
  { name: "Kit de modelos de contrato para prestadores", description: "Modelos editáveis de proposta, contrato de prestação de serviço e termo de entrega para profissionais autônomos.", category: "Negócios", priceCents: 8700, format: "digital", keyword: "contract,documents", showcase: true, commissionBp: 4000 },
  { name: "Curso de inglês para atendimento ao cliente", description: "Frases, áudios e situações reais para atender clientes em inglês com segurança, do primeiro contato ao fechamento.", category: "Educação", priceCents: 24700, format: "digital", keyword: "english,learning", showcase: true, commissionBp: 4500 },
  { name: "Pack de artes para redes sociais", description: "Cem artes editáveis para Instagram e WhatsApp, com calendário de postagens para lojas e prestadores de serviço.", category: "Marketing", priceCents: 5700, format: "digital", keyword: "social,media,design", showcase: true, commissionBp: 6000 },
  { name: "Mentoria de precificação para infoprodutores", description: "Encontro ao vivo para revisar preço, taxa, comissão de afiliado e margem do seu produto digital com números na mesa.", category: "Consultoria", priceCents: 49700, format: "servico", keyword: "mentoring,business", showcase: true, commissionBp: 3000 },
  { name: "Camiseta básica de algodão premium", description: "Camiseta de algodão penteado com caimento reto, gola reforçada e tecido que não deforma nas primeiras lavagens.", category: "Moda", priceCents: 7990, format: "fisico", keyword: "tshirt,clothing", showcase: true, commissionBp: 2000 },
  { name: "Garrafa térmica inox 750 ml", description: "Garrafa de aço inox com parede dupla que mantém a bebida gelada por até 24 horas e quente por até 12 horas.", category: "Casa", priceCents: 11990, format: "fisico", keyword: "bottle,steel", showcase: true, commissionBp: 2500 },
  { name: "Fone de ouvido Bluetooth com estojo", description: "Fone sem fio com cancelamento de ruído, microfone para chamadas e estojo com carga para o dia inteiro.", category: "Eletrônicos", priceCents: 24990, format: "fisico", keyword: "headphones,bluetooth", showcase: true, commissionBp: 1500 },
  { name: "Mochila urbana antifurto", description: "Mochila com compartimento para notebook de 15 polegadas, bolso oculto e tecido repelente à água para o dia a dia.", category: "Moda", priceCents: 28990, format: "fisico", keyword: "backpack,urban", showcase: true, commissionBp: 2000 },
  { name: "Kit skincare vitamina C", description: "Sérum, hidratante e protetor solar em rotina simples de manhã e noite para todos os tipos de pele.", category: "Beleza", priceCents: 15990, format: "fisico", keyword: "skincare,cosmetics", showcase: true, commissionBp: 3000 },
  { name: "Café especial torrado 500 g", description: "Grãos selecionados de torra média, notas de chocolate e caramelo, moído na hora do envio para preservar o aroma.", category: "Alimentos", priceCents: 5490, format: "fisico", keyword: "coffee,beans", showcase: true, commissionBp: 2000 },
  { name: "Luminária de mesa articulada", description: "Luminária com braço ajustável, três temperaturas de luz e base estável para mesa de estudo ou escritório.", category: "Casa", priceCents: 13990, format: "fisico", keyword: "lamp,desk", showcase: false },
  { name: "Teclado mecânico compacto", description: "Teclado mecânico 75% com switches silenciosos, conexão USB-C e Bluetooth e keycaps em português.", category: "Eletrônicos", priceCents: 34990, format: "fisico", keyword: "keyboard,computer", showcase: true, commissionBp: 1500 },
  { name: "Tênis de corrida leve", description: "Tênis com cabedal respirável e amortecimento responsivo para treinos diários de corrida e caminhada.", category: "Esporte", priceCents: 39990, format: "fisico", keyword: "running,shoes", showcase: true, commissionBp: 1800 },
  { name: "Vela aromática artesanal", description: "Vela de cera vegetal com fragrância de baunilha e madeira, pavio de algodão e queima limpa por até 40 horas.", category: "Casa", priceCents: 4990, format: "fisico", keyword: "candle,aroma", showcase: false },
  { name: "Limpeza residencial completa", description: "Limpeza detalhada de casa ou apartamento com equipe treinada, produtos incluídos e checklist de conferência.", category: "Serviços locais", priceCents: 22000, format: "servico", keyword: "cleaning,home", showcase: false },
  { name: "Instalação de ar-condicionado split", description: "Instalação completa com suporte, tubulação básica e teste de funcionamento, feita por técnico credenciado.", category: "Serviços locais", priceCents: 65000, format: "servico", keyword: "air,conditioner,installation", showcase: false },
  { name: "Consultoria de marketing digital — sessão única", description: "Sessão de diagnóstico do seu funil de vendas com plano de ação de 30 dias para anúncios, página e WhatsApp.", category: "Consultoria", priceCents: 35000, format: "servico", keyword: "marketing,consulting", showcase: true, commissionBp: 2500 },
  { name: "Design de logotipo e identidade visual", description: "Criação de logotipo, paleta de cores e manual rápido de uso para sua marca nascer profissional.", category: "Design", priceCents: 89000, format: "servico", keyword: "logo,design,branding", showcase: true, commissionBp: 2000 },
  { name: "Aula particular de matemática online", description: "Aula ao vivo de uma hora com exercícios resolvidos e material de revisão para ensino médio e vestibular.", category: "Educação", priceCents: 9000, format: "servico", keyword: "math,teacher,online", showcase: false },
  { name: "Personal trainer online — plano mensal", description: "Treinos personalizados, ajuste semanal e acompanhamento pelo WhatsApp para evoluir com segurança.", category: "Saúde", priceCents: 29900, format: "servico", keyword: "personal,trainer,gym", showcase: true, commissionBp: 3000 },
  { name: "Revisão de currículo e LinkedIn", description: "Revisão completa do currículo e do perfil profissional com sugestões práticas para passar nos filtros de seleção.", category: "Carreira", priceCents: 12900, format: "servico", keyword: "resume,career", showcase: false },
  { name: "Fotografia de produtos para e-commerce", description: "Sessão fotográfica de até 20 produtos com fundo branco e fotos de uso para loja virtual e redes sociais.", category: "Fotografia", priceCents: 75000, format: "servico", keyword: "product,photography,studio", showcase: false },
  { name: "Bicicleta urbana seminova revisada", description: "Bicicleta aro 29 revisada, freios e marchas regulados, pronta para uso diário na cidade. Retirada no local.", category: "Usados", priceCents: 120000, format: "fisico", keyword: "bicycle,city", showcase: false },
  { name: "Assinatura clube do livro digital", description: "Um livro digital selecionado por mês, com guia de leitura e encontro online para discutir a obra.", category: "Educação", priceCents: 3990, format: "digital", keyword: "books,reading", showcase: true, commissionBp: 3500 },
];

async function ensureDemoAccount(db: DB, input: { email: string; name: string; tradeName: string; document: string; walletId: string }) {
  const password = randomBytes(15).toString("base64url");
  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${input.email}`);
  let userId: string;
  if (existing) {
    userId = existing.id;
    await db.update(users).set({ passwordHash: await hashPassword(password), emailVerifiedAt: new Date().toISOString() }).where(eq(users.id, userId));
  } else {
    userId = (await createUser(db, { name: input.name, email: input.email, password, verified: true })).id;
  }
  const org = await ensureOrganization(db, viewerKeyOf(userId), input.name, input.email);
  if (!org) throw new Error("Organização demo indisponível.");
  const [updated] = await db.update(organizations).set({
    tradeName: input.tradeName, legalName: `${input.tradeName} Demonstração Ltda`,
    document: input.document, email: input.email, phone: "(11) 4000-0000",
    address: "Av. Paulista, 1000, São Paulo - SP", asaasWalletId: input.walletId,
    marketplaceStatus: "ativo",
  }).where(eq(organizations.id, org.id)).returning();
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.organizationId, org.id));
  if (!sub) {
    await db.insert(subscriptions).values({
      id: randomUUID(), organizationId: org.id, planCode: "integrado", status: "ativa",
      trialEndsOn: "2027-12-31", periodEndsOn: "2027-12-31",
    });
  } else {
    await db.update(subscriptions).set({ status: "ativa", periodEndsOn: "2027-12-31" }).where(eq(subscriptions.id, sub.id));
  }
  return { org: updated, email: input.email, password };
}

async function fetchFreeImage(keyword: string, seed: string, fetchImpl: typeof fetch): Promise<Uint8Array | null> {
  const urls = [
    `https://loremflickr.com/900/650/${encodeURIComponent(keyword)}?lock=${seed}`,
    `https://picsum.photos/seed/recebefacil-${seed}/900/650`,
  ];
  for (const url of urls) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000), redirect: "follow" });
      if (!response.ok) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      parsePhoto(bytes);
      return bytes;
    } catch { /* tenta a próxima fonte gratuita */ }
  }
  return null;
}

export type DemoSeedResult = {
  merchant: { email: string; password: string; organizationId: string };
  affiliate: { email: string; password: string; organizationId: string };
  products: number; showcase: number; downloads: number; images: number; imageFailures: number;
  affiliateLinks: number;
  simulations: { label: string; product: string; grossCents: number; merchantNetCents: number; commissionCents: number; alreadyExisted: boolean }[];
};

export async function seedDemoCatalog(db: DB, deps: {
  fetch?: typeof fetch; origin?: string; today?: string;
  fetchImage?: (keyword: string, seed: string) => Promise<Uint8Array | null>;
} = {}): Promise<DemoSeedResult> {
  const origin = (deps.origin ?? process.env.APP_ORIGIN ?? "https://recebefacil.inovesw.com.br").replace(/\/$/, "");
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const merchant = await ensureDemoAccount(db, {
    email: "loja.demo@recebefacil.inovesw.com.br", name: "Loja Demonstração",
    tradeName: "Loja Demonstração RecebeFácil", document: "12.345.678/0001-90", walletId: "demo-carteira-lojista",
  });
  const affiliate = await ensureDemoAccount(db, {
    email: "afiliado.demo@recebefacil.inovesw.com.br", name: "Afiliado Demonstração",
    tradeName: "Afiliado Demonstração", document: "98.765.432/0001-10", walletId: "demo-carteira-afiliado",
  });

  const itemIds: string[] = [];
  let images = 0; let imageFailures = 0;
  for (const [index, product] of DEMO_PRODUCTS.entries()) {
    const sku = `DEMO-${String(index + 1).padStart(2, "0")}`;
    const input = {
      kind: product.format === "servico" ? "servico" as const : "produto" as const,
      name: product.name, description: product.description, category: product.category, sku,
      priceCents: cents(product.priceCents), format: product.format,
      maxInstallments: product.priceCents >= 20000 ? 12 : 3,
      guaranteeDays: 7,
      digitalDeliveryUrl: product.download ? `${origin}/demo/${product.download}` : "",
      digitalDeliveryText: product.download ? "Baixe o material pelo link acima. Guarde este acesso: ele é seu." : "",
      thankYouText: "Obrigado pela compra! Qualquer dúvida, fale com a loja pelo suporte.",
      showcaseEnabled: Boolean(product.showcase),
      affiliateCommissionBp: product.commissionBp ?? 0,
      affiliateApproval: "automatica",
      ownershipDeclared: true, showcaseTermsAccepted: true,
      stockQuantity: product.format === "fisico" ? 25 : null,
    };
    const [existing] = await db.select().from(catalogItems)
      .where(and(eq(catalogItems.organizationId, merchant.org.id), eq(catalogItems.sku, sku)));
    const itemId = existing ? (await updateCatalog(db, merchant.org.id, existing.id, input), existing.id)
      : await insertCatalog(db, merchant.org.id, input);
    itemIds.push(itemId);

    const [hasImage] = await db.select({ id: catalogImages.id }).from(catalogImages)
      .where(and(eq(catalogImages.organizationId, merchant.org.id), eq(catalogImages.catalogItemId, itemId))).limit(1);
    if (!hasImage) {
      const bytes = deps.fetchImage
        ? await deps.fetchImage(product.keyword, sku)
        : await fetchFreeImage(product.keyword, String(index + 1), deps.fetch ?? fetch);
      if (bytes) {
        await saveCatalogPhotos(db, merchant.org.id, itemId, [parsePhoto(bytes)], { replace: true });
        images++;
      } else imageFailures++;
    } else images++;

    if (product.download) {
      const [module] = await db.select().from(memberModules)
        .where(and(eq(memberModules.organizationId, merchant.org.id), eq(memberModules.catalogItemId, itemId)));
      const moduleId = module?.id ?? randomUUID();
      if (!module) {
        await db.insert(memberModules).values({
          id: moduleId, organizationId: merchant.org.id, catalogItemId: itemId,
          title: "Material para baixar", sortOrder: 0, active: true, releaseAfterDays: 0,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        });
      }
      const [content] = await db.select().from(memberContents)
        .where(and(eq(memberContents.organizationId, merchant.org.id), eq(memberContents.catalogItemId, itemId)));
      if (!content) {
        await db.insert(memberContents).values({
          id: randomUUID(), organizationId: merchant.org.id, catalogItemId: itemId, moduleId,
          kind: "link", title: `Baixar: ${product.name}`, url: `${origin}/demo/${product.download}`,
          text: "Material de demonstração em texto, pronto para baixar.", sortOrder: 0, active: true,
          releaseAfterDays: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  let links = 0;
  const affiliateCodeByItem = new Map<string, string>();
  for (const [index, product] of DEMO_PRODUCTS.entries()) {
    if (!product.showcase) continue;
    const itemId = itemIds[index];
    const [existing] = await db.select().from(affiliateLinks)
      .where(and(eq(affiliateLinks.catalogItemId, itemId), eq(affiliateLinks.affiliateOrganizationId, affiliate.org.id)));
    if (existing?.status === "aprovada") { affiliateCodeByItem.set(itemId, existing.code); links++; continue; }
    if (existing) {
      await decideAffiliation(db, merchant.org.id, existing.id, true);
      affiliateCodeByItem.set(itemId, existing.code); links++; continue;
    }
    const link = await requestAffiliation(db, affiliate.org, itemId);
    if (link.status !== "aprovada") await decideAffiliation(db, merchant.org.id, link.id, true);
    affiliateCodeByItem.set(itemId, link.code); links++;
  }

  const simulations: DemoSeedResult["simulations"] = [];
  const simulate = async (label: string, itemIndex: number, withAffiliate: boolean) => {
    const product = DEMO_PRODUCTS[itemIndex];
    const itemId = itemIds[itemIndex];
    const paymentKey = withAffiliate ? "demo-sim-com-afiliado" : "demo-sim-sem-afiliado";
    const [existingPayment] = await db.select().from(payments)
      .where(and(eq(payments.organizationId, merchant.org.id), eq(payments.idempotencyKey, `asaas:${paymentKey}`)));
    if (existingPayment) {
      const [entry] = await db.select().from(financialEntries)
        .where(and(eq(financialEntries.organizationId, merchant.org.id), eq(financialEntries.paymentId, existingPayment.id)));
      const [commission] = await db.select().from(affiliateCommissions)
        .where(eq(affiliateCommissions.paymentId, existingPayment.id));
      simulations.push({
        label, product: product.name, grossCents: entry?.grossCents ?? product.priceCents,
        merchantNetCents: entry?.netCents ?? 0, commissionCents: commission?.commissionCents ?? 0, alreadyExisted: true,
      });
      return;
    }
    const bought = await submitBuyerForm(db, {
      nome: withAffiliate ? "Compradora pelo Afiliado" : "Comprador Direto",
      email: withAffiliate ? "compradora.afiliado@exemplo.com" : "comprador.direto@exemplo.com",
      whatsapp: "(11) 98877-1020",
      document: withAffiliate ? "390.533.447-05" : "529.982.247-25",
      catalogItemId: itemId,
      affiliateCode: withAffiliate ? affiliateCodeByItem.get(itemId) : undefined,
    }, { ip: null, now: new Date(`${today}T12:00:00Z`) });
    if (!bought.ok) throw new Error(`Simulação ${label} falhou: ${bought.error}`);
    const saleRows = await db.select().from(sales).where(eq(sales.organizationId, merchant.org.id));
    const sale = saleRows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const rows = await db.select().from(charges).where(eq(charges.organizationId, merchant.org.id));
    const charge = rows.find((r) => r.saleId === sale?.id && r.paidCents === 0);
    if (!charge) throw new Error(`Simulação ${label}: cobrança não encontrada.`);
    const paymentId = await registerPayment(db, merchant.org.id, {
      chargeId: charge.id, amountCents: cents(product.priceCents), feeCents: cents(0),
      paidOn: today, method: "Pix", note: "Compra simulada de demonstração, sem dinheiro real.",
      idempotencyKey: `asaas:${paymentKey}`,
    });
    const [entry] = await db.select().from(financialEntries)
      .where(and(eq(financialEntries.organizationId, merchant.org.id), eq(financialEntries.paymentId, paymentId)));
    const [commission] = await db.select().from(affiliateCommissions)
      .where(eq(affiliateCommissions.paymentId, paymentId));
    simulations.push({
      label, product: product.name, grossCents: product.priceCents,
      merchantNetCents: entry?.netCents ?? 0, commissionCents: commission?.commissionCents ?? 0, alreadyExisted: false,
    });
  };
  await simulate("sem afiliado", 0, false);
  await simulate("com afiliado", 1, true);

  return {
    merchant: { email: merchant.email, password: merchant.password, organizationId: merchant.org.id },
    affiliate: { email: affiliate.email, password: affiliate.password, organizationId: affiliate.org.id },
    products: DEMO_PRODUCTS.length,
    showcase: DEMO_PRODUCTS.filter((p) => p.showcase).length,
    downloads: DEMO_PRODUCTS.filter((p) => p.download).length,
    images, imageFailures, affiliateLinks: links, simulations,
  };
}
