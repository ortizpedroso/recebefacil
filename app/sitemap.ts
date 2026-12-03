import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!site) return [];
  const root = site.replace(/\/$/, "");
  return [
    { url: `${root}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${root}/planos`, changeFrequency: "monthly", priority: 0.8 },
  ];
}
