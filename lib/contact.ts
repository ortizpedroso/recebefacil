import { whatsAppHref } from "@/lib/dates";

// Canal oficial de contato do RecebeFácil. Termos, privacidade, Ajuda e rodapé leem daqui.
export const CONTACT_EMAIL = "contato@recebefacil.inovesw.com.br";
export const CONTACT_PHONE = "(95) 99116-1058";
export const CONTACT_MAILTO = `mailto:${CONTACT_EMAIL}`;
export const CONTACT_WHATSAPP = whatsAppHref(CONTACT_PHONE, "Olá! Vim pelo RecebeFácil e preciso de ajuda.");
