import { whatsAppHref } from "@/lib/dates";

// Canal oficial de contato do RecebeFácil. Termos, privacidade, Ajuda e rodapé leem daqui.
export const CONTACT_EMAIL = "contato@recebefacil.inovesw.com.br";
const CONTACT_PHONE = "(95) 99116-1058";
export const CONTACT_MAILTO = `mailto:${CONTACT_EMAIL}`;
export const CONTACT_WHATSAPP = whatsAppHref(CONTACT_PHONE, "Olá! Vim pelo RecebeFácil e preciso de ajuda.");
export const COMPANY_CNPJ = "46.634.095/0001-04";
