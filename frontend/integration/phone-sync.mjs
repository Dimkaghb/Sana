// Run via python -m scripts.check_phone_sync. Uses real logins, HTTP, SQLite and WS.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  executablePath:
    process.env.SANA_TEST_CHROME || (existsSync(chrome) ? chrome : undefined),
});
try {
  const analyst = await browser.newContext({
    baseURL: process.env.SYNC_ORIGIN,
  });
  const phone = await browser.newContext({
    baseURL: process.env.SYNC_ORIGIN,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const desk = await analyst.newPage(),
    mobile = await phone.newPage();
  const events = [];
  let connected = true,
    channel;
  // Forward real traffic. Interrupt only the analyst connection for the recovery case.
  await desk.routeWebSocket("**/ws/dashboard", (ws) => {
    if (!connected) {
      ws.close({ code: 1013 });
      return;
    }
    channel = ws;
    const upstream = ws.connectToServer();
    upstream.onMessage((msg) => {
      const e = JSON.parse(String(msg));
      if (e.type === "SESSION_SCORED") events.push(e);
      ws.send(msg);
    });
  });
  const transfers = [];
  mobile.on("request", (r) => {
    if (r.url().endsWith("/sessions/ingest")) transfers.push(r.postDataJSON());
  });
  let samples = 0;
  mobile.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => {
      if (JSON.parse(String(payload)).type === "XRAY_FRAME") samples++;
    }),
  );
  async function login(page, route, role, pw) {
    await page.goto(route);
    await page.locator("[name=alias]").fill("sync_" + role);
    await page.locator("[name=password]").fill(pw);
    await page.locator("button[type=submit],form button").first().click();
  }
  await login(desk, "/dashboard", "analyst", process.env.SYNC_ANALYST);
  await expect(desk.getByText("Connected", { exact: true })).toBeVisible();
  const rows = desk.locator(".ledger tbody tr");
  const metrics = desk
    .getByRole("region", { name: "Monitored sessions" })
    .locator(".sr-only");
  await expect(metrics).toHaveText("0");
  await desk.getByRole("button", { name: "Show live signals" }).click();
  await login(mobile, "/mobile", "mobile", process.env.SYNC_PHONE);
  const opt = mobile.getByRole("checkbox", { name: /Показать аналитику/ });
  await opt.check();
  const start = mobile.getByRole("button", { name: /Включить защиту/ });
  await start.click();
  await expect(
    desk.getByText("Connected · waiting for shared signals"),
  ).toBeVisible();
  const digit = (n) =>
    mobile.locator(".keypad").getByRole("button", { name: n, exact: true });
  for (const d of "4172") await digit(d).tap();
  await expect(
    desk.getByRole("img", { name: /Key dwell and the gaps/ }),
  ).toBeVisible();
  await expect(metrics).toHaveText("0");
  await mobile.locator(".chips button").nth(1).click();
  async function confirm() {
    const track = mobile.getByRole("button", {
      name: "Подтвердить перевод",
      exact: true,
    });
    await track.scrollIntoViewIfNeeded();
    const b = await track.boundingBox();
    await mobile.mouse.move(b.x + 20, b.y + b.height / 2);
    await mobile.mouse.down();
    await mobile.mouse.move(b.x + b.width - 13, b.y + b.height / 2, {
      steps: 15,
    });
    await mobile.mouse.up();
    await expect(mobile.locator(".receipt .reference b")).toBeVisible();
    return mobile.locator(".reference b").innerText();
  }
  const first = await confirm();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(first);
  await expect(rows.first()).toContainText(/250\s000 ₸/);
  await expect(metrics).toHaveText("1");
  assert.equal(events.length, 1);
  assert.equal(events[0].session_id, transfers[0].session_id);
  assert.deepEqual(events[0].transfer, {
    reference_code: first,
    ...transfers[0].transfer_context,
  });
  assert.ok(samples > 0);
  await expect(mobile.locator(".receipt")).toHaveClass(
    new RegExp(events[0].decision),
  );
  const retry = await mobile.request.post("/api/v1/sessions/ingest", {
    data: transfers[0],
  });
  assert.equal((await retry.json()).reference_code, first);
  assert.equal(
    (
      await (
        await desk.request.get("/api/v1/dashboard/init?include_map=false")
      ).json()
    ).kpis.sessions,
    1,
  );
  connected = false;
  await channel.close({ code: 1013 });
  await analyst.setOffline(true);
  await mobile.getByRole("button", { name: "Новый перевод" }).click();
  await expect(opt).not.toBeChecked();
  const before = samples;
  await start.click();
  for (const d of "8412") await digit(d).tap();
  await mobile.getByRole("checkbox", { name: "Новый получатель" }).uncheck();
  const second = await confirm();
  assert.notEqual(second, first);
  assert.equal(samples, before);
  assert.equal(events.length, 1);
  connected = true;
  await analyst.setOffline(false);
  await expect(metrics).toHaveText("2", { timeout: 15000 });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(second);
  await expect(
    desk.getByRole("region", { name: "Selected transfer evidence" }),
  ).toContainText("Known recipient");
  await desk.reload();
  await expect(rows.first()).toContainText(second);
  await expect(rows.nth(1)).toContainText(first);
  await expect(metrics).toHaveText("2");
  console.log(
    "Verified: consented timing before submit; matching reference, amount, session and decision; one row per receipt; opt-out; missed transfer recovered after reconnect and reload.",
  );
} finally {
  await browser.close();
}
