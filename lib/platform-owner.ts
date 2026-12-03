import { isOwnerEmail } from "./auth";

export type OwnerView = {
  publicDemo: boolean;
  viewerEmail: string;
  emailVerified: boolean;
};

// Só o dono da plataforma vê as credenciais: e-mail da lista e confirmado. Quem cadastrasse o e-mail do dono antes dele não
// consegue confirmá-lo, porque o link chega na caixa do dono. A primeira conta, antes de haver SMTP, confirma pelo código.
export function isPlatformOwner(viewer: OwnerView, env: Record<string, string | undefined> = process.env): boolean {
  if (viewer.publicDemo || !viewer.viewerEmail || !viewer.emailVerified) return false;
  return isOwnerEmail(viewer.viewerEmail, env);
}
