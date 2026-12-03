// Agendador da VPS. Usa a imagem do app e chama as rotas de cron pela rede interna do Docker.
import { createHmac } from "node:crypto";

const base = process.env.CRON_TARGET ?? "http://app:3000";
const secret = process.env.RECEBEFACIL_SECRET ?? "";
if (secret.length < 32) throw new Error("RECEBEFACIL_SECRET ausente ou curto.");
const headers = { "x-cron-secret": createHmac("sha256", secret).update("cron:asaas").digest("hex") };
const reminderHour = Number(process.env.REMINDER_HOUR_BRT ?? 9);

async function call(path) {
  try {
    const response = await fetch(base + path, { method: "POST", headers });
    console.log(new Date().toISOString(), path, response.status, (await response.text()).slice(0, 300));
  } catch (error) {
    console.error(new Date().toISOString(), path, String(error));
  }
}

const brasilia = (options) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", ...options }).format(new Date());

let remindedOn = "";
async function tick() {
  await call("/api/cron/asaas");
  const today = brasilia({ year: "numeric", month: "2-digit", day: "2-digit" });
  if (Number(brasilia({ hour: "numeric", hourCycle: "h23" })) >= reminderHour && remindedOn !== today) {
    remindedOn = today;
    await call("/api/cron/reminders");
  }
}

// O app sobe junto com o agendador e leva alguns segundos para aceitar conexões.
async function waitForApp() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await fetch(base + "/");
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

await waitForApp();
await tick();
setInterval(tick, 60 * 60 * 1000);
