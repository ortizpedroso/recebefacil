import { isOwnerEmail } from "./auth";

export type OwnerView = {
  publicDemo: boolean;
  viewerEmail: string;
};

// Só o dono da plataforma vê as credenciais. A conta com e-mail da lista só nasce com PLATFORM_OWNER_CODE (veja ownerCodeOk).
export function isPlatformOwner(viewer: OwnerView, env: Record<string, string | undefined> = process.env): boolean {
  if (viewer.publicDemo || !viewer.viewerEmail) return false;
  return isOwnerEmail(viewer.viewerEmail, env);
}
