// Templates oficiais de WhatsApp preparados para submissão à Meta (fase 4 do
// plano de 23/12/2026). Nada aqui envia mensagem: é o cadastro pronto para o
// dono submeter no Gerenciador do WhatsApp depois de verificar a empresa e o
// número. Regras da Meta respeitadas: nome minúsculo com _, categoria certa,
// variáveis {{1}}..{{n}} em ordem, marketing sempre com saída fácil (PARAR),
// utilidade sem promoção. O lojista vende com a marca dele: {{loja}} entra como
// variável, nunca texto fixo da plataforma.

export type MetaTemplateCategory = "MARKETING" | "UTILITY" | "AUTHENTICATION";

export type MetaTemplate = {
  name: string;
  category: MetaTemplateCategory;
  language: "pt_BR";
  purpose: string;
  body: string;
  variables: string[];
  example: string[];
  footer?: string;
  buttons?: { type: "URL" | "QUICK_REPLY"; text: string; url?: string }[];
};

export const META_TEMPLATES: MetaTemplate[] = [
  {
    name: "recuperacao_carrinho",
    category: "MARKETING",
    language: "pt_BR",
    purpose: "Recuperação de carrinho/checkout abandonado (3h e 24h, com crédito de marketing).",
    body: "Olá, {{1}}! Você deixou {{2}} esperando na {{3}}. Quer concluir agora? O link continua válido: {{4}}",
    variables: ["nome do comprador", "produto", "loja", "link do checkout"],
    example: ["Ana", "Curso de confeitaria", "Loja da Ana", "https://loja.exemplo.com/pagar/abc"],
    footer: "Responda PARAR para não receber mais mensagens.",
    buttons: [{ type: "QUICK_REPLY", text: "Parar mensagens" }],
  },
  {
    name: "confirmacao_pagamento",
    category: "UTILITY",
    language: "pt_BR",
    purpose: "Confirmação de pagamento aprovado ao comprador.",
    body: "Olá, {{1}}! Pagamento confirmado na {{2}}: {{3}} no valor de {{4}}. Obrigado pela compra!",
    variables: ["nome do comprador", "loja", "produto", "valor"],
    example: ["Ana", "Loja da Ana", "Curso de confeitaria", "R$ 97,00"],
  },
  {
    name: "aviso_entrega_acesso",
    category: "UTILITY",
    language: "pt_BR",
    purpose: "Entrega digital / liberação de acesso após o pagamento.",
    body: "Olá, {{1}}! Seu acesso a {{2}} já está liberado na {{3}}. Entre aqui: {{4}}",
    variables: ["nome do comprador", "produto", "loja", "link de acesso"],
    example: ["Ana", "Curso de confeitaria", "Loja da Ana", "https://loja.exemplo.com/membros"],
  },
  {
    name: "lembrete_vencimento",
    category: "UTILITY",
    language: "pt_BR",
    purpose: "Lembrete de cobrança a vencer/vencida (régua do lojista).",
    body: "Olá, {{1}}! Passando para lembrar: {{2}} da {{3}} vence em {{4}}, no valor de {{5}}. Pague aqui: {{6}}",
    variables: ["nome do cliente", "descrição da cobrança", "loja", "data de vencimento", "valor", "link de pagamento"],
    example: ["Ana", "Mensalidade de janeiro", "Loja da Ana", "10/01/2027", "R$ 49,90", "https://loja.exemplo.com/pagar/abc"],
    footer: "Responda PARAR para não receber mais lembretes.",
  },
  {
    name: "suporte_atendimento",
    category: "UTILITY",
    language: "pt_BR",
    purpose: "Abertura/retomada de atendimento com o cliente.",
    body: "Olá, {{1}}! Aqui é da {{2}}. Recebemos sua mensagem e já estamos cuidando dela. Se preferir, responda por aqui mesmo.",
    variables: ["nome do cliente", "loja"],
    example: ["Ana", "Loja da Ana"],
  },
];

// Validação local antes de submeter: pega nome fora do padrão, variável fora de
// ordem/faltando exemplo e marketing sem opt-out, sem gastar uma recusa da Meta.
export function validateMetaTemplate(template: MetaTemplate): string[] {
  const problems: string[] = [];
  if (!/^[a-z0-9_]{1,512}$/.test(template.name)) problems.push("nome fora do padrão da Meta (minúsculas, números e _)");
  const found = [...template.body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]));
  const expected = template.variables.map((_, index) => index + 1);
  if (JSON.stringify(found) !== JSON.stringify(expected)) problems.push("variáveis do corpo fora de ordem ou sem descrição");
  if (template.example.length !== template.variables.length) problems.push("exemplo precisa ter um valor por variável");
  if (template.example.some((value) => !value.trim())) problems.push("exemplo com valor vazio");
  if (template.category === "MARKETING" && !/PARAR/i.test(`${template.body} ${template.footer ?? ""}`)) {
    problems.push("marketing sem opt-out (PARAR)");
  }
  if (template.body.length > 1024) problems.push("corpo acima de 1024 caracteres");
  return problems;
}

export function validateMetaTemplates(templates: MetaTemplate[] = META_TEMPLATES): Record<string, string[]> {
  return Object.fromEntries(templates.map((template) => [template.name, validateMetaTemplate(template)]));
}
