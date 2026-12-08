import { MessageCircle } from "lucide-react";
import { CONTACT_WHATSAPP } from "@/lib/contact";

// Botão único de WhatsApp. O número fica só no link, não aparece na tela.
export function WhatsAppButton({ label = "Falar no WhatsApp", className = "" }: { label?: string; className?: string }) {
  return (
    <a
      href={CONTACT_WHATSAPP}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${className}`}
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      {label}
    </a>
  );
}
