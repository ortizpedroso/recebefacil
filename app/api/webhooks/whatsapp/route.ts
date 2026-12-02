import { getDb } from "@/lib/db";
import { handleWhatsAppWebhook, verifyWhatsAppWebhook } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// A Meta confirma o endereço com um GET (hub.challenge) antes de começar a mandar os status.
export async function GET(request: Request) {
  return verifyWhatsAppWebhook(request, { db: await getDb() });
}

export async function POST(request: Request) {
  return handleWhatsAppWebhook(request, { db: await getDb(), now: new Date() });
}
