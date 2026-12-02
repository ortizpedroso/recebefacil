export const roles = ["administrador", "financeiro", "vendedor", "operador"] as const;
export type Role = (typeof roles)[number];

export const permissions = [
  "clientes.gravar",
  "catalogo.gravar",
  "vendas.criar",
  "recibos.criar",
  "vendas.cancelar",
  "vendas.editar",
  "vendas.excluir",
  "pagamentos.registrar",
  "pagamentos.estornar",
  "contratos.alterar",
  "recorrencias.alterar",
  "equipe.convidar",
  "empresa.gravar",
  "assinatura.gerir",
  "fiscal.emitir",
  "estoque.ajustar",
  "mensagens.enviar",
  "cobrancas.contatar",
  "cobrancas.gravar",
  "suporte.abrir",
  "relatorios.ler",
  "demo.resetar",
  "saque.solicitar",
  "clientes.dados",
] as const;

export type Permission = (typeof permissions)[number];

const grants: Record<Role, readonly Permission[] | "*"> = {
  administrador: "*",
  financeiro: ["pagamentos.registrar", "pagamentos.estornar", "relatorios.ler", "fiscal.emitir", "contratos.alterar", "recorrencias.alterar", "suporte.abrir", "assinatura.gerir", "cobrancas.contatar", "cobrancas.gravar"],
  vendedor: ["clientes.gravar", "vendas.criar", "recibos.criar", "vendas.cancelar", "vendas.editar", "vendas.excluir", "catalogo.gravar", "mensagens.enviar", "suporte.abrir", "estoque.ajustar", "cobrancas.contatar"],
  operador: ["pagamentos.registrar", "mensagens.enviar", "suporte.abrir", "relatorios.ler", "cobrancas.contatar"],
};

// Na demonstração pública todo visitante anônimo é administrador da mesma empresa. Estas ações mudam o que o cliente final vê no link de pagamento ou falam com gente de fora.
const blockedInDemo: readonly Permission[] = ["clientes.dados", "saque.solicitar", "empresa.gravar", "equipe.convidar", "assinatura.gerir", "fiscal.emitir", "mensagens.enviar", "suporte.abrir"];

export function allowedInDemo(permission: Permission) {
  return !blockedInDemo.includes(permission);
}

export function isRole(value: string): value is Role {
  return (roles as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission) {
  const allowed = grants[role];
  return allowed === "*" || allowed.includes(permission);
}

// Tudo o que um papel concede, na ordem de acesso: "*" vira a lista completa de permissões.
// Usado para impedir que alguém conceda um papel (ou extra) cujas permissões não possui.
export function roleGrants(role: Role): readonly Permission[] {
  const allowed = grants[role];
  return allowed === "*" ? permissions : allowed;
}

// Permissões que o administrador pode dar a uma pessoa além do papel: todas, cada uma com rótulo em português.
// Só valores desta lista são aceitos ao salvar. Dar "equipe.convidar" ou "assinatura.gerir" equivale a subir de papel,
// por isso a tela exige escolha explícita e a ação continua restrita a quem tem "equipe.convidar".
export const grantablePermissions = [
  { value: "clientes.gravar", label: "Cadastrar e editar clientes" },
  { value: "catalogo.gravar", label: "Cadastrar e editar produtos" },
  { value: "vendas.criar", label: "Criar vendas" },
  { value: "recibos.criar", label: "Fazer recibo" },
  { value: "vendas.cancelar", label: "Cancelar vendas" },
  { value: "vendas.editar", label: "Editar vendas" },
  { value: "vendas.excluir", label: "Excluir vendas" },
  { value: "pagamentos.registrar", label: "Registrar pagamentos" },
  { value: "pagamentos.estornar", label: "Estornar pagamentos" },
  { value: "contratos.alterar", label: "Alterar contratos" },
  { value: "recorrencias.alterar", label: "Alterar recorrências" },
  { value: "equipe.convidar", label: "Gerenciar equipe" },
  { value: "empresa.gravar", label: "Editar dados da empresa" },
  { value: "assinatura.gerir", label: "Gerenciar assinatura" },
  { value: "fiscal.emitir", label: "Emitir nota fiscal" },
  { value: "estoque.ajustar", label: "Ajustar estoque" },
  { value: "mensagens.enviar", label: "Enviar mensagens" },
  { value: "cobrancas.contatar", label: "Cobrar clientes" },
  { value: "cobrancas.gravar", label: "Criar cobranças" },
  { value: "suporte.abrir", label: "Abrir suporte" },
  { value: "relatorios.ler", label: "Ver relatórios" },
  { value: "demo.resetar", label: "Resetar demonstração" },
  { value: "saque.solicitar", label: "Solicitar saque" },
  { value: "clientes.dados", label: "Ver dados dos clientes" },
] as const satisfies readonly { value: Permission; label: string }[];
export function isGrantable(value: string): value is Permission {
  return grantablePermissions.some((item) => item.value === value);
}

// Lê a lista de extras gravada no membro. Qualquer coisa fora de uma lista de textos vira lista vazia.
export function parsePermissions(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((item): item is string => typeof item === "string"))];
  } catch {
    return [];
  }
}

export function canMember(member: { role: string; permissions?: string | null }, permission: Permission) {
  return (isRole(member.role) && can(member.role, permission)) || parsePermissions(member.permissions).includes(permission);
}

export function roleLabel(role: Role) {
  if (role === "administrador") return "Administrador";
  if (role === "financeiro") return "Financeiro";
  if (role === "vendedor") return "Vendedor";
  return "Operador";
}
