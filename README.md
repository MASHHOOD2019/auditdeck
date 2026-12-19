# AuditDeck

Audit any website with a real browser: checks, screenshots and a detailed
PDF report.

Built by **Mashhood Ali** — independent AI evaluation and QA specialist.
GitHub: [@MASHHOOD2019](https://github.com/MASHHOOD2019) ·
LinkedIn: [mashhood-ali-514862296](https://www.linkedin.com/in/mashhood-ali-514862296/)

> **Status (19 Dec 2026):** the engine runs locally / self-hosted today.
> There is no hosted live engine yet — an audit launches a real headless
> Chromium and takes minutes, which free serverless hosting cannot do
> reliably. Any preview panel in the UI labelled **SAMPLE** is illustrative
> layout only, never a real result for your site. Run it yourself with the
> quick start below; a `Dockerfile` and `render.yaml` are included for
> container hosting.


## Screenshots

| Landing | Dashboard |
|---|---|
| ![Landing](docs/screenshots/landing-desktop.png) | ![Dashboard](docs/screenshots/dashboard-desktop.png) |
| Findings | Screenshots compare |
| ![Findings](docs/screenshots/findings-desktop.png) | ![Screenshots](docs/screenshots/screenshots-desktop.png) |
| Performance | Accessibility |
| ![Performance](docs/screenshots/performance-desktop.png) | ![Accessibility](docs/screenshots/accessibility-desktop.png) |
| Claims mismatch | Settings — Appearance accent picker |
| ![Claims](docs/screenshots/claims-desktop.png) | ![Settings](docs/screenshots/settings-desktop.png) |

## What it checks

Every finding is measured in a real Chromium session (desktop 1440×900 and
mobile 390×844), with evidence attached — no guessed scores.

- **Performance** — TTFB, FCP, LCP, CLS, resource weight and failed requests.
- **Accessibility** — axe-core violations with impact level and help text.
- **SEO / metadata** — title, description, headings, canonical and related
  DOM checks.
- **Links & crawl** — same-domain crawl (up to 25 pages, depth 2) with
  broken-link detection.
- **Claim mismatches** — price / free / opening-hours claims that disagree
  between pages.
- **Best practices & security headers** — console errors, mixed content and
  response-header checks.
- **Screenshots** — desktop and mobile captures of the audited pages.

### Scoring

```
Overall = 0.35·Performance + 0.25·Accessibility + 0.20·SEO + 0.20·Best Practices
```

Each category starts at 100 and loses points only for measured problems;
scores are clamped to 0–100. The formula is printed in every report.

## How it works

```
Browser UI (public/)  →  Node/Express server (server/index.js)
                      →  Playwright Chromium engine (server/engine.js)
                      →  checks + screenshots → JSON store (data/)
                      →  HTML report + PDF report (server/report.js)
```

One audit: validate the URL (SSRF guard, see below) → launch Chromium →
load desktop + mobile viewports → collect timings, console, network,
axe-core and DOM evidence → crawl same-domain pages and check links →
build findings and scores → store the result → serve the report as a
single-file HTML page (screenshots embedded) or a paginated PDF with
footer page numbers and copyright line.

## Quick start (local — the real engine)

Prerequisites: Node.js 20+.

```bash
git clone https://github.com/MASHHOOD2019/auditdeck.git
cd auditdeck
npm install
npx playwright-core install chromium   # or set CHROMIUM_PATH to an existing Chromium
npm start                              # http://localhost:4173
```

Open the local URL, enter a site you own or have permission to test, and
run the audit. Results, history and report downloads (HTML/PDF) are in the
UI. A seeded test site with deliberate defects lives in `qa/seed-site/`
for trying the engine safely (`qa/run-qa.mjs`).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4173` | HTTP port (container hosts inject their own). |
| `CHROMIUM_PATH` | auto-detected | Path to a Chromium binary. Auto-detection checks `~/.cache/ms-playwright/chromium-*`, then `/usr/bin/chromium`. |
| `PLAYWRIGHT_CHROMIUM_PATH` | — | Alternative Chromium path override. |
| `AUDITDECK_DATA_DIR` | `./data` | Audit history (`audits.json`) and screenshots (`shots/`). |

Fonts: Inter and JetBrains Mono load from the Google Fonts CDN; the CSS
font stacks fall back to `system-ui` / DejaVu Sans and `ui-monospace` /
DejaVu Sans Mono, so the UI stays fully usable offline or if the CDN is
blocked (no Inter/JetBrains/Geist files were available on the build
machine to vendor locally).

Built-in limits: 10 audit starts per 10 minutes per IP, max 2 concurrent
audits, crawl capped at 25 pages / depth 2.

## API

- `GET /health` — service status, Chromium availability, running count.
- `POST /api/audit` `{ "url": "https://example.com" }` → `202 { "id": "…" }`
- `GET /api/audit/:id` — status, steps and full result.
- `GET /api/history` — past audits, newest first, with `severityCounts`
  (`critical`/`high`/`medium`/`low`, `null` unless the audit finished)
  and `findingsCount` per audit.
- `GET /api/audit/:id/report.html` / `report.pdf` — downloadable reports
  (`409` while the audit is still running).

## Deployment — honest hosting notes

AuditDeck is a **long-running container workload**, not a serverless
function: each audit holds a Chromium process for minutes and writes
screenshots and PDFs to disk. Static hosting (e.g. GitHub Pages) can only
ever show the labelled sample UI, and serverless functions would need a
rewrite plus stateless job storage — neither runs this engine as-is.

- **Docker:** `docker build -t auditdeck . && docker run -p 4173:4173 auditdeck`
  (Chromium and its OS dependencies are installed in the image).
- **Render:** `render.yaml` blueprint included. Free-plan reality: 512 MB
  RAM is borderline for Chromium (one audit at a time, heavy sites may run
  out of memory), the service spins down after ~15 minutes idle with a
  ~1 minute cold start, and the filesystem is ephemeral, so history and
  screenshots vanish on restart — download reports promptly.
- **What it actually wants:** a small always-on container/VM with 1–2 GB
  RAM and a persistent volume for `AUDITDECK_DATA_DIR`.

## Security notes

- Only `http`/`https` URLs are accepted; private, loopback, link-local and
  cloud-metadata targets are blocked by an SSRF guard.
- Rate limits and concurrency caps are on by default (above).
- No credentials are collected or accepted; audits are unauthenticated,
  public-page checks.
- Audit data stays in your own `data/` directory — nothing is sent to a
  third party by this app.
- Only audit sites you own or have permission to test.

## Honest limits

- Bot-protected or very heavy sites may render differently or fail.
- Audits are point-in-time snapshots, not continuous monitoring.
- Automated checks complement manual QA; they do not replace it.
- On small (512 MB) hosts, run one audit at a time.

## Roadmap (planned, no dates promised)

- Hosted live engine on a 1–2 GB container.
- Audit history trends and scheduled re-audits.
- More checks (structured data, image optimisation, third-party weight).

## Contributing

Bug reports welcome via GitHub issues: include the audited URL (only if it
is yours to share), expected vs actual behaviour, and the AuditDeck
version. Findings about third-party sites belong with those site owners,
not in public issues.

## License

[MIT](LICENSE) © 2026 Mashhood Ali.

---

© Mashhood Ali · Developed by Mashhood Ali · AuditDeck
GitHub [@MASHHOOD2019](https://github.com/MASHHOOD2019) ·
LinkedIn [mashhood-ali-514862296](https://www.linkedin.com/in/mashhood-ali-514862296/)
