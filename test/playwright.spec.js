/**
 * Playwright (or playwright-core) spec.
 * Uses system Chrome and the local harness with a mock RFB.
 *
 *   npx playwright test test/playwright.spec.js
 *   node test/run-tests.mjs
 */
const { test, expect } = require("@playwright/test");

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
});

test("trackpad overlay: drag, tap, wheel, keyboard", async ({ page }) => {
  await page.goto("/test/harness.html");
  await page.waitForFunction(() => window.__FFPAD_TEST_RESULTS && window.__FFPAD_TEST_RESULTS.total > 0, null, {
    timeout: 15000
  });
  const summary = await page.evaluate(() => window.__FFPAD_TEST_RESULTS);
  expect(summary.failed, JSON.stringify(summary, null, 2)).toBe(0);
  expect(summary.passed).toBeGreaterThan(10);
});
