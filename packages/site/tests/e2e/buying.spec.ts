import { test, expect } from "@playwright/test";
test("视频估算、平台说明、专题 @mobile", async ({ page }) => {
  await page.goto("/?kind=video");
  const estimator = page.locator('[data-entry="video"]');
  await expect(estimator).toContainText("10s");
  await estimator.getByLabel("每条秒数").fill("12");
  await estimator.locator("summary").click();
  await estimator.getByLabel("单段上限").fill("10");
  await estimator.getByLabel("每段最低").fill("5");
  await expect(estimator).toContainText("15s");
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/guides/alipay/");
  await page.getByText("查看报价与选购说明", { exact: false }).first().click();
  await expect(page.getByText("支付方式", { exact: true })).toBeVisible();
});
test("预算筛选及入口曝光、点击去重", async ({ page }) => {
  const events: string[] = [];
  await page.exposeFunction("recordOffer", (e: string) => events.push(e));
  await page.addInitScript(() => {
    Object.assign(window, { umami: { track: Reflect.get(window, "recordOffer") } });
  });
  await page.goto("/plans/");
  const advisor = page.locator("details.buyer");
  await advisor.locator("summary").click();
  await advisor.getByLabel("月预算").fill("50");
  await expect(advisor).toContainText("Lite");
  await expect(advisor).not.toContainText("Mystery");
  const a = advisor.locator('a[href*="/go/"]').first();
  await a.scrollIntoViewIfNeeded();
  await expect.poll(() => events).toContain("offer:view:plans:s-zhipu");
  await a.evaluate((el) => el.addEventListener("click", (e) => e.preventDefault()));
  await a.click();
  await a.click();
  await expect.poll(() => events.filter((e) => e === "offer:click:plans:s-zhipu")).toHaveLength(1);
  await advisor.getByLabel("月预算").fill("1");
  await expect(advisor).toContainText("无匹配套餐");
});
