import { expect, test } from "@playwright/test";
import { openWithData, visitTab } from "./design-audit";

for (const width of [390, 1440]) {
  test(`Discover recovers from a failed request at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openWithData(page);
    let fail = true;
    await page.route("**/leaders/hydrated", (route) =>
      fail ? route.fulfill({ status: 503, json: { detail: "Fixture unavailable" } }) : route.fallback(),
    );

    await visitTab(page, "Discover");
    const panel = page.getByRole("tabpanel").filter({ has: page.getByRole("heading", { name: "Кого копируют" }) });
    const status = panel.getByRole("status");
    const button = panel.getByRole("button", { name: "Обновить список лидеров" });
    await expect(status).toContainText("Список лидеров не загружен");
    await expect(panel.locator(".leader-card")).toHaveCount(0);
    fail = false;
    await button.focus();
    await button.press("Enter");
    await expect(panel.locator(".leader-card").first()).toBeVisible();
    await expect(button).toBeFocused();
    const stamp = panel.getByText(/^обновлено \d/);
    const previous = await stamp.textContent();

    fail = true;
    await button.press("Enter");
    await expect(status).toContainText("Показаны данные");
    await expect(panel.locator(".leader-card").first()).toBeVisible();
    await expect(stamp).toHaveText(previous ?? "");
    const fits = await panel.locator(".panel-head-row").evaluate((el) =>
      el.scrollWidth <= el.clientWidth + 1 &&
      Array.from(el.children).every((child) => child.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1),
    );
    expect(fits).toBeTruthy();
  });
}
