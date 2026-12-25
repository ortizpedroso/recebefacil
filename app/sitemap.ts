import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!site) return [];
  const root = site.replace(/\/$/, "");
  const lastModified = new Date();
  return [
    { url: `${root}/`, lastModified, changeFrequency: "monthly", priority: 1 },
    { url: `${root}/planos`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${root}/transparencia`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${root}/simulador`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${root}/vitrine`, lastModified, changeFrequency: "daily", priority: 0.8 },
  ];
}
