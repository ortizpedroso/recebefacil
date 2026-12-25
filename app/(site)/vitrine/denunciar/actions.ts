"use server";

import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { createContentReport } from "@/lib/marketplace-db";
import { allowAttempt, FORM_LIMIT } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

export async function submitReportAction(formData: FormData) {
  try {
    const ip = await clientIp();
    if (ip && !(await allowAttempt(await getDb(), `denuncia:${ip}`, FORM_LIMIT))) {
      return { ok: false as const, error: "Limite de envios atingido. Tente mais tarde." };
    }
    const report = await createContentReport(await getDb(), {
      catalogItemId: String(formData.get("item") || ""),
      reporterName: String(formData.get("name") || ""),
      reporterEmail: String(formData.get("email") || ""),
      originalWork: String(formData.get("originalWork") || ""),
      evidence: String(formData.get("evidence") || ""),
      goodFaith: formData.get("goodFaith") === "sim",
    });
    return { ok: true as const, protocol: report.protocol };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false as const, error: error.message };
    console.error(error);
    return { ok: false as const, error: "Não foi possível registrar a denúncia agora." };
  }
}
