import { NextResponse } from "next/server";
import { currentMonth, entryLabel, isMonth, platformEntriesOf } from "@/lib/platform-revenue";
import { isPlatformOwner } from "@/lib/platform-owner";
import { requireSession } from "@/lib/session";

const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;

export async function GET(request: Request) {
  const session = await requireSession();
  if (!isPlatformOwner(session)) return new NextResponse("Não encontrado.", { status: 404 });
  const requested = new URL(request.url).searchParams.get("mes") ?? undefined;
  const month = isMonth(requested) ? requested : currentMonth();
  const entries = await platformEntriesOf(session.db, month);
  const csv = [
    "data,tipo,empresa,cliente_pagou_centavos,taxa_asaas_centavos,repasse_lojista_centavos,plataforma_centavos,pagamento_asaas",
    ...entries.map((entry) =>
      [entry.occurredOn, entryLabel(entry), quoted(entry.company), entry.grossCents, entry.asaasFeeCents, entry.merchantCents, entry.platformCents, entry.asaasPaymentId].join(","),
    ),
  ].join("\n");
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename=plataforma-${month}.csv` },
  });
}
