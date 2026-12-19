# AuditDeck — QA Checklist

Owner: Mashhood Ali. Scope: seeded-fault site, goal-picture screens, report
PDF/HTML, accent picker, animations / reduced motion.
Rule: no screen or finding is "done" from a claim — open the proof, compare
against the goal picture / seeded fault, then tick the box.

## How to run

```bash
# terminal 1 — seeded site (faulty home + good control page)
node qa/serve-seed.mjs            # http://localhost:4180/  and  /good.html

# terminal 2 — AuditDeck itself must be running on http://localhost:4173

# terminal 3 — automated end-to-end asserts (PASS/FAIL/WARN per assert)
node qa/run-qa.mjs
QA_AUDIT_GOOD=1 node qa/run-qa.mjs   # also audits the clean good.html control
```

Overrides if routes/ports differ: `AUDITDECK_URL`, `SEED_URL`,
`AUDITDECK_AUDIT_PATH`, `AUDITDECK_POLL_PATH=/api/audits/{id}`,
`AUDITDECK_PDF_PATH`, `AUDITDECK_HTML_PATH`, `QA_TIMEOUT_MS`.
If the seeded site is not up, `run-qa.mjs` starts `serve-seed.mjs` itself
(`QA_NO_AUTOSTART=1` disables). Exit code 0 = no FAILs (WARNs allowed).

---

## 1. Seeded faults → expected AuditDeck findings

Seeded site: `qa/seed-site/` served by `qa/serve-seed.mjs` (port 4180).
Audit target: `http://localhost:4180/`. Every fault below is deliberate and
labelled `QA SEEDED FAULT` in the HTML source. A finding passes only if it
names the fault **and** shows evidence (quote / URL / selector / status code),
not a generic warning.

| # | Seeded fault (where) | Expected AuditDeck finding | Evidence it must show | Auto-assert in `run-qa.mjs` |
|---|---|---|---|---|
| 1 | Broken link → `/definitely-missing-page-404.html`, server returns real HTTP 404 (nav, `index.html`) | Broken link finding | The exact URL + HTTP 404 + page it was found on | `broken link 404 finding` |
| 2 | `console.error('QA seeded console error: checkout widget failed to initialise')` (inline script) | Console error finding | The exact console message | `console.error finding` |
| 3 | `throw new Error('QA seeded thrown error: pricing widget crashed')` after 100 ms | Thrown / uncaught page error finding (separate from #2, not merged away) | The exact error message | `thrown / page error finding` |
| 4 | No `<meta name="description">` on home page (present on `good.html`/`pricing.html`) | Missing meta description (SEO basics) | Page URL; must NOT flag `good.html` | `missing meta description finding` |
| 5 | 3 product `<img>` with **no alt attribute** (a 4th image has alt as control) | Images missing alt text, count ≥ 3 | Image `src`s / selectors; control image with alt not flagged | `images missing alt finding` |
| 6 | `.low-contrast` text `#bdbdbd` on `#ffffff` (~1.9:1) | Low contrast / accessibility basics finding | Ratio vs required 4.5:1, element/selector. Wording must say automated basics, never "WCAG compliant/certified" | `low contrast finding` |
| 7 | `.mobile-overflow-600` fixed `width:600px` div | Mobile overflow / horizontal scroll at 390px | Element + 600px vs viewport width; visible in mobile screenshot | `mobile overflow finding` |
| 8 | Hero "Free delivery on all orders" vs pricing "Delivery $6.95" (home `#pricing` + `pricing.html`) | Claims mismatch — delivery | **Both quotes verbatim** with their pages/sections | `claims mismatch — free delivery vs $6.95` |
| 9 | Hero "Free to start" vs pricing "Pro $99" (home `#pricing` + `pricing.html`) | Claims mismatch — price/free claim | **Both quotes verbatim** with their pages/sections | `claims mismatch — free to start vs Pro $99` |
| 10 | Optional: `/slow.js` + `/slow.svg` delayed ~1500 ms by `serve-seed.mjs` | Performance note: slow resource / load timing | Resource URL + ms. WARN only in automation, never blocks release alone | `slow resource / performance noted (optional)` |

Control page — `http://localhost:4180/good.html` (meta description, alt text,
dark-on-white contrast, responsive `width:100%;max-width:600px`, consistent
"Pro $99" / "Delivery $6.95", no console errors, no broken links):

- [ ] Auditing `good.html` produces **none** of findings 1–9 (no false positives).
- [ ] Score for `good.html` is clearly higher than for the faulty home page.
- [ ] Re-running the faulty audit gives the same findings (no flaky drops,
      especially the 100 ms thrown error and the 404).
- [ ] Desktop (1440) + mobile (390) screenshots of the seeded site are real
      captures of the seeded pages, and the 600px overflow is visible/cut off
      in the mobile shot.
- [ ] Blocked/unreachable target (e.g. `http://localhost:9/`) shows an honest
      failure state — what was checked, what was not — never a fake success.

---

## 2. Goal-picture screens checklist (12 screens)

For each screen: open the goal picture beside the live screen at the same
viewport, compare, tick only what actually matches. Shared bar for all 12:
bold colour (not washed out), visible glass/blur over real content behind it,
one accent only, dense real data (real URLs, real numbers, uneven row
lengths — no fake logos/testimonials/stock), no purple/indigo gradient, no
emoji icons, text contrast ≥ 4.5:1, founder credit "Mashhood Ali" where the
goal picture shows it.

- [ ] **1. Landing** — left-aligned hero, URL input is the hero object,
      "Run audit" primary button in accent, real dashboard/report preview
      bleeding off edge, glass sticky nav blurred over content, no centred
      hero / pill badge / three identical feature cards.
- [ ] **2. Audit running** — real engine steps tick in order with real
      durations (no fake %), evidence thumbnails stream in, console lines
      visible, cancel works, loading ends in soft crossfade to results.
- [ ] **3. Overview dashboard** — score ring with formula caption, KPI numbers
      (pages, broken links, console errors, LCP), severity counts with text
      labels, findings table, Download PDF (accent) + HTML report (ghost).
- [ ] **4. Findings list** — severity filter chips with real counts, 40px
      table rows, mono evidence column truncated, row hover + chevron,
      empty state designed ("no findings" ≠ blank page).
- [ ] **5. Finding detail** — breadcrumb, severity + reason, exact evidence
      quote + source URL + status, screenshot with annotation rectangle on
      the faulty element, "why it matters", "how to fix" steps, prev/next.
- [ ] **6. Screenshots compare** — desktop 1440 + mobile 390 captures in
      hairline frames with viewport/timestamp captions, Desktop/Mobile/Both
      glass segmented toggle, drag compare slider, zoom, filmstrip.
- [ ] **7. Performance** — mono metric table (TTFB/FCP/LCP/CLS), "lab only,
      no field data" honesty label, waterfall with slowest resource in
      accent, resource table right-aligned KB/ms, no rainbow gauges.
- [ ] **8. Accessibility** — honest banner "automated checks catch part of
      issues, not WCAG certification", rule/impact/selector table, contrast
      ratio vs required (e.g. 1.9:1 vs 4.5:1 for the seeded page), screenshot
      with outline on the low-contrast element.
- [ ] **9. Claims mismatch** — two evidence quote panels side by side
      ("Free delivery on all orders" vs "Delivery $6.95" on the seeded run),
      MISMATCH verdict stamp, plain-English explanation, suggested fix
      wording, confidence + pages-checked count.
- [ ] **10. Report modal / download** — dark glass sheet over blurred
      dashboard, PDF preview pages, download button progress→check morph,
      toast on completion, both PDF and HTML offered.
- [ ] **11. PDF report (A4)** — see section 3; cover + findings pages match
      the goal picture's editorial layout, footer with copyright + page no.
- [ ] **12. Mobile app (390px)** — glass bottom nav blurred over scrolling
      findings, compact score header, severity chips horizontally scrollable,
      56px rows, full-width 48px "Download PDF report", safe-area spacing,
      no horizontal overflow anywhere in AuditDeck itself.

Per-screen checks (repeat for each of the 12):

- [ ] Matches goal picture layout/hierarchy at desktop and, where relevant, 390px.
- [ ] Real seeded-audit data shown (not placeholder/sample numbers) after a real run.
- [ ] Loading, empty, and error states exist and are honest.
- [ ] Keyboard: focus visible, tab order sane, Esc closes modal/lightbox.
- [ ] Screenshot proof captured and opened before ticking (build-proof loop).

---

## 3. Report PDF / HTML checks

Run against the seeded faulty site so contents are known in advance.

PDF:

- [ ] Downloads from the UI and from the API route; file opens on desktop + phone.
- [ ] Size > 10 KB and starts with `%PDF` (auto-asserted).
- [ ] Contains searchable "Mashhood Ali" copyright/developer credit, e.g.
      `© 2026 Mashhood Ali · Developed by Mashhood Ali · AuditDeck` in footer
      (auto-asserted over raw + inflated streams; embed real text/metadata,
      not only a rasterised image of the words).
- [ ] Cover: audited site name + URL, date, score, contents with page numbers.
- [ ] Findings section lists seeded faults 1–9 with severity, evidence quotes
      (both sides of each claims mismatch), and fix steps.
- [ ] Desktop + mobile screenshots embedded and legible, not blank/black boxes.
- [ ] Multi-page A4, page numbers, no clipped text/tables, print-ready.

HTML:

- [ ] Downloads; size > 10 KB (auto-asserted).
- [ ] Single file, works fully offline (screenshots embedded, e.g. base64) —
      test with network off.
- [ ] Contains "Mashhood Ali" + copyright mark/word (auto-asserted).
- [ ] Mentions seeded findings incl. 404/broken link and "Free delivery"
      claims mismatch (auto-asserted).
- [ ] Same score/findings as the in-app result and the PDF (no drift between
      the three), readable at 390px with no horizontal overflow.

---

## 4. Accent picker checks

- [ ] Picker is findable (settings/nav) and shows the current accent selected.
- [ ] Choosing each swatch recolours **only** accent elements (primary CTA,
      active nav, focus ring, score arc, links/highlights) — severity/data
      colours and neutrals unchanged; still exactly one accent on screen.
- [ ] Accent stays punctuation (< ~5% of pixels), never a background flood;
      text on accent buttons remains readable (≥ 4.5:1) for every swatch.
- [ ] Choice persists across reload and across screens (landing → dashboard →
      finding detail → report modal); no flash of the old accent on load.
- [ ] Report PDF/HTML either follows the chosen accent or is deliberately
      fixed-brand — whichever is intended, verify it matches and is consistent
      between PDF and HTML.
- [ ] Keyboard operable: swatches reachable by Tab, selectable with
      Enter/Space, selected state announced (aria-pressed/checked), focus ring
      visible in the new accent.
- [ ] Reset/default option returns to the shipped default accent.

---

## 5. Animations / reduced-motion checks

Normal motion (each screen has its named animation; motion decorates arrival,
never delays reading data):

- [ ] Landing: scroll reveals (opacity + translateY + blur-in), pinned/scrubbed
      dashboard, sticky glass nav shrink — smooth, no jank, once-only reveals.
- [ ] Audit running: steps stagger in as the **real** engine completes them,
      console scramble/decode, thumbnails fly into grid, soft crossfade to results.
- [ ] Overview: score ring counts up once (~600 ms ease-out), findings rows
      stagger blur-in (≤ 8 items), severity chips slide the active pill.
- [ ] Finding detail: shared-element expand from row, evidence highlight sweep,
      annotation rectangle draws in on the screenshot.
- [ ] Screenshots: drag compare slider with momentum, segmented toggle pill
      slides, zoom lens on hover, filmstrip drag.
- [ ] Report modal: sheet rises over blurred dashboard, preview pages stagger,
      download progress→check morph, toast slides up and auto-dismisses.
- [ ] Max ~3 concurrent animations per viewport; GPU-only properties
      (transform/opacity/filter); no layout-thrash or content jumping (CLS).

Reduced motion (`prefers-reduced-motion: reduce` — test via OS setting and
DevTools emulation):

- [ ] Scroll smoothing/parallax/pinned scrub OFF; content reachable by plain scroll.
- [ ] Scramble text, mesh drift, stagger, count-up OFF — final values shown
      immediately (score, steps, findings all present without waiting).
- [ ] Only short opacity fades (≤ 150 ms) remain; modal/toast appear without
      travel; drag slider still works by direct manipulation.
- [ ] Nothing is hidden waiting for an animation that never runs (no
      opacity:0 content stuck invisible).
- [ ] Toggling the OS setting mid-session is respected on next screen load.

---

## Sign-off

- [ ] `node qa/run-qa.mjs` → 0 FAIL (WARNs listed and accepted in writing).
- [ ] All 12 screens compared against goal pictures with proof screenshots.
- [ ] PDF + HTML reports opened and checked (section 3), incl. offline HTML.
- [ ] Accent picker + reduced motion checked (sections 4–5).
- [ ] Honest list of what was **not** verified, attached to the delivery note.
