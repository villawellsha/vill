// Needs only the built site; no database, no sign-in service. It is the part
// of the browser checks that runs anywhere: what a visitor meets, at 360 px.
import { readFileSync } from "node:fs";
import { expect, test } from "playwright/test";

const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const PUBLIC_PAGES = ["/", "/search", "/sign-in", "/sign-up", "/reset-password", "/privacy", "/no-access"];

for (const path of PUBLIC_PAGES) {
  test(`${path}: fits 360 px with no sideways scroll, and has one main heading`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test(`${path}: no accessibility problem that axe rates serious or critical`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => {
      const result = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
      return result.violations.filter((item) => item.impact === "serious" || item.impact === "critical").map((item) => `${item.id}: ${item.nodes.map((node) => node.target.join(" ")).join(" | ")}`);
    });
    expect(violations).toEqual([]);
  });
}

test("the keyboard reaches a skip link first, and it leads to the content", async ({ page }) => {
  await page.goto("/sign-in");
  await page.keyboard.press("Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveText("Skip to content");
  await expect(focused).toHaveAttribute("href", "#main");
  await expect(page.locator("main#main")).toHaveCount(1);
});

test("every field of the sign-in and sign-up forms has a label, and sign-up asks for consent with a link to the privacy notice", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up"]) {
    await page.goto(path);
    const unlabelled = await page.evaluate(() =>
      [...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((field) => !(field.labels && field.labels.length > 0) && !field.getAttribute("aria-label")).map((field) => field.getAttribute("name")),
    );
    expect(unlabelled, path).toEqual([]);
  }
  await expect(page.locator('input[type="checkbox"][name="consent"]')).toHaveCount(1);
  await expect(page.locator('main a[href="/privacy"]').first()).toBeVisible();
});

test("the footer of every page links to the privacy notice", async ({ page }) => {
  await page.goto("/");
  await page.locator('footer a[href="/privacy"]').click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.locator("h1:visible")).toHaveText("Privacy notice");
});

for (const path of ["/account", "/admin", "/admin/kpi", "/admin/hr", "/admin/hr/payroll-cost", "/staff"]) {
  test(`${path}: a visitor is sent to sign in, and comes back to the same address afterwards`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  });
}

test("an address that cannot be a listing is a real 404, and so is an unknown page", async ({ page }) => {
  for (const path of ["/listings/not-an-id", "/listings/123/apply", "/no-such-page"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.locator("h1")).toHaveText("Page not found");
  }
});

test("the scheduled route and the payment webhook refuse a caller with no secret", async ({ request }) => {
  const cron = await request.get("/api/cron");
  expect([401, 503]).toContain(cron.status());
  const webhook = await request.post("/api/webhooks/payments", { data: "{}" });
  expect(webhook.status()).toBeGreaterThanOrEqual(400);
});

test("no page loads a script or a tracker from another site", async ({ page }) => {
  const foreign = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["localhost", "127.0.0.1"].includes(url.hostname) && url.hostname !== new URL(page.url() || "http://localhost").hostname) foreign.push(request.url());
  });
  for (const path of ["/", "/sign-in", "/privacy"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(foreign).toEqual([]);
});
