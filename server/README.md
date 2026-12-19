# AuditDeck server

Real website audit engine: Playwright Chromium (desktop 1440×900 + mobile
390×844 screenshots, console/failed requests, TTFB/FCP/LCP/CLS, resources),
axe-core accessibility, SEO DOM checks, same-domain crawl (≤25 pages,
depth ≤2) with link checking, price/free/hours claim-mismatch detection,
security headers, honest documented scoring, single-file HTML report
(base64 screenshots) and PDF report (footer page numbers + copyright).

## Run

```bash
cd app
npm install
npx playwright-core install chromium   # or set CHROMIUM_PATH to an existing Chromium
PORT=4173 npm start
```

Chromium is auto-detected from `~/.cache/ms-playwright/chromium-*`
(preferring the full build over headless-shell), `CHROMIUM_PATH`, or
`/usr/bin/chromium`. Audits persist to `app/data/audits.json`,
screenshots to `app/data/shots/` (served at `/shots/`); `app/data` is
gitignored. Static frontend is served from `app/public/`.

## API

- `GET /health`
- `POST /api/audit` `{ "url": "https://example.com" }` → `202 { "id": "…" }`
  (rate limit: 10 starts/10 min/IP, max 2 concurrent; SSRF guard blocks
  private/loopback/metadata targets, http/https only)
- `GET /api/audit/:id` → status, steps, full result
- `GET /api/history`
- `GET /api/audit/:id/report.html` / `report.pdf` (409 while running)

Note: if `HTTPS_PROXY` is set (TLS-intercepting egress sandbox), the
engine tunnels Chromium through a loopback bridge to that proxy and
cannot verify the site's real certificate; the result carries a
`tlsNote` saying so. Without a proxy env, TLS verification is strict.

© Mashhood Ali · Developed by Mashhood Ali · AuditDeck
