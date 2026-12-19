import fs from 'node:fs';
import path from 'node:path';
import { esc, truncate } from './util.js';

const SEV_COLOR = { critical: '#dc2626', high: '#ea580c', medium: '#d97706', low: '#2563eb' };
const fmtMs = (v) => (v == null ? 'not measured' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`);
const yesNo = (v) => (v ? 'Present' : 'Missing');

function shotBase64(shotsDir, shotUrl) {
  if (!shotUrl) return null;
  try {
    const file = path.join(shotsDir, path.basename(shotUrl));
    return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
}

export function renderReportHtml(record, shotsDir, { forPdf = false } = {}) {
  const r = record.result || {};
  const date = new Date(record.finishedAt || record.createdAt || Date.now());
  const dateStr = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const year = date.getFullYear();
  const site = r.siteName || new URL(record.url).hostname;
  const desktop = shotBase64(shotsDir, r.screenshots?.desktop);
  const mobile = shotBase64(shotsDir, r.screenshots?.mobile);
  const cats = r.categoryScores || {};
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of r.findings || []) if (counts[f.severity] != null) counts[f.severity]++;

  const scoreCell = (label, v) => `<div class="score"><div class="score-num" style="color:${v == null ? '#666' : v >= 90 ? '#16a34a' : v >= 70 ? '#d97706' : v >= 50 ? '#ea580c' : '#dc2626'}">${v ?? '—'}</div><div class="score-label">${label}</div></div>`;

  const findingsHtml = (r.findings || []).map((f) => `
    <article class="finding" id="finding-${esc(f.id)}">
      <h3><span class="sev" style="background:${SEV_COLOR[f.severity] || '#666'}">${esc(f.severity)}</span>
      ${esc(f.id)} · ${esc(f.title)} <span class="cat">(${esc(f.category)})</span></h3>
      <p><strong>Evidence:</strong> ${esc(f.evidence)}</p>
      <p><strong>Why it matters:</strong> ${esc(f.why)}</p>
      <p><strong>Fix:</strong> ${esc(f.fix)}</p>
      <p class="pages"><strong>Pages:</strong> ${(f.pages || []).map((p) => esc(p)).join('<br>') || esc(record.url)}</p>
    </article>`).join('') || '<p>No findings — nothing measurable was wrong in the checks AuditDeck ran. That is not a guarantee the site is flawless.</p>';

  const resourcesHtml = (r.performance?.resources || []).slice(0, 50).map((x) => `<tr><td class="mono">${esc(truncate(x.url, 110))}</td><td>${esc(x.type)}</td><td>${x.status}</td><td>${x.sizeKb} KB</td><td>${x.durationMs == null ? '—' : `${x.durationMs} ms`}</td></tr>`).join('');
  const violationsHtml = (r.accessibility?.violations || []).map((v) => `<tr><td class="mono">${esc(v.id)}</td><td>${esc(v.impact)}</td><td>${esc(v.help)}</td><td>${v.nodes}</td><td class="mono">${esc(v.selector || '—')}</td></tr>`).join('');
  const brokenHtml = (r.links?.broken || []).map((b) => `<tr><td class="mono">${esc(b.url)}</td><td>${b.status || 'no response'}</td><td class="mono">${esc(b.fromPage)}</td></tr>`).join('');
  const claimsHtml = (r.claims?.mismatches || []).map((m) => `<article class="finding"><p><strong>Claim A</strong> (${esc(m.urlA)}): “${esc(m.claimA)}”</p><p><strong>Claim B</strong> (${esc(m.urlB)}): “${esc(m.claimB)}”</p><p><strong>Problem:</strong> ${esc(m.explanation)}</p></article>`).join('') || '<p>No conflicting price, free-offer or opening-hours claims were detected across the crawled pages.</p>';

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AuditDeck Report — ${esc(site)} — ${esc(dateStr)}</title>
<style>
  @page { size: A4; margin: 18mm 15mm 20mm;
    ${forPdf ? '/* PDF footer comes from the Playwright footer template */' : `@bottom-left { content: "Copyright © ${year} Mashhood Ali · AuditDeck"; font-size: 9pt; color: #666; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 9pt; color: #666; }`} }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111827; line-height: 1.55; margin: 0 auto; max-width: 880px; padding: 32px 24px 64px; }
  h1 { font-size: 34px; margin: 0 0 8px; } h2 { font-size: 24px; margin: 40px 0 12px; border-bottom: 3px solid #6d28d9; padding-bottom: 6px; page-break-after: avoid; }
  h3 { font-size: 17px; margin: 0 0 8px; } a { color: #6d28d9; }
  .cover { text-align: center; padding: 72px 16px 48px; page-break-after: always; }
  .brand { font-size: 15px; letter-spacing: 3px; text-transform: uppercase; color: #6d28d9; font-weight: 700; }
  .cover .url { font-size: 18px; word-break: break-all; } .cover .date { color: #4b5563; margin-top: 24px; }
  .big-score { font-size: 96px; font-weight: 800; line-height: 1; margin: 32px 0 4px; color: ${r.score >= 90 ? '#16a34a' : r.score >= 70 ? '#d97706' : r.score >= 50 ? '#ea580c' : '#dc2626'}; }
  .scores { display: flex; gap: 12px; flex-wrap: wrap; margin: 16px 0; }
  .score { flex: 1 1 140px; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px; text-align: center; }
  .score-num { font-size: 40px; font-weight: 800; } .score-label { color: #4b5563; font-size: 13px; text-transform: uppercase; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0 20px; font-size: 13px; }
  th, td { border: 1px solid #e5e7eb; padding: 7px 9px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f5f3ff; } .mono { font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .finding { border: 1px solid #e5e7eb; border-left: 5px solid #6d28d9; border-radius: 8px; padding: 16px 18px; margin: 14px 0; page-break-inside: avoid; }
  .sev { color: #fff; border-radius: 999px; padding: 2px 10px; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; vertical-align: middle; }
  .cat { color: #6b7280; font-weight: 400; font-size: 14px; } .pages { color: #4b5563; font-size: 13px; word-break: break-all; }
  figure { margin: 16px 0; text-align: center; page-break-inside: avoid; }
  figure img { max-width: 100%; border: 1px solid #e5e7eb; border-radius: 10px; }
  figure.mobile img { max-width: 320px; } figcaption { color: #4b5563; font-size: 13px; margin-top: 8px; }
  .toc li { margin: 6px 0; } .note { background: #f5f3ff; border-radius: 8px; padding: 14px 16px; }
  footer.doc { margin-top: 56px; border-top: 1px solid #e5e7eb; padding-top: 16px; color: #4b5563; font-size: 13px; text-align: center; }
  @media print { body { padding: 0; max-width: none; } a { color: inherit; text-decoration: none; } }
</style></head><body>

<section class="cover">
  <div class="brand">AuditDeck · Website Audit Report</div>
  <h1>${esc(site)}</h1>
  <div class="url">${esc(record.url)}</div>
  <div class="big-score">${r.score ?? '—'}</div>
  <div>Overall score / 100</div>
  <div class="scores">${scoreCell('Performance', cats.performance)}${scoreCell('Accessibility', cats.accessibility)}${scoreCell('SEO', cats.seo)}${scoreCell('Best Practices', cats.bestPractices)}</div>
  <p>${counts.critical} critical · ${counts.high} high · ${counts.medium} medium · ${counts.low} low findings · ${r.pagesCrawled ?? 0} page(s) crawled · ${r.links?.checked ?? 0} links checked</p>
  <p class="date">Audited on ${esc(dateStr)}<br>Developed by Mashhood Ali · AuditDeck<br>Copyright © ${year} Mashhood Ali</p>
</section>

<h2 id="toc">Contents</h2>
<ol class="toc">
  <li><a href="#summary">Executive summary</a></li>
  <li><a href="#screenshots">Screenshots (desktop &amp; mobile)</a></li>
  <li><a href="#findings">Findings in detail</a></li>
  <li><a href="#performance">Performance measurements</a></li>
  <li><a href="#seo">SEO checks</a></li>
  <li><a href="#accessibility">Accessibility (axe-core)</a></li>
  <li><a href="#links">Links</a></li>
  <li><a href="#claims">Claims &amp; pricing consistency</a></li>
  <li><a href="#security">Security headers</a></li>
  <li><a href="#errors">Console errors &amp; failed requests</a></li>
  <li><a href="#method">Method &amp; scoring formula</a></li>
</ol>

<h2 id="summary">1. Executive summary</h2>
<p>AuditDeck loaded <strong>${esc(record.url)}</strong> in a real Chromium browser at desktop (1440×900) and mobile (390×844) sizes, measured timing and layout shift, ran axe-core accessibility rules, crawled up to 25 same-domain pages (depth 2), checked ${r.links?.checked ?? 0} links, and compared price / free-offer / opening-hours claims across pages.</p>
<p>The site scored <strong>${r.score ?? '—'}/100</strong> overall (Performance ${cats.performance ?? '—'}, Accessibility ${cats.accessibility ?? '—'}, SEO ${cats.seo ?? '—'}, Best Practices ${cats.bestPractices ?? '—'}), with ${(r.findings || []).length} finding(s): ${counts.critical} critical, ${counts.high} high, ${counts.medium} medium, ${counts.low} low. Fix critical and high findings first — each one below states the measured evidence, why it matters, and the fix.</p>
${r.error ? `<p class="note"><strong>Audit error:</strong> ${esc(r.error)}</p>` : ''}

<h2 id="screenshots">2. Screenshots</h2>
${desktop ? `<figure><img alt="Desktop screenshot of ${esc(site)}" src="${desktop}"><figcaption>Desktop viewport 1440×900 — ${esc(record.url)}</figcaption></figure>` : '<p>Desktop screenshot unavailable.</p>'}
${mobile ? `<figure class="mobile"><img alt="Mobile screenshot of ${esc(site)}" src="${mobile}"><figcaption>Mobile viewport 390×844 — ${esc(record.url)}</figcaption></figure>` : '<p>Mobile screenshot unavailable.</p>'}
${(r.mobileOverflow || []).length ? `<p class="note"><strong>Mobile overflow:</strong> ${r.mobileOverflow.length} element(s) extend past the 390px viewport, e.g. <span class="mono">${esc(r.mobileOverflow[0].selector)}</span> reaching ${r.mobileOverflow[0].right}px.</p>` : '<p>No horizontal overflow was detected at the 390px mobile viewport.</p>'}

<h2 id="findings">3. Findings in detail</h2>
${findingsHtml}

<h2 id="performance">4. Performance measurements</h2>
<table><tr><th>Metric</th><th>Measured</th><th>Good</th></tr>
<tr><td>Time to First Byte (TTFB)</td><td>${fmtMs(r.performance?.ttfb)}</td><td>&lt; 800 ms</td></tr>
<tr><td>First Contentful Paint (FCP)</td><td>${fmtMs(r.performance?.fcp)}</td><td>&lt; 1.8 s</td></tr>
<tr><td>Largest Contentful Paint (LCP)</td><td>${fmtMs(r.performance?.lcp)}</td><td>&lt; 2.5 s</td></tr>
<tr><td>Cumulative Layout Shift (CLS)</td><td>${r.performance?.cls ?? 'not measured'}</td><td>&lt; 0.1</td></tr>
<tr><td>Load event</td><td>${fmtMs(r.performance?.loadTime)}</td><td>—</td></tr>
<tr><td>Requests</td><td>${r.performance?.requests ?? 0}</td><td>fewer is better</td></tr>
<tr><td>Total transferred (Content-Length)</td><td>${r.performance?.totalKb ?? 0} KB</td><td>&lt; 1.5 MB</td></tr></table>
<h3>Largest resources</h3>
<table><tr><th>URL</th><th>Type</th><th>Status</th><th>Size</th><th>Duration</th></tr>${resourcesHtml || '<tr><td colspan="5">No resources recorded.</td></tr>'}</table>

<h2 id="seo">5. SEO checks</h2>
<table><tr><th>Check</th><th>Result</th></tr>
<tr><td>Title</td><td>${esc(r.seo?.title || 'Missing')}</td></tr>
<tr><td>Meta description</td><td>${esc(r.seo?.metaDescription || 'Missing')}</td></tr>
<tr><td>H1 count</td><td>${r.seo?.h1Count ?? 0}${r.seo?.h1Text ? ` — “${esc(r.seo.h1Text)}”` : ''}</td></tr>
<tr><td>Images missing alt</td><td>${r.seo?.imagesMissingAlt ?? 0} of ${r.seo?.imagesTotal ?? 0}</td></tr>
<tr><td>Canonical</td><td>${esc(r.seo?.canonical || 'Missing')}</td></tr>
<tr><td>Viewport</td><td>${esc(r.seo?.viewport || 'Missing')}</td></tr>
<tr><td>Language (lang)</td><td>${esc(r.seo?.lang || 'Missing')}</td></tr>
<tr><td>Open Graph image</td><td>${esc(r.seo?.ogImage || 'Missing')}</td></tr></table>

<h2 id="accessibility">6. Accessibility (axe-core)</h2>
${violationsHtml ? `<table><tr><th>Rule</th><th>Impact</th><th>Problem</th><th>Elements</th><th>First selector</th></tr>${violationsHtml}</table>` : '<p>axe-core reported no violations on the homepage.</p>'}
${r.accessibility?.error ? `<p class="note">${esc(r.accessibility.error)}</p>` : ''}

<h2 id="links">7. Links</h2>
<p>Checked ${r.links?.checked ?? 0} unique link(s) found across ${r.pagesCrawled ?? 0} crawled page(s); ${(r.links?.broken || []).length} broken.</p>
${brokenHtml ? `<table><tr><th>Broken URL</th><th>Status</th><th>Linked from</th></tr>${brokenHtml}</table>` : '<p>No broken links were found among those checked.</p>'}

<h2 id="claims">8. Claims &amp; pricing consistency</h2>
${claimsHtml}

<h2 id="security">9. Security headers</h2>
<table><tr><th>Header</th><th>Result</th></tr>
<tr><td>HTTPS</td><td>${r.headers?.https ? 'Yes' : 'No'}</td></tr>
<tr><td>Strict-Transport-Security</td><td>${esc(r.headers?.hsts || 'Missing')}</td></tr>
<tr><td>Content-Security-Policy</td><td>${r.headers?.csp ? esc(truncate(r.headers.csp, 200)) : 'Missing'}</td></tr>
<tr><td>X-Content-Type-Options</td><td>${esc(r.headers?.xContentType || 'Missing')}</td></tr>
<tr><td>Referrer-Policy</td><td>${esc(r.headers?.referrer || 'Missing')}</td></tr></table>

<h2 id="errors">10. Console errors &amp; failed requests</h2>
<h3>Console / page errors (${(r.consoleErrors || []).length})</h3>
${(r.consoleErrors || []).length ? `<ul>${r.consoleErrors.map((e) => `<li class="mono">${esc(e)}</li>`).join('')}</ul>` : '<p>None recorded.</p>'}
<h3>Failed requests (${(r.failedRequests || []).length})</h3>
${(r.failedRequests || []).length ? `<table><tr><th>URL</th><th>Status</th><th>Error</th></tr>${r.failedRequests.map((f) => `<tr><td class="mono">${esc(f.url)}</td><td>${f.status}</td><td>${esc(f.error)}</td></tr>`).join('')}</table>` : '<p>None recorded.</p>'}

<h2 id="method">11. Method &amp; scoring formula</h2>
<p class="note">${esc(r.scoreFormula || '')}</p>
<p>Measurements come from one real Chromium load per viewport on ${esc(dateStr)} plus a same-domain crawl (max 25 pages, depth 2) and link checks (max 120 links). Page weight sums measured response-body sizes (Content-Length when present, otherwise the downloaded body); resources whose body could not be read count as 0 KB, so the total is a floor, not an exact byte count. A single load cannot capture every visitor's device, network or logged-in state; treat timings as a reproducible sample, not a guarantee. Findings only claim what was measured — if a check could not run, the report says so instead of inventing a result.</p>

<footer class="doc">
  <p>AuditDeck — developed by Mashhood Ali.<br>
  Copyright © ${year} Mashhood Ali. All rights reserved. This report was generated by AuditDeck for ${esc(site)} (${esc(record.url)}) on ${esc(dateStr)}.</p>
</footer>
</body></html>`;
}

export async function renderReportPdf(record, shotsDir, chromiumPath, launchBrowser) {
  const html = renderReportHtml(record, shotsDir, { forPdf: true });
  const year = new Date(record.finishedAt || record.createdAt || Date.now()).getFullYear();
  const site = record.result?.siteName || new URL(record.url).hostname;
  const browser = await launchBrowser(chromiumPath);
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    return await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      margin: { top: '16mm', bottom: '18mm', left: '14mm', right: '14mm' },
      headerTemplate: `<div style="font-size:9px;color:#666;width:100%;padding:0 14mm;display:flex;justify-content:space-between;"><span>AuditDeck report</span><span>${esc(truncate(site, 60))}</span></div>`,
      footerTemplate: `<div style="font-size:9px;color:#666;width:100%;padding:0 14mm;display:flex;justify-content:space-between;"><span>Copyright © ${year} Mashhood Ali · Developed by Mashhood Ali · AuditDeck</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
  } finally { await browser.close().catch(() => {}); }
}
