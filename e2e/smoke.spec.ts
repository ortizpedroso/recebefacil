import { expect, test } from "@playwright/test";

test("landing pública carrega com o herói", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Mande o link no WhatsApp/i })).toBeVisible();
});

test("demonstração carrega com dados reais", async ({ page }) => {
  await page.goto("/demo");
  await expect(page.getByText(/Horizonte/).first()).toBeVisible();
});

test("health responde com banco no ar", async ({ request }) => {
  const response = await request.get("/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true, database: "up" });
});
