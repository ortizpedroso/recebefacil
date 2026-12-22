"use client";

import { useEffect } from "react";

type Tracking = { metaPixelId: string; googleTagId: string; tiktokPixelId: string };
declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
    ttq?: { load: (id: string) => void; page: () => void; track: (event: string, data?: Record<string, unknown>) => void };
  }
}

function loadScript(src: string) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

// Dispara InitiateCheckout/Purchase no navegador com IDs já validados no
// servidor. Purchase usa o mesmo event_id do servidor Meta, para deduplicar.
export function PixelEvents({ tracking, event, valueCents, eventId }: { tracking: Tracking; event: "InitiateCheckout" | "Purchase"; valueCents: number; eventId: string }) {
  useEffect(() => {
    const value = Math.round(valueCents) / 100;
    if (tracking.metaPixelId) {
      if (!window.fbq) {
        const fbq = ((...args: unknown[]) => { (fbq as unknown as { queue: unknown[] }).queue.push(args); }) as unknown as Window["fbq"] & { queue: unknown[] };
        fbq.queue = [];
        window.fbq = fbq;
        loadScript("https://connect.facebook.net/en_US/fbevents.js");
        window.fbq("init", tracking.metaPixelId);
      }
      window.fbq("track", event, { value, currency: "BRL" }, { eventID: eventId });
    }
    if (tracking.googleTagId) {
      window.dataLayer = window.dataLayer ?? [];
      window.gtag = window.gtag ?? ((...args: unknown[]) => { window.dataLayer!.push(args); });
      loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tracking.googleTagId)}`);
      window.gtag("js", new Date());
      window.gtag("config", tracking.googleTagId);
      window.gtag("event", event === "Purchase" ? "purchase" : "begin_checkout", { value, currency: "BRL", transaction_id: eventId });
    }
    if (tracking.tiktokPixelId) {
      loadScript("https://analytics.tiktok.com/i18n/pixel/events.js");
      window.ttq = window.ttq ?? { load: () => undefined, page: () => undefined, track: () => undefined };
      window.ttq.load(tracking.tiktokPixelId);
      window.ttq.page();
      window.ttq.track(event === "Purchase" ? "CompletePayment" : "InitiateCheckout", { value, currency: "BRL", event_id: eventId });
    }
  }, [tracking.metaPixelId, tracking.googleTagId, tracking.tiktokPixelId, event, valueCents, eventId]);
  return null;
}
