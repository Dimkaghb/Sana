# SANA Shield frontend

React and TypeScript UI with bundled fonts, icons, styles and synthetic contract examples. Run commands from this directory using Node 22.12 or later.

```sh
npm ci
npm run dev
npm run build
npm test
```

Vite proxies same-origin `/api` and `/ws` to the FastAPI backend at `127.0.0.1:8000`. Set `SANA_BACKEND_URL` for another local backend. Set the backend’s `SANA_ALLOWED_ORIGINS` to the exact frontend origin. The browser tests use local Chrome on macOS or Playwright Chromium elsewhere (`npx playwright install chromium`). An installed Chromium can be selected with `SANA_TEST_CHROME`.

| Route | Use |
| --- | --- |
| `/dashboard` | Sign in as an analyst to view the service feed, flags and dossiers. Prepare a valid transfer on the phone, then select its connected session before sending the synthetic-click command. On eligible live sessions, the analyst can explicitly attest independent owner verification and enroll the session for future scoring. |
| `/dashboard/map`, `/dashboard/signals`, `/dashboard/accounts` | Explore session groups on the 2D UMAP or switch to the density atlas. The signals page shows normalized session windows, and the accounts page lists transfers by alias. |
| `/mobile` | Sign in with a provisioned mobile alias, activate protection, enter at least four simulated recipient digits, and drag the slider. Keyboard users can focus the slider and press Enter. Grant browser motion access when prompted. |
| `/guardian` | Sign in with the Guardian token for a single demo account. Visible holds are acknowledged. Freezing a transfer requires an explicit click. |
| `/dashboard?mode=fixtures`, `/mobile?mode=fixtures`, `/guardian?mode=fixtures` | Explicit local fixture previews. A transfer fixture can be selected by scenario. |
| `/pitch.html` | Offline presentation. |

On the phone, optional per-transfer calibration consent saves the exact submitted telemetry to the configured local backend capture directory. Configure `SANA_CALIBRATION_DIR` on the backend before a capture session. The mobile screen reports whether the recording was saved.

For phone development, configure `SANA_TLS_KEY` and `SANA_TLS_CERT` on the Vite process, issue a certificate for the actual LAN hostname, trust its issuer on the phones, and start `npm run dev -- --host 0.0.0.0`. For the offline stage, serve `dist/` over trusted HTTPS with a history fallback and route same-origin API and WebSocket requests to FastAPI. The LAN services remain necessary for live scoring. Mobile and analyst sessions use HttpOnly cookies. Guardian tokens stay in memory for the active tab.

The UI uses locally owned shadcn/ui New York primitives in `src/components/ui` with the upstream MIT license. Theme preferences are saved separately for the mobile and analyst workspaces.

### Two-device transfer review

Use `/mobile` and `/dashboard` at **the same backend origin**, with separate mobile and analyst logins. The `?mode=fixtures` pages are offline illustrations, not a synchronized feed. On the dashboard, open **Connected phones → Show live signals**. Before activating protection, opt in on the phone to see timing and gestures before submission. No recipient digits are mirrored. Confirm a transfer to see its reference, amount and decision in the newest queue row, even if live signals were not shared. Manually selecting a case pins its evidence; **Follow latest** resumes following incoming transfers. The dashboard reconciles from SQLite after reconnecting.

For physical phones use the [trusted HTTPS rehearsal](../docs/OFFLINE_REHEARSAL.md#phone-connection). For an isolated regression with the built UI, run `backend/.venv/bin/python -m scripts.check_phone_sync` from the root. No other server or ML model is required for that check.

### Analyst dashboard design sources

The workspace uses a local adaptation of the free [BoardUI Stat Cards](https://www.boardui.com/components/stat-cards) footer variant ([public registry source](https://www.boardui.com/r/stat-cards.json)). The inset caption describes the real KPI; no template sales figures or trend deltas are used. Read-only digit strips adapt [Bencho's Rolling counter](https://github.com/cabralorenzo/bencho/tree/main/blocks/rolling-counter), with the formatted number exposed to assistive technology and reduced motion respected. Both MIT notices are under `src/components/operations/`. The layout is SANA's own; it does not require the Pro template, a runtime registry, or an external asset host.

On the population map, **Show linked-account case** appears when the backend supplies a saved ring record. It highlights the evidence session, not all sessions in a cluster or at the same coordinates. The inspector lists the recorded accounts and cosine match. **Density surface** orbits a smoothed height field over the visible sessions’ 2D UMAP coordinates; color and height indicate concentration relative to the current view’s peak, not a risk score. Drag, use the arrow keys, or use the rotate buttons. Home or Reset restores the camera. The atlas uses shaded relief with contour lines at 10% intervals. Contours can be toggled independently of the camera.
