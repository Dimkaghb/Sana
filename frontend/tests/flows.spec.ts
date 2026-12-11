import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { SessionTelemetry, XRayFrame } from "../src/sdk";
import type { DashboardEvent } from "../src/types";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL("../../contracts/fixtures/" + name, import.meta.url),
      "utf8",
    ),
  );
const event: DashboardEvent = fixture("normal/dashboard-event.json");
const d = fixture("normal/mobile-decision.json");

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/auth/*/me", (r) =>
    r.fulfill({ json: { alias: null, fixture_access: true } }),
  );
});

async function startPhone(page: Page) {
  await page.goto("/mobile");
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const digit of ["7", "4", "6", "3", "2", "1"])
    await page.getByRole("button", { name: digit, exact: true }).click();
}
test("phone sends bounded contract data and reuses the exact snapshot after a failed response", async ({
  page,
}) => {
  await page.routeWebSocket("**/ws/mobile/*", () => {});
  const sent: SessionTelemetry[] = [];
  await page.route("**/api/v1/sessions/ingest", async (route) => {
    const body = route.request().postDataJSON() as SessionTelemetry;
    sent.push(body);
    await route.fulfill(
      sent.length === 1
        ? { status: 503 }
        : { json: { ...d, session_id: body.session_id } },
    );
  });
  await startPhone(page);
  const slider = page.getByRole("button", { name: "Подтвердить перевод" });
  await slider.press("Enter");
  await page.getByRole("button", { name: "Повторить отправку" }).click();
  await expect(page.getByText(d.reference_code)).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].account_id).toBe("acc_student_101");
  expect(sent[0].keystrokes).toHaveLength(6);
  expect(sent[0].contacts!.filter((c) => c.field === "recipient")).toHaveLength(
    6,
  );
  expect(
    sent[0].contacts!.every((c) => c.up_ms >= c.down_ms && c.is_trusted),
  ).toBe(true);
  expect(sent[0].taps.every((t) => t.is_trusted)).toBe(true);
  expect(sent[0].imu_samples).toEqual([]);
  expect(sent[0].device_meta.sample_rate_hz).toBe(0);
  expect(JSON.stringify(sent[0])).not.toContain("746321");
});
test("account changes discard recordings and a targeted demo goes through the collector", async ({
  page,
}) => {
  let command: () => void = () => {};
  await page.routeWebSocket("**/ws/mobile/*", (ws) => {
    command = () => ws.send(JSON.stringify({ cmd: "INJECT_RAT_CLICK" }));
  });
  let received: SessionTelemetry | null = null;
  await page.route("**/api/v1/sessions/ingest", async (route) => {
    const body = route.request().postDataJSON() as SessionTelemetry;
    received = body;
    await route.fulfill({ json: { ...d, session_id: body.session_id } });
  });
  await startPhone(page);
  await page
    .getByRole("combobox", { name: "Demo account" })
    .selectOption("acc_drop_772");
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const digit of ["4", "4", "4", "4"])
    await page.getByRole("button", { name: digit, exact: true }).click();
  command();
  await expect(page.getByText(d.reference_code)).toBeVisible();
  const payload = received as unknown as SessionTelemetry;
  expect(payload.account_id).toBe("acc_drop_772");
  expect(payload.keystrokes).toHaveLength(4);
  expect(payload.taps.at(-1)?.is_trusted).toBe(false);
  expect(payload.imu_samples).toEqual([]);
});
test("dashboard reconciles duplicate events, preserves unavailable evidence and inspects a case", async ({
  page,
}) => {
  const missing = fixture("missing_sensors/dashboard-event.json");
  let pushes: () => void = () => {};
  const historical = { ...event, decision_explanation: undefined };
  let events: DashboardEvent[] = [historical];
  await page.routeWebSocket("**/ws/dashboard", (ws) => {
    pushes = () => ws.send(JSON.stringify(missing));
  });
  await page.route("**/api/v1/dashboard/init*", (route) =>
    route.fulfill({
      json: {
        events,
        ml_mode: "mock",
        active_sessions: [],
        population_map: null,
        kpis: {
          sessions: events.length,
          held_amount_kzt: 0,
          ring_count: 0,
          average_inference_ms: null,
        },
      },
    }),
  );
  await page.goto("/dashboard");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(
    page.getByText(/This case predates recorded decision reasons/),
  ).toBeVisible();
  events = [missing, historical];
  pushes();
  pushes();
  await expect(page.getByRole("row")).toHaveCount(3);
  await expect(
    page.getByRole("cell", { name: /Owner comparison unavailable/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Inspect " + missing.session_id, exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Why another check was requested" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByText("Tap motion unavailable", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ban operator" }),
  ).toBeDisabled();
});
test("Guardian acknowledges a visible hold and can freeze it under the scoped token", async ({
  page,
}) => {
  await page.routeWebSocket("**/ws/guardian", () => {});
  let frozen = false,
    acked = false;
  const hold = {
    session_id: "sess_test",
    account_id: "acc_student_101",
    amount_kzt: 120000,
    reference_code: "DEMO-G1",
    status: "held",
    timestamp: new Date().toISOString(),
  };
  await page.route("**/api/v1/guardian/holds**", async (route) => {
    expect(route.request().headers().authorization).toBe("Bearer demo-test");
    if (route.request().url().endsWith("/ack")) {
      acked = true;
      await route.fulfill({ json: { status: "acknowledged" } });
    } else if (route.request().url().endsWith("/freeze")) {
      frozen = true;
      await route.fulfill({ json: { status: "frozen" } });
    } else
      await route.fulfill({
        json: { holds: [{ ...hold, status: frozen ? "frozen" : "held" }] },
      });
  });
  await page.goto("/guardian");
  await page.getByLabel("Guardian token").fill("demo-test");
  await page.getByRole("button", { name: "Open Guardian" }).click();
  await page.getByRole("button", { name: "Freeze simulated transfer" }).click();
  await expect(page.getByRole("button", { name: "Frozen" })).toBeDisabled();
  expect(acked).toBe(true);
});

test("explicit fixture mode previews step-up and Guardian freeze with services offline", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  await page.goto("/mobile?mode=fixtures");
  await page.locator(".profile select").last().selectOption("missing_sensors");
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const digit of ["0", "1", "2", "3"])
    await page.getByRole("button", { name: digit, exact: true }).click();
  await page
    .getByRole("button", { name: "Подтвердить перевод" })
    .press("Enter");
  await page.getByRole("button", { name: "Отклонена" }).click();
  await expect(page.getByText("Демо-проверка отклонена")).toBeVisible();
  await page.goto("/guardian?mode=fixtures");
  await page.getByRole("button", { name: "Freeze simulated transfer" }).click();
  await expect(
    page.getByRole("button", { name: "Frozen", exact: true }),
  ).toBeDisabled();
  expect(requests).toEqual([]);
});

test("population view preserves current ban status over the historical session snapshot", async ({
  page,
}) => {
  await page.routeWebSocket("**/ws/dashboard", () => {});
  const dot = {
    ...event.map_point!,
    session_id: event.session_id,
    account_id: event.account_id,
    status: "BANNED",
    position_3d: [0.1, 0.2, -0.4],
    synthetic: true,
  };
  await page.route("**/api/v1/dashboard/init*", (r) =>
    r.fulfill({
      json: {
        ml_mode: "live",
        events: [event],
        active_sessions: [],
        population_map: { points: [dot], clusters: [] },
        kpis: {
          sessions: 1,
          held_amount_kzt: 0,
          ring_count: 0,
          average_inference_ms: null,
        },
      },
    }),
  );
  await page.goto("/dashboard");
  await page
    .getByRole("button", { name: "Population map", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Group " + dot.cluster_id + " 1 session",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Inspect " + dot.operator_id, exact: true })
    .click();
  await expect(page.getByText("Operator status · banned")).toBeVisible();
  await expect(page.getByText("Synthetic seed session")).toBeVisible();
});

test("population map separates overlapping sessions and supports keyboard exploration", async ({
  page,
}) => {
  await page.goto("/dashboard/map?mode=fixtures");
  const flat = page.getByRole("group", { name: "Session similarity map" });
  await flat
    .getByRole("button", { name: "Explore Group 1, 5 sessions" })
    .press("Enter");
  await expect(
    page
      .getByRole("complementary", { name: "Behavior groups and sessions" })
      .getByRole("listitem"),
  ).toHaveCount(5);
  await flat.getByRole("button", { name: "Inspect 5 overlapping sessions" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Overlapping sessions" })).toBeVisible();
  await page.getByRole("button", { name: "Return to group overview" }).click();
  await expect(page.getByRole("button", { name: "3D view" })).toHaveCount(0);
  const browser=page.getByRole("complementary",{ name: "Behavior groups and sessions" });
  await browser.getByRole("button", { name: "Group 1 5 sessions" }).click();
  await page.getByRole("button", { name: "Normal 1" }).click();
  await expect(browser.getByRole("listitem")).toHaveCount(1);
  await browser.getByRole("button", { name: /sess_fixture_normal/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("clean live session enrollment requires independent verification and analyst token", async ({
  page,
}) => {
  await page.routeWebSocket("**/ws/dashboard", () => {});
  await page.route("**/api/v1/dashboard/init*", (r) =>
    r.fulfill({
      json: {
        ml_mode: "live",
        session_identity: {
          [event.session_id]: {
            match_confidence: 0.89,
            linked_account_ids: [event.account_id],
            eligible_for_enrollment: true,
          },
        },
        events: [event],
        active_sessions: [],
        population_map: null,
        kpis: {
          sessions: 1,
          held_amount_kzt: 0,
          ring_count: 0,
          average_inference_ms: null,
        },
      },
    }),
  );
  let requests = 0;
  await page.route("**/api/v1/sessions/*/enroll", (r) => {
    expect(r.request().headers().authorization).toBe("Bearer enrollment-demo");
    expect(r.request().postDataJSON()).toEqual({ owner_verified: true });
    requests++;
    return r.fulfill({
      json: {
        session_id: event.session_id,
        account_id: event.account_id,
        baseline_sessions_count: 3,
      },
    });
  });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Analyst access" }).click();
  await page.getByLabel("Analyst token").fill("enrollment-demo");
  await page.getByRole("button", { name: "Continue" }).click();
  await page
    .getByRole("button", { name: "Inspect " + event.session_id, exact: true })
    .click();
  await expect(page.getByText("Operator match · 0.8900 cosine similarity")).toBeVisible();
  const enroll = page.getByRole("button", { name: "Enroll verified session" });
  await expect(enroll).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /I independently verified/ })
    .check();
  await enroll.click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "future scoring: 3",
  );
  await expect(enroll).toBeDisabled();
  expect(requests).toBe(1);
});

test("denied motion permission leaves touch capture available and calibration opt-in scoped to one transfer", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window.DeviceMotionEvent, "requestPermission", {
      value: () => Promise.resolve("denied"),
    });
    Object.defineProperty(window.DeviceOrientationEvent, "requestPermission", {
      value: () => Promise.resolve("denied"),
    });
  });
  await page.routeWebSocket("**/ws/mobile/*", () => {});
  let submitted: SessionTelemetry | null = null,
    saved: SessionTelemetry | null = null;
  await page.route("**/api/v1/sessions/ingest", (r) => {
    const payload = r.request().postDataJSON();
    submitted = payload;
    return r.fulfill({ json: { ...d, session_id: payload.session_id } });
  });
  await page.route("**/api/v1/calibration/sessions", (r) => {
    expect(r.request().headers()["x-calibration-consent"]).toBe("granted");
    saved = r.request().postDataJSON();
    return r.fulfill({ json: { recording: "test" } });
  });
  await startPhone(page);
  await expect(page.getByText("Доступ к датчикам ограничен.")).toBeVisible();
  await page.getByLabel("Сохранить телеметрию для калибровки").check();
  await page
    .getByRole("button", { name: "Подтвердить перевод" })
    .press("Enter");
  await expect(page.getByText("Запись калибровки сохранена.")).toBeVisible();
  expect(saved).toEqual(submitted);
  expect((submitted as unknown as SessionTelemetry).imu_samples).toEqual([]);
  await page.getByRole("button", { name: "Новый перевод" }).click();
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  await expect(
    page.getByLabel("Сохранить телеметрию для калибровки"),
  ).not.toBeChecked();
});

test("browser virtual sensors retain stationary orientation while motion continues sampling", async ({
  page,
}) => {
  const client = await page.context().newCDPSession(page);
  const types = [
    "accelerometer",
    "linear-acceleration",
    "gyroscope",
    "relative-orientation",
  ] as const;
  for (const type of types)
    await client.send("Emulation.setSensorOverrideEnabled", {
      type,
      enabled: true,
    });
  await page.routeWebSocket("**/ws/mobile/*", () => {});
  let received: SessionTelemetry | null = null;
  await page.route("**/api/v1/sessions/ingest", (r) => {
    const body = r.request().postDataJSON();
    received = body;
    return r.fulfill({ json: { ...d, session_id: body.session_id } });
  });
  await page.goto("/mobile");
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const type of types)
    await client.send("Emulation.setSensorOverrideReadings", {
      type,
      reading:
        type === "relative-orientation"
          ? { quaternion: { x: 0, y: 0, z: 0, w: 1 } }
          : { xyz: { x: 0, y: 0, z: 0 } },
    });
  for (const char of ["0", "1", "2", "3"])
    await page.getByRole("button", { name: char, exact: true }).click();
  // Stationary orientation emits on change; use a full observation window.
  await page.waitForTimeout(650);
  await page
    .getByRole("button", { name: "Подтвердить перевод" })
    .press("Enter");
  await expect(page.getByText(d.reference_code)).toBeVisible();
  const payload = received as unknown as SessionTelemetry;
  expect(payload.imu_samples.length).toBeGreaterThan(8);
  expect(
    payload.imu_samples.at(-1)!.t_ms - payload.imu_samples[0].t_ms,
  ).toBeGreaterThan(450);
  const measured =
    ((payload.imu_samples.length - 1) * 1000) /
    (payload.imu_samples.at(-1)!.t_ms - payload.imu_samples[0].t_ms);
  expect(payload.device_meta.sample_rate_hz).toBeCloseTo(measured);
});

test("stealth receipt, analyst label and urgent Guardian action use distinct wording", async ({
  page,
}) => {
  await page.goto("/mobile?mode=fixtures");
  await page.locator(".profile select").last().selectOption("dictation");
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const digit of ["1", "2", "3", "4"])
    await page.getByRole("button", { name: digit, exact: true }).click();
  await page
    .getByRole("button", { name: "Подтвердить перевод" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Перевод в обработке" }),
  ).toBeVisible();
  await expect(page.locator(".scenario-picker")).toBeHidden();
  await expect(page.locator(".phone")).not.toContainText(
    /заморожен|принуждение|guardian|silent duress/i,
  );
  await page.goto("/dashboard?mode=fixtures");
  await page
    .getByRole("combobox", { name: "Filter decisions" })
    .selectOption("STEALTH_HOLD");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(
    page.getByRole("cell", { name: "Silent Duress", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open dossier" }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Why this transfer was silently frozen" }),
  ).toBeVisible();
  await page.goto("/guardian?mode=fixtures");
  await expect(page.getByRole("alert")).toContainText("Call the account owner");
  await expect(page.getByText("Transfer automatically frozen")).toBeVisible();
});

test("Guardian worker shows a privacy-preserving notification on a push event", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["notifications"]);
  await page.goto("/guardian");
  const cdp = await context.newCDPSession(page);
  let registrationId = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    const reg = registrations.find(
      (r) => r.scopeURL.endsWith("/guardian") && !r.isDeleted,
    );
    if (reg) registrationId = reg.registrationId;
  });
  await cdp.send("ServiceWorker.enable");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/guardian-worker.js", {
      scope: "/guardian",
    });
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => registrationId).not.toBe("");
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(page.url()).origin,
    registrationId,
    data: "",
  });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return (await registration.getNotifications()).map((n) => [
          n.title,
          n.body,
        ]);
      }),
    )
    .toEqual([
      [
        "SANA Guardian",
        "An urgent transfer needs your attention. Open Guardian.",
      ],
    ]);
});

test("Guardian device alerts require opt-in and can be disabled", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["notifications"]);
  await page.addInitScript(() => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/browser-fixture";
    let subscribed = false;
    const sub = {
      endpoint,
      unsubscribe: async () => {
        subscribed = false;
        return true;
      },
    };
    PushManager.prototype.getSubscription = async () =>
      subscribed ? (sub as PushSubscription) : null;
    PushManager.prototype.subscribe = async () => {
      subscribed = true;
      return sub as PushSubscription;
    };
  });
  let enabled = false;
  await page.routeWebSocket("**/ws/guardian", () => {});
  await page.route("**/api/v1/guardian/holds", (r) =>
    r.fulfill({ json: { holds: [] } }),
  );
  await page.route("**/api/v1/guardian/push-key", (r) =>
    r.fulfill({ json: { public_key: "AQ" } }),
  );
  await page.route("**/api/v1/guardian/device/*", (r) => {
    expect(r.request().headers().authorization).toBe("Bearer device-test");
    expect(r.request().postDataJSON()).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/browser-fixture",
    });
    const action = r.request().url().split("/").pop();
    if (action === "enable") enabled = true;
    if (action === "disable") enabled = false;
    return r.fulfill({ json: { enabled } });
  });
  await page.goto("/guardian");
  await page.getByLabel("Guardian token").fill("device-test");
  await page.getByRole("button", { name: "Open Guardian" }).click();
  await page.getByRole("button", { name: "Enable device alerts" }).click();
  await expect(
    page.getByRole("button", { name: "Disable device alerts" }),
  ).toBeVisible();
  expect(enabled).toBe(true);
  await page.getByRole("button", { name: "Disable device alerts" }).click();
  await expect(
    page.getByRole("button", { name: "Enable device alerts" }),
  ).toBeVisible();
  expect(enabled).toBe(false);
});

test("opted-in phone sends timing and swipe observations before submission", async ({
  page,
}) => {
  const frames: XRayFrame[] = [];
  let submitted = false;
  await page.routeWebSocket("**/ws/mobile/*", (socket) =>
    socket.onMessage((msg) => {
      frames.push(JSON.parse(String(msg)));
    }),
  );
  await page.route("**/api/v1/sessions/ingest", (route) => {
    submitted = true;
    return route.fulfill({
      json: { ...d, session_id: route.request().postDataJSON().session_id },
    });
  });
  await page.goto("/mobile");
  const sharing = page.getByRole("checkbox", {
    name: /Показать аналитику сигналы/,
  });
  await expect(sharing).not.toBeChecked();
  await sharing.check();
  await page
    .getByRole("button", { name: "Включить защиту SANA Shield" })
    .click();
  for (const digit of ["7", "4", "6", "3"])
    await page.getByRole("button", { name: digit, exact: true }).click();
  await expect.poll(() => frames.flatMap((frame) => frame.keys).length).toBe(4);
  const track = page.getByRole("button", { name: "Подтвердить перевод" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 8,
  });
  await expect
    .poll(() => frames.flatMap((frame) => frame.swipes).length)
    .toBeGreaterThan(2);
  expect(submitted).toBe(false);
  expect(
    frames.every(
      (frame) =>
        Object.keys(frame).sort().join(",") === "keys,swipes,taps,type",
    ),
  ).toBe(true);
  expect(
    frames.flatMap((frame) => frame.taps).some((tap) => tap.trace.length === 0),
  ).toBe(true);
  await page.mouse.up();
  await track.press("Enter");
  await expect(page.getByText(d.reference_code)).toBeVisible();
});

test("analyst X-Ray renders live frames, ends cleanly, and labels fixture replay", async ({
  page,
}) => {
  await page.routeWebSocket("**/ws/dashboard", () => {});
  await page.route("**/api/v1/dashboard/init*", (route) =>
    route.fulfill({
      json: {
        events: [],
        ml_mode: "mock",
        active_sessions: ["selected-phone"],
        population_map: null,
        kpis: {
          sessions: 0,
          held_amount_kzt: 0,
          ring_count: 0,
          average_inference_ms: null,
        },
      },
    }),
  );
  let ended: () => void = () => {};
  await page.routeWebSocket("**/ws/xray/selected-phone", (socket) => {
    socket.send(
      JSON.stringify({
        type: "XRAY_FRAME",
        taps: [
          {
            at: 200,
            trusted: true,
            trace: [
              [-30, 0],
              [0, 0.38],
              [20, 0.02],
            ],
          },
        ],
        swipes: [
          [210, 0.1, 0.7, 1],
          [241, 0.3, 0.6, 1],
        ],
        keys: [
          [20, 55],
          [110, 155],
        ],
      }),
    );
    ended = () => socket.send(JSON.stringify({ type: "XRAY_ENDED" }));
  });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Signal windows" }).click();
  const panel = page.getByRole("region", { name: "Telemetry X-Ray" });
  await panel.getByRole("button", { name: "Show live signals" }).click();
  await expect(panel.getByText("Receiving live phone signals")).toBeVisible();
  await expect(panel.getByText(/0.380 m\/s² peak/)).toBeVisible();
  await expect(
    panel.getByRole("img", { name: "Swipe speed over time" }),
  ).toBeVisible();
  await expect(
    panel.getByText(/45 ms dwell · 55 ms preceding gap/),
  ).toBeVisible();
  ended();
  await expect(panel.getByText(/Phone stream ended/)).toBeVisible();
  await expect(panel.getByText(/0.380 m\/s² peak/)).toBeVisible();
  await panel
    .getByRole("button", { name: "Replay synthetic-touch fixture" })
    .click();
  await expect(panel.getByText("Playing synthetic fixture")).toBeVisible();
  await expect(panel.getByText(/Synthetic pointer event/)).toBeVisible({
    timeout: 8000,
  });
  await panel.getByRole("button", { name: "Hide live signals" }).click();
  await expect(panel.getByRole("heading", { name: "Tap recoil" })).toHaveCount(
    0,
  );
});

test("queue and dossier cite measured tap coverage, actual pauses, and operator similarity", async ({
  page,
}) => {
  await page.goto("/dashboard?mode=fixtures");
  async function select(reason: string) {
    await page.getByRole("button", { name: new RegExp(reason) }).click();
    return page.getByRole("region", { name: "Decision explanation" });
  }
  let explanation = await select(
    "Possible coaching on a transfer to a new recipient",
  );
  await expect(
    explanation.getByRole("heading", { name: "Why SANA flagged this" }),
  ).toBeVisible();
  await expect(
    explanation.getByText("1100 ms and 1100 ms", { exact: true }),
  ).toBeVisible();
  await expect(
    explanation.getByText("3 / 3 / 3", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open dossier" }).click();
  const dossier = page.getByRole("dialog");
  await expect(
    dossier.getByText("1100 ms and 1100 ms", { exact: true }),
  ).toBeVisible();
  await dossier.getByText("Other measurements and coverage").click();
  await expect(
    dossier.getByText("Enrolled sessions", { exact: true }),
  ).toBeVisible();
  await dossier.getByRole("button", { name: "Close", exact: true }).click();
  explanation = await select("Tap evidence triggered a hold");
  await expect(explanation.getByText("7 of 7", { exact: true })).toBeVisible();
  await expect(
    explanation.getByText("0.08 m/s²", { exact: true }),
  ).toBeVisible();
  await expect(explanation.getByText(/otherwise untrusted/)).toBeVisible();
  explanation = await select("Similar behavior across accounts");
  await expect(explanation.getByText("0.9300", { exact: true })).toBeVisible();
  await expect(
    explanation.getByText("Other linked accounts", { exact: true }),
  ).toBeVisible();
});

test("ring freeze requires confirmation and refreshes protected KZT", async ({
  page,
}) => {
  const evidence = fixture("ring/dashboard-event.json");
  let requests = 0;
  let frozen = false;
  await page.routeWebSocket("**/ws/dashboard", () => {});
  await page.route("**/api/v1/dashboard/init*", (route) =>
    route.fulfill({
      json: {
        events: [evidence],
        ml_mode: "live",
        active_sessions: [],
        population_map: null,
        kpis: {
          sessions: 1,
          held_amount_kzt: 450000,
          ring_count: 1,
          average_inference_ms: 11.4,
        },
        rings: [
          {
            operator_id: "op_demo_ring",
            cluster_id: 1,
            evidence_session_id: evidence.session_id,
            match_confidence: 0.93,
            accounts: ["acc_student_101", "acc_victim_409", "acc_drop_772"].map(
              (account_id) => ({ account_id, in_review: frozen }),
            ),
            exposure_kzt: 450000,
            protected_kzt: frozen ? 450000 : 0,
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/rings/sess_fixture_ring/freeze", (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({ confirmed: true });
    frozen = true;
    return route.fulfill({ json: { status: "confirmed" } });
  });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Population map" }).click();
  const panel = page.getByRole("region", { name: "Suspected mule rings" });
  await expect(panel.getByText("Operator Cluster #1")).toBeVisible();
  await expect(
    panel.getByText(/exposure across 3 linked accounts/),
  ).toBeVisible();
  await expect(panel.getByText("₸ 0 protected")).toBeVisible();
  const freeze = panel.getByRole("button", { name: "Freeze Linked Accounts" });
  await freeze.click();
  const dialog = page.getByRole("dialog", { name: "Freeze linked accounts?" });
  await expect(dialog.getByRole("listitem")).toHaveCount(3);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(requests).toBe(0);
  await freeze.click();
  await dialog.getByRole("button", { name: "Confirm freeze" }).click();
  await expect(panel.getByText(/450.000 protected/)).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Linked accounts in review" }),
  ).toBeDisabled();
  expect(requests).toBe(1);
});

test("expanded population map retains group selection and opens the session dossier", async ({
  page,
}) => {
  await page.goto("/dashboard/map?mode=fixtures");
  await page.getByText("How to read this map", { exact: true }).click();
  await expect(
    page.getByText(/A group can include different people/),
  ).toBeVisible();
  const expand = page.getByRole("button", { name: "Expand", exact: true });
  await expand.click();
  const map = page.getByRole("dialog", { name: "Expanded population map" });
  await map.getByRole("button", { name: "Normal 1" }).click();
  await map
    .getByRole("button", { name: "Group 1 1 session", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(expand).toBeFocused();
  await expand.click();
  await map.getByRole("button", { name: /sess_fixture_normal/ }).click();
  await expect(
    page.getByText("OPERATOR DOSSIER", { exact: true }),
  ).toBeVisible();
  await expect(map).toHaveCount(0);
});

test("review workspace puts the explanation on the projector and follows a case on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/dashboard?mode=fixtures");
  await expect(
    page.getByRole("heading", { name: "Why SANA flagged this" }),
  ).toBeInViewport();
  await expect(
    page
      .getByRole("region", { name: "Monitored sessions" })
      .locator(".sr-only"),
  ).toHaveText("7");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: /Tap evidence triggered a hold/ })
    .click();
  await expect(
    page.getByRole("region", { name: "Selected transfer evidence" }),
  ).toBeFocused();
  await page.getByRole("link", { name: "Back to queue" }).click();
  await expect(
    page.getByRole("heading", { name: "Transfer queue" }),
  ).toBeInViewport();
});

test("evidence arrows select adjacent cases and stay inside the active filter", async ({ page }) => {
  await page.goto("/dashboard?mode=fixtures");
  const pager = page.getByRole("group", { name: "Navigate filtered cases" });
  const prev = pager.getByRole("button", { name: "Previous case" });
  const next = pager.getByRole("button", { name: "Next case" });
  const cases = page.locator(".ledger .case-select");
  await expect(prev).toBeDisabled();
  await next.click();
  await expect(cases.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(pager).toContainText("2 / 7");
  await prev.click();
  await expect(cases.first()).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Filter decisions").selectOption("STEALTH_HOLD");
  await expect(pager).toContainText("1 / 1");
  await expect(prev).toBeDisabled();
  await expect(next).toBeDisabled();
});

test("cadence replay follows both saved pauses, resets on case change and respects reduced motion", async ({page})=>{
  await page.goto('/dashboard?mode=fixtures');
  const panel=page.getByRole('region',{name:'Selected transfer evidence'});
  const replay=panel.getByRole('button',{name:'Replay pauses'});
  const groups=panel.locator('.pause-sequence [data-shown="true"]');
  await page.clock.install();
  await replay.click();
  await expect(groups).toHaveCount(1);
  await page.clock.fastForward(1100);
  await expect(groups).toHaveCount(2);
  await page.clock.fastForward(1100);
  await expect(groups).toHaveCount(3);
  await replay.click();
  await panel.getByRole('button',{name:'Stop replay'}).click();
  await expect(groups).toHaveCount(0);
  await replay.click();
  await panel.getByRole('button',{name:'Next case'}).click();
  await expect(replay).toHaveCount(0);
  await panel.getByRole('button',{name:'Previous case'}).click();
  await expect(groups).toHaveCount(0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await replay.click();
  await expect(groups).toHaveCount(3);
});

test("signal graphs follow queue filters and leave gaps for unavailable scores", async ({ page }) => {
  await page.goto('/dashboard?mode=fixtures');
  const card = page.getByRole('region', {name:'Signal profiles'});
  await expect(card.getByRole('button')).toHaveCount(7);
  await card.getByRole('button').nth(1).click();
  await expect(page.locator('.ledger .case-select').nth(1)).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('Filter decisions').selectOption('STEP_UP_LIVENESS');
  await expect(card.getByRole('button')).toHaveCount(1);
  await expect(card.getByRole('button')).toHaveAccessibleName(/Touch: unavailable/);
  await expect(card.getByRole('img',{name:/Signal dial, scores out of 100/})).toHaveAccessibleName(/Touch: unavailable, Coercion: 0, Identity: unavailable/);
  await expect(card.locator('.sg-path[data-active=true] circle')).toHaveCount(1);
  await expect(card.locator('.sg-path[data-active=true] line')).toHaveCount(0);
});

test("map case shortcut highlights only the saved evidence position and opens the matching dossier", async ({page})=>{
  await page.goto('/dashboard/map?mode=fixtures');
  await page.getByRole('button',{name:'Show linked-account case'}).click();
  const panel=page.getByRole('complementary',{name:'Behavior groups and sessions'});
  await expect(panel.getByText('0.930',{exact:true})).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(3);
  await expect(panel.getByText(/marker shares coordinates/)).toBeVisible();
  await expect(page.locator('.map-evidence-pin')).toHaveCount(1);
  await panel.getByRole('button',{name:'Open evidence'}).click();
  const dossier=page.getByRole('dialog');
  await expect(dossier.getByRole('heading',{name:'op_demo_ring'})).toBeVisible();
  await expect(dossier.getByText('Similar behavior across accounts',{exact:true})).toBeVisible();
});

test("density terrain uses filtered sessions, rotates, resets and opens on a narrow screen", async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/dashboard/map?mode=fixtures');
  await page.getByRole('button',{name:'Density surface',exact:true}).click();
  const plot=page.getByRole('img',{name:/Relative session density/});
  await expect(page.getByText('6 visible sessions')).toBeVisible();
  await expect(page.getByText(/UMAP arranges transfer sessions/)).toBeVisible();
  await page.getByText('How to read this map', {exact:true}).click();
  await expect(page.getByText(/Uniform Manifold Approximation and Projection/)).toBeVisible();
  await expect(page.getByText(/overlapping bumps form peaks/)).toBeVisible();
  // Compare the drawing at display scale, not exact PNG bytes (canvas backends
  // can rasterize antialiased edges differently after readback).
  const sample = () => plot.evaluate(el=>{
    const thumb=document.createElement('canvas');thumb.width=96;thumb.height=64;
    const ctx=thumb.getContext('2d')!;ctx.drawImage(el as HTMLCanvasElement,0,0,96,64);
    return Array.from(ctx.getImageData(0,0,96,64).data);
  });
  await expect.poll(async()=>(await sample()).some(v=>v!==0)).toBe(true);
  const start=await sample();
  const difference=async()=>(await sample()).reduce((a,v,i)=>a+Math.abs(v-start[i]),0)/start.length;
  await plot.press('ArrowRight'); await expect.poll(difference).toBeGreaterThan(2);
  await plot.press('Home'); await expect.poll(difference).toBeLessThan(1);
  await page.getByRole('button',{name:'Contours',exact:true}).click();
  await expect(page.getByRole('button',{name:'Contours',exact:true})).toHaveAttribute('aria-pressed','false');
  await expect.poll(difference).toBeGreaterThan(.04);
  await page.getByRole('button',{name:'Normal 1',exact:true}).click();
  await expect(page.getByText('1 visible session',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Expand',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('img',{name:/Relative session density/})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("live queue retains a push across an older snapshot and follows the newest receipt", async ({
  page,
}) => {
  const held = fixture("dictation/dashboard-event.json") as DashboardEvent;
  const newer = fixture("normal/dashboard-event.json") as DashboardEvent;
  let release!: () => void,
    next!: () => void,
    send!: (event: DashboardEvent) => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const started = new Promise<void>((r) => {
    next = r;
  });
  let stored = [held];
  await page.route("**/api/v1/dashboard/init*", async (route) => {
    const snapshot = [...stored];
    next();
    await gate;
    await route.fulfill({
      json: {
        events: snapshot,
        ml_mode: "mock",
        active_sessions: [],
        population_map: null,
        kpis: {
          sessions: snapshot.length,
          held_amount_kzt: 450000,
          ring_count: 0,
          average_inference_ms: null,
        },
      },
    });
  });
  await page.routeWebSocket("**/ws/dashboard", (ws) => {
    send = (e) => ws.send(JSON.stringify(e));
  });
  await page.goto("/dashboard");
  await started;
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  stored = [newer, held];
  send(newer);
  release();
  const rows = page.locator(".ledger tbody tr");
  await expect(rows.first()).toContainText(newer.transfer!.reference_code);
  await expect(rows).toHaveCount(2);
  await rows.nth(1).getByRole("button").first().click();
  send(newer);
  const evidence = page.getByRole("region", {
    name: "Selected transfer evidence",
  });
  await expect(evidence).toContainText(held.transfer!.reference_code);
  await page.getByRole("button", { name: "Follow latest" }).click();
  await expect(evidence).toContainText(newer.transfer!.reference_code);
});
