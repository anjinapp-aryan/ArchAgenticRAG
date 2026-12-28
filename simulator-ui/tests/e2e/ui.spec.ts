import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Real backend responses, recorded with stub LLM providers (Gemini rate limited, Groq answering). */
const api = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/api.json"), "utf8"));

const ROUTES = [
  "/",
  "/playground",
  "/playground?mode=compare",
  "/multi-agent",
  "/evaluation",
  "/learn",
  "/credits",
  "/experiment",
  "/experiment?step=text-splitting",
  "/experiment?step=generation",
];
const VIEWPORTS = { desktop: 1440, laptop: 1180, tablet: 820, mobile: 390 };
const STRATEGIES = ["naive", "advanced", "modular", "graph", "agentic"];

const mockApi = async (page: Page) => {
  await page.route("**/api/playground/meta", (route) => route.fulfill({ json: api.meta }));
  await page.route("**/api/playground/agents", (route) => route.fulfill({ json: api.agents }));
  await page.route("**/api/playground/compare", (route) => route.fulfill({ json: api.compare }));
  await page.route("**/api/playground/run", (route) =>
    route.fulfill({ json: api.run[route.request().postDataJSON().strategy] })
  );
};

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
};

test.beforeEach(async ({ page }) => mockApi(page));

for (const [name, width] of Object.entries(VIEWPORTS)) {
  test(`every page fits and is accessible on ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    for (const url of ROUTES) {
      await test.step(url, async () => {
        await page.goto(url);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
        await expectAccessible(page);
      });
    }
  });
}

test("home leads to the playground and to learning", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Explore Five RAG Playground" })).toHaveAttribute("href", "/playground");
  await expect(page.getByRole("link", { name: "Start Learning" })).toHaveAttribute("href", "/learn");
});

test("the footer names the owner and links the repository", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByText("Made by Anjinappa. Code on GitHub.")).toBeVisible();
  await expect(footer.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/anjinapp-aryan/ArchAgenticRAG"
  );
});

for (const strategy of STRATEGIES) {
  test(`${strategy} runs, shows its answer and the provider switch`, async ({ page }) => {
    await page.goto(`/playground?strategy=${strategy}`);
    const request = page.waitForRequest("**/api/playground/run");
    await page.getByRole("button", { name: /^Run .* RAG$/ }).click();
    expect((await request).postDataJSON()).toMatchObject({ strategy, enable_fallback: true });

    const result = page.getByRole("region", { name: "Run result" });
    await expect(result.getByText(api.run[strategy].answer).first()).toBeVisible();
    await expect(result.getByText("Groq", { exact: true }).first()).toBeVisible();
    await expectAccessible(page);
  });
}

test("compare sends exactly the selected architectures", async ({ page }) => {
  await page.goto("/playground?mode=compare");
  await page.getByRole("button", { name: /^Modular RAG/ }).click();
  const request = page.waitForRequest("**/api/playground/compare");
  await page.getByRole("button", { name: "Compare 5" }).click();
  expect([...(await request).postDataJSON().strategies].sort()).toEqual([...STRATEGIES].sort());
  await expect(page.getByText("Answered by Groq").first()).toBeVisible();
});

test("a backend without keys is reported, not hidden", async ({ page }) => {
  const providers = api.meta.providers.map((p: object) => ({ ...p, configured: false, status: "missing_credentials" }));
  await page.route("**/api/playground/meta", (route) => route.fulfill({ json: { ...api.meta, providers } }));
  await page.goto("/playground");
  await expect(page.getByText("the backend has no LLM key")).toBeVisible();
});

test("the mobile menu works from the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /menu/i }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Evaluation", exact: true }).first().click();
  await expect(page).toHaveURL(/\/evaluation$/);
});
