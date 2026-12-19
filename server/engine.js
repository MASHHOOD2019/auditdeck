import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { validatePublicUrl, isBlockedHostLiteral, allowLocal, fetchWithTimeout, mapLimit, describeFetchError, clampScore, round, truncate } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AXE_PATH = path.join(__dirname, '..', 'node_modules', 'axe-core', 'axe.min.js');
const NAV_TIMEOUT = 45000;

export const STEP_NAMES = [
  'Validate URL & security headers',
  'Desktop capture (1440×900)',
  'Mobile capture (390×844)',
  'Performance timing',
  'SEO & accessibility (axe-core)',
  'Crawl pages & check links',
  'Claims & pricing consistency',
  'Scoring & findings',
];

export function emptyResult() {
  return {
    score: null,
    scoreFormula: 'Overall = 0.35·Performance + 0.25·Accessibility + 0.20·SEO + 0.20·Best Practices. Each category starts at 100 and loses points only for measured problems (see findings); scores are clamped to 0–100.',
    categoryScores: { performance: null, accessibility: null, seo: null, bestPractices: null },
    findings: [],
    screenshots: { desktop: null, mobile: null },
    performance: { ttfb: null, fcp: null, lcp: null, cls: null, loadTime: null, requests: 0, totalKb: 0, resources: [] },
    seo: { title: null, metaDescription: null, h1Count: 0, imagesMissingAlt: 0, canonical: null, viewport: null, lang: null },
    accessibility: { violations: [] },
    links: { checked: 0, broken: [] },
    claims: { mismatches: [] },
    headers: { https: false, hsts: null, csp: null, xContentType: null, referrer: null },
    pagesCrawled: 0,
    siteName: null,
    consoleErrors: [],
    failedRequests: [],
    mobileOverflow: [],
    error: null,
  };
}

async function launch(chromiumPath) {
  if (!chromiumPath) throw new Error('Chromium executable not found. Set CHROMIUM_PATH to a Playwright Chromium binary.');
  // Respect an egress proxy from the environment via the loopback bridge
  // (see startProxyBridge). Credentials are never logged or stored.
  let proxy; let bridge = null;
  const proxyEnv = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (proxyEnv) {
    try {
      bridge = await startProxyBridge(new URL(proxyEnv));
      // '<-loopback>' removes Chromium's implicit loopback bypass, forcing
      // loopback through the bridge (which refuses private targets) — the
      // hardened default. With the dev-only AUDITDECK_ALLOW_LOCAL=1 flag the
      // seeded localhost site must instead bypass the proxy entirely.
      proxy = { server: `http://127.0.0.1:${bridge.port}`,
        bypass: allowLocal() ? 'localhost,127.0.0.1,[::1]' : '<-loopback>' };
    } catch { bridge = null; /* malformed proxy env: launch without it */ }
  }
  const browser = await chromium.launch({
    executablePath: chromiumPath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    ...(proxy ? { proxy } : {}),
  });
  browser.__auditdeckProxied = Boolean(bridge);
  if (bridge) browser.on('disconnected', () => bridge.close());
  return browser;
}

/** Block sub-resource requests to local/private literal hosts. */
async function guardContext(context) {
  await context.route('**/*', (route) => {
    try {
      const u = new URL(route.request().url());
      if (['http:', 'https:'].includes(u.protocol) && isBlockedHostLiteral(u.hostname)) return route.abort('blockedbyclient');
    } catch { /* data:/blob: etc. */ }
    return route.continue();
  });
}

function wirePage(page, bag) {
  page.on('console', (msg) => { if (msg.type() === 'error') bag.consoleErrors.push(truncate(msg.text(), 300)); });
  page.on('pageerror', (err) => bag.consoleErrors.push(truncate(`Page error: ${err.message}`, 300)));
  page.on('requestfailed', (req) => bag.failedRequests.push({ url: truncate(req.url(), 300), status: 0, error: req.failure()?.errorText || 'request failed' }));
  page.on('response', (res) => {
    const req = res.request();
    const len = Number(res.headers()['content-length'] || 0);
    const entry = { url: truncate(res.url(), 300), type: req.resourceType(), status: res.status(), sizeKb: round(len / 1024, 1) ?? 0, durationMs: null };
    bag.resources.push(entry);
    bag.timingRefs.push({ entry, req });
    if (!len) {
      // Chunked/compressed responses often lack Content-Length; measure the
      // actual body so page weight is real instead of 0.
      bag.sizePromises.push((async () => {
        try { const body = await res.body(); entry.sizeKb = round(body.length / 1024, 1) ?? 0; } catch { /* body unavailable */ }
      })());
    }
    if (res.status() >= 400) bag.failedRequests.push({ url: truncate(res.url(), 300), status: res.status(), error: `HTTP ${res.status()}` });
  });
}

async function gotoPage(page, url) {
  let response;
  try {
    response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
  } catch (err) {
    const m = String(err.message || err);
    if (/ERR_NAME_NOT_RESOLVED/.test(m)) throw new Error(`DNS lookup failed for ${new URL(url).hostname} — the domain does not resolve.`);
    if (/ERR_CONNECTION_REFUSED/.test(m)) throw new Error(`Connection refused by ${new URL(url).hostname}.`);
    if (/ERR_CERT|SSL/.test(m)) throw new Error(`TLS/certificate error loading ${url}.`);
    if (/ERR_TUNNEL|ERR_PROXY|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE/.test(m)) throw new Error(`Connection to ${new URL(url).hostname} was blocked or reset — the site (or a network proxy) may be refusing automated browsers.`);
    if (/Timeout/.test(m)) throw new Error(`Timed out after ${NAV_TIMEOUT / 1000}s loading ${url}. The site may be very slow or blocking automated browsers.`);
    throw new Error(truncate(m.split('\n')[0], 300));
  }
  // Let late resources / LCP / CLS settle, but never hang the audit on it.
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(1200);
  return response;
}

const PERF_INIT = () => {
  window.__auditdeck = { lcp: null, cls: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__auditdeck.lcp = e.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch { /* unsupported */ }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__auditdeck.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { /* unsupported */ }
};

async function readPerformance(page, bag) {
  await Promise.race([
    Promise.allSettled(bag.sizePromises),
    new Promise((res) => setTimeout(res, 5000)),
  ]);
  for (const { entry, req } of bag.timingRefs) {
    try { const t = req.timing(); if (t && t.responseEnd >= 0 && t.requestStart >= 0) entry.durationMs = Math.round(t.responseEnd - t.requestStart); } catch { /* ignore */ }
  }
  const perf = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const fcp = performance.getEntriesByType('paint').find((p) => p.name === 'first-contentful-paint');
    return {
      ttfb: nav.responseStart != null ? Math.round(nav.responseStart) : null,
      fcp: fcp ? Math.round(fcp.startTime) : null,
      lcp: window.__auditdeck?.lcp != null ? Math.round(window.__auditdeck.lcp) : null,
      cls: window.__auditdeck ? Math.round(window.__auditdeck.cls * 1000) / 1000 : null,
      loadTime: nav.loadEventEnd ? Math.round(nav.loadEventEnd) : null,
    };
  }).catch(() => ({ ttfb: null, fcp: null, lcp: null, cls: null, loadTime: null }));
  const resources = bag.resources.slice().sort((a, b) => b.sizeKb - a.sizeKb);
  return {
    ...perf,
    requests: bag.resources.length,
    totalKb: round(bag.resources.reduce((s, r) => s + (r.sizeKb || 0), 0), 1) ?? 0,
    resources: resources.slice(0, 100),
  };
}

async function readSeo(page) {
  return page.evaluate(() => {
    const meta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || null;
    const imgs = [...document.querySelectorAll('img')];
    return {
      title: document.title?.trim() || null,
      metaDescription: meta('meta[name="description"]'),
      h1Count: document.querySelectorAll('h1').length,
      h1Text: document.querySelector('h1')?.textContent?.trim().slice(0, 160) || null,
      imagesTotal: imgs.length,
      imagesMissingAlt: imgs.filter((i) => !i.hasAttribute('alt')).length,
      canonical: document.querySelector('link[rel="canonical"]')?.href || null,
      viewport: meta('meta[name="viewport"]'),
      lang: document.documentElement.getAttribute('lang'),
      ogSiteName: meta('meta[property="og:site_name"]'),
      ogTitle: meta('meta[property="og:title"]'),
      ogImage: meta('meta[property="og:image"]'),
      bodyTextLength: (document.body?.innerText || '').trim().length,
    };
  });
}

async function runAxe(page) {
  const source = fs.readFileSync(AXE_PATH, 'utf8');
  await page.addScriptTag({ content: source });
  const res = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { resultTypes: ['violations'] });
    return r.violations.map((v) => ({
      id: v.id, impact: v.impact || 'minor', help: v.help,
      nodes: v.nodes.length,
      selector: (v.nodes[0]?.target || []).join(' ') || null,
      sample: (v.nodes[0]?.html || '').slice(0, 200),
    }));
  });
  return res;
}

async function readMobileOverflow(page) {
  return page.evaluate(() => {
    // NOT window.innerWidth: with mobile emulation + overflowing content,
    // innerWidth expands to the content width (seeded 600px box -> 624),
    // hiding the overflow. clientWidth stays at the real viewport (390).
    const w = document.documentElement.clientWidth || window.innerWidth;
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > w + 1 || r.left < -1) {
        const sel = el.tagName.toLowerCase()
          + (el.id ? `#${el.id}` : '')
          + (typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
        if (seen.has(sel)) continue;
        seen.add(sel);
        out.push({ selector: sel, right: Math.round(r.right), viewportWidth: w, text: (el.textContent || '').trim().slice(0, 80) });
        if (out.length >= 20) break;
      }
    }
    return out;
  }).catch(() => []);
}

// ---------- crawl, links, claims (plain fetch; same-domain, depth ≤ 2, ≤ 25 pages) ----------

function extractLinks(html, base) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    try { const u = new URL(href, base); if (!['http:', 'https:'].includes(u.protocol)) continue; u.hash = ''; out.push(u.toString()); } catch { /* skip */ }
  }
  return out;
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ').trim();
}

// Plain-http fetches hang behind some egress proxies while https works.
// Remember such hosts (per process) so we pay that timeout only once,
// then go straight to the https version of the same URL.
const httpBrokenHosts = new Set();
async function fetchSmart(url, opts = {}) {
  const u = new URL(url);
  if (u.protocol === 'http:' && httpBrokenHosts.has(u.hostname)) {
    return fetchWithTimeout(`https://${url.slice(7)}`, opts);
  }
  try {
    return await fetchWithTimeout(url, { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? 8000, u.protocol === 'http:' ? 3500 : 8000) });
  } catch (err) {
    if (u.protocol !== 'http:') throw err;
    httpBrokenHosts.add(u.hostname);
    return fetchWithTimeout(`https://${url.slice(7)}`, opts);
  }
}

async function crawl(startUrl, seedLinks, seedText) {
  const startHost = new URL(startUrl).hostname; // same-domain = same hostname (http/https both count)
  const pages = [{ url: startUrl, text: seedText || '', depth: 0 }];
  const visited = new Set([startUrl]);
  const linkFrom = new Map(); // url -> first page that linked to it
  const queue = [];
  const noteLinks = (links, from, depth) => {
    for (const l of links) {
      if (!linkFrom.has(l)) linkFrom.set(l, from);
      let u; try { u = new URL(l); } catch { continue; }
      if (u.hostname === startHost && depth < 2 && !visited.has(l)
        && !/\.(png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip|mp4|woff2?)$/i.test(u.pathname)) {
        visited.add(l); queue.push({ url: l, depth: depth + 1 });
      }
    }
  };
  noteLinks(seedLinks, startUrl, 0);
  while (queue.length && pages.length < 25) {
    const batch = queue.splice(0, Math.min(8, 25 - pages.length));
    const fetched = await mapLimit(batch, 8, async ({ url, depth }) => {
      try {
        await validatePublicUrl(url);
        const res = await fetchSmart(url, { timeoutMs: 8000, headers: { accept: 'text/html,*/*' } });
        const type = res.headers.get('content-type') || '';
        const html = type.includes('html') ? (await res.text()).slice(0, 800000) : '';
        return { url, depth, status: res.status, html };
      } catch { return { url, depth, status: 0, html: '' }; }
    });
    for (const p of fetched) {
      pages.push({ url: p.url, text: htmlToText(p.html), depth: p.depth });
      if (p.html) noteLinks(extractLinks(p.html, p.url), p.url, p.depth);
    }
  }
  return { pages, linkFrom };
}

async function checkLinks(linkFrom) {
  const urls = [...linkFrom.keys()].slice(0, 120);
  const results = await mapLimit(urls, 12, async (url) => {
    const fromPage = linkFrom.get(url);
    try {
      const u = new URL(url);
      if (isBlockedHostLiteral(u.hostname)) return null; // never probe private hosts
      await validatePublicUrl(url);
      // GET, not HEAD: many servers/proxies hang or drop HEAD requests,
      // which would report healthy links as broken. Body is cancelled.
      const res = await fetchSmart(url, { method: 'GET', timeoutMs: 8000 });
      if (res.body) { try { await res.body.cancel(); } catch { /* ignore */ } }
      return res.status >= 400 ? { url, status: res.status, fromPage } : null;
    } catch (err) {
      // A blocked/private target is not "broken"; DNS/timeout on a public host is.
      if (/private|loopback|metadata|Local/i.test(err.message)) return null;
      return { url, status: 0, fromPage };
    }
  });
  return { checked: urls.length, broken: results.filter(Boolean) };
}

// ---------- claims / pricing consistency ----------

const PRICE_RE = /(?:[$£€]\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|GBP|EUR|dollars?|pounds?))/gi;
const PLAN_RE = /\b(starter|basic|personal|pro|professional|premium|business|growth|scale|enterprise|team|plus|standard)\b/i;
const FREE_RE = /\b(completely free|free forever|free for life|100%\s*free|\$0\b|no cost ever|always free)\b/gi;
// "Free delivery/shipping" (unconditional) vs a stated delivery charge.
const FREE_DELIVERY_RE = /\bfree\s+(?:delivery|shipping)\b[^.]{0,80}|\b(?:delivery|shipping)\s+(?:is\s+)?free\b[^.]{0,80}/gi;
// Conditional free delivery ("free delivery on orders over $50") next to a
// delivery charge is consistent, not a mismatch — never flag those.
const CONDITIONAL_FREE_RE = /\b(over|above|minimum|at least|spend|orders?\s+of|threshold|when you)\b/i;
const DELIVERY_CHARGE_RE = /\b(?:delivery|shipping)\b[^.]{0,40}?(?:[$£€]\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|GBP|EUR))|(?:[$£€]\s?\d[\d,]*(?:\.\d{1,2})?)\s*(?:for\s+)?(?:delivery|shipping)\b/gi;
// "Free to start" vs a paid named plan. An explicit free plan/tier is
// normal freemium and is deliberately NOT matched here.
const FREE_START_RE = /\bfree to start\b|\bstart(?:s|ing)?\s+(?:for\s+)?free\b|\bget started\s+(?:for\s+)?free\b/gi;
const HOURS_RE = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:-|–|to|through)\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*[^.]{0,40}?(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/gi;

function sentencesAround(text, regex) {
  const out = [];
  for (const m of text.matchAll(regex)) {
    const start = Math.max(0, m.index - 90);
    out.push({ match: m[0], quote: truncate(text.slice(start, m.index + m[0].length + 90), 240), index: m.index });
  }
  return out;
}

function findClaimMismatches(pages) {
  const mismatches = [];
  const planPrices = new Map(); // plan -> [{price,url,quote}]
  const freeClaims = [];
  const paidClaims = [];
  const hoursClaims = [];
  const freeDeliveryClaims = [];
  const deliveryCharges = [];
  const freeStartClaims = [];

  for (const page of pages) {
    const text = page.text || '';
    if (!text) continue;
    for (const hit of sentencesAround(text, PRICE_RE)) {
      const amount = Number(hit.match.replace(/[^\d.]/g, ''));
      if (!Number.isFinite(amount) || amount <= 0) continue;
      paidClaims.push({ amount, url: page.url, quote: hit.quote });
      // Plan name must be adjacent to THIS price (<=40 chars before or
      // <=24 after). Searching the whole 90-char quote window attached
      // "Pro" from "Pro $99" to the next price "Delivery $6.95",
      // inventing a spurious Pro-plan mismatch.
      // Cut at the previous price: in "Pro $99 Delivery $6.95" the word
      // "Pro" belongs to $99, never to the $6.95 that follows it.
      const beforeRaw = text.slice(Math.max(0, hit.index - 60), hit.index);
      const prevPrices = [...beforeRaw.matchAll(new RegExp(PRICE_RE.source, 'gi'))];
      const before = prevPrices.length
        ? beforeRaw.slice(prevPrices[prevPrices.length - 1].index + prevPrices[prevPrices.length - 1][0].length)
        : beforeRaw.slice(-40);
      const after = text.slice(hit.index + hit.match.length, hit.index + hit.match.length + 24);
      const plan = (before.match(new RegExp(PLAN_RE.source, 'gi'))?.pop()
        || after.match(PLAN_RE)?.[0])?.toLowerCase();
      if (plan) {
        if (!planPrices.has(plan)) planPrices.set(plan, []);
        planPrices.get(plan).push({ amount, url: page.url, quote: hit.quote });
      }
    }
    for (const hit of sentencesAround(text, FREE_RE)) freeClaims.push({ url: page.url, quote: hit.quote });
    for (const hit of sentencesAround(text, FREE_DELIVERY_RE)) {
      if (!CONDITIONAL_FREE_RE.test(hit.match)) freeDeliveryClaims.push({ url: page.url, quote: hit.quote });
    }
    for (const hit of sentencesAround(text, DELIVERY_CHARGE_RE)) deliveryCharges.push({ url: page.url, quote: hit.quote });
    for (const hit of sentencesAround(text, FREE_START_RE)) freeStartClaims.push({ url: page.url, quote: hit.quote });
    for (const hit of sentencesAround(text, HOURS_RE)) hoursClaims.push({ key: hit.match.toLowerCase().replace(/\s+/g, ' '), url: page.url, quote: hit.quote });
  }

  // Same named plan, different price on (possibly) different pages.
  for (const [plan, entries] of planPrices) {
    const byAmount = new Map();
    for (const e of entries) if (!byAmount.has(e.amount)) byAmount.set(e.amount, e);
    const distinct = [...byAmount.values()];
    if (distinct.length > 1) {
      mismatches.push({
        claimA: distinct[0].quote, urlA: distinct[0].url,
        claimB: distinct[1].quote, urlB: distinct[1].url,
        explanation: `The "${plan}" plan is priced at ${distinct[0].amount} in one place and ${distinct[1].amount} in another. Visitors cannot tell which price is correct.`,
      });
    }
  }
  // "Free forever / $0" next to a real paid price elsewhere.
  if (freeClaims.length && paidClaims.length) {
    const f = freeClaims[0];
    const p = paidClaims.find((x) => x.url !== f.url) || paidClaims[0];
    mismatches.push({
      claimA: f.quote, urlA: f.url, claimB: p.quote, urlB: p.url,
      explanation: 'One page presents the offer as free, while another page shows a paid price. If "free" means a trial or a limited tier, the copy should say so explicitly.',
    });
  }
  // Unconditional "free delivery" vs a stated delivery charge.
  if (freeDeliveryClaims.length && deliveryCharges.length) {
    const f = freeDeliveryClaims[0];
    const d = deliveryCharges.find((x) => x.url !== f.url) || deliveryCharges[0];
    mismatches.push({
      type: 'free-delivery-vs-charge',
      claimA: f.quote, urlA: f.url, claimB: d.quote, urlB: d.url,
      explanation: 'The site promises free delivery/shipping, but also states a delivery/shipping charge. If free delivery has a minimum order or other condition, that condition must be stated next to the free-delivery claim.',
    });
  }
  // "Free to start" vs a paid named plan.
  const paidPlanClaims = [...planPrices.values()].flat();
  if (freeStartClaims.length && paidPlanClaims.length) {
    const f = freeStartClaims[0];
    const p = paidPlanClaims.find((x) => x.url !== f.url) || paidPlanClaims[0];
    mismatches.push({
      type: 'free-to-start-vs-paid-plan',
      claimA: f.quote, urlA: f.url, claimB: p.quote, urlB: p.url,
      explanation: 'The site says it is free to start, but the pricing shows a paid plan with no free tier named next to it. If starting really is free (trial or free tier), name that tier and its limits next to the paid price so visitors are not misled.',
    });
  }
  // Different opening-hours ranges stated in different places.
  const distinctHours = [...new Map(hoursClaims.map((h) => [h.key, h])).values()];
  if (distinctHours.length > 1) {
    mismatches.push({
      claimA: distinctHours[0].quote, urlA: distinctHours[0].url,
      claimB: distinctHours[1].quote, urlB: distinctHours[1].url,
      explanation: 'Opening hours are stated differently in two places on the site.',
    });
  }
  return mismatches.slice(0, 10);
}

// ---------- findings & scoring ----------

function buildFindingsAndScores(r, url) {
  const findings = [];
  let n = 0;
  const add = (severity, category, title, evidence, why, fix, pages = [url]) =>
    findings.push({ id: `F${++n}`, severity, category, title, evidence: truncate(evidence, 400), why, fix, pages });
  const p = r.performance, s = r.seo, h = r.headers;
  let perf = 100, a11y = 100, seo = 100, bp = 100;

  if (p.lcp != null) {
    if (p.lcp > 4000) { perf -= 30; add('critical', 'performance', `Largest Contentful Paint is ${(p.lcp / 1000).toFixed(1)}s`, `LCP measured at ${p.lcp}ms on desktop load (good is under 2500ms).`, 'Slow main content is the top reason visitors leave before seeing the offer, and it hurts search ranking.', 'Optimise the hero image/text block: compress and preload the LCP asset, remove render-blocking scripts above it, and serve it from a CDN.'); }
    else if (p.lcp > 2500) { perf -= 15; add('high', 'performance', `Largest Contentful Paint is ${(p.lcp / 1000).toFixed(1)}s`, `LCP measured at ${p.lcp}ms (good is under 2500ms).`, 'Visitors wait too long for the main content; conversion and ranking both suffer.', 'Compress/preload the largest above-the-fold asset and defer non-critical JavaScript.'); }
  }
  if (p.fcp != null && p.fcp > 3000) { perf -= 12; add('high', 'performance', `First Contentful Paint is ${(p.fcp / 1000).toFixed(1)}s`, `FCP measured at ${p.fcp}ms (good is under 1800ms).`, 'A blank page for seconds reads as "broken" and visitors bounce.', 'Reduce render-blocking CSS/JS, inline critical CSS, and speed up server response.'); }
  else if (p.fcp != null && p.fcp > 1800) perf -= 6;
  if (p.ttfb != null && p.ttfb > 1800) { perf -= 12; add('high', 'performance', `Server response (TTFB) is ${p.ttfb}ms`, `Time to first byte measured at ${p.ttfb}ms (good is under 800ms).`, 'Every other metric waits on the server; slow TTFB delays the whole page.', 'Enable page caching / a CDN and check slow database or plugin work on the server.'); }
  else if (p.ttfb != null && p.ttfb > 800) perf -= 6;
  if (p.cls != null && p.cls > 0.25) { perf -= 15; add('high', 'performance', `Layout shifts badly (CLS ${p.cls})`, `Cumulative Layout Shift measured at ${p.cls} (good is under 0.1).`, 'Content jumping while reading/clicking causes mis-taps and lost trust.', 'Reserve width/height for images, embeds and banners; avoid injecting content above existing content.'); }
  else if (p.cls != null && p.cls > 0.1) { perf -= 7; add('medium', 'performance', `Noticeable layout shift (CLS ${p.cls})`, `Cumulative Layout Shift measured at ${p.cls} (good is under 0.1).`, 'Moving content annoys visitors and can cause wrong clicks.', 'Set explicit dimensions on media and reserve space for late-loading blocks.'); }
  if (p.totalKb > 3000) { perf -= 12; add('high', 'performance', `Page weight is ${(p.totalKb / 1024).toFixed(1)} MB`, `${p.requests} requests totalling about ${p.totalKb} KB with a Content-Length. Largest: ${p.resources[0]?.url || 'n/a'} (${p.resources[0]?.sizeKb ?? 0} KB).`, 'Heavy pages load slowly on mobile data and cost visitors money/time.', 'Compress images to modern formats (WebP/AVIF), lazy-load below-the-fold media, and trim unused JS/CSS.'); }
  else if (p.totalKb > 1500) perf -= 6;
  if (p.requests > 100) { perf -= 8; add('medium', 'performance', `${p.requests} network requests on first load`, `The browser made ${p.requests} requests to render the homepage.`, 'Each request adds latency, especially on mobile networks.', 'Bundle/combine assets, remove unused plugins/trackers, and lazy-load non-critical resources.'); }
  else if (p.requests > 60) perf -= 4;

  const impactPenalty = { critical: 18, serious: 12, moderate: 6, minor: 3 };
  for (const v of r.accessibility.violations) {
    a11y -= Math.min(30, (impactPenalty[v.impact] ?? 4) + Math.min(6, v.nodes - 1));
    add(v.impact === 'critical' ? 'critical' : v.impact === 'serious' ? 'high' : v.impact === 'moderate' ? 'medium' : 'low',
      'accessibility', v.help,
      `axe-core rule "${v.id}" (${v.impact}) on ${v.nodes} element(s). First match: ${v.selector || 'n/a'} ${v.sample || ''}`,
      'Visitors using keyboards, screen readers or low-vision settings may be unable to use this part of the site; in many regions this is also a legal requirement.',
      `Fix every element matching the axe-core "${v.id}" rule, then re-test with keyboard-only navigation.`);
  }

  if (!s.title) { seo -= 20; add('critical', 'seo', 'Page has no <title>', 'document.title is empty on the homepage.', 'The title is the headline in search results and browser tabs; without it the page is nearly invisible.', 'Add a unique, descriptive title (roughly 50–60 characters) to every page.'); }
  else if (s.title.length > 70 || s.title.length < 15) { seo -= 5; add('low', 'seo', `Title length is ${s.title.length} characters`, `Title: "${s.title}"`, 'Very long titles get truncated in search results; very short ones waste the space.', 'Aim for a descriptive title of roughly 50–60 characters.'); }
  if (!s.metaDescription) { seo -= 15; add('high', 'seo', 'No meta description', 'No <meta name="description"> found on the homepage.', 'Search engines then invent the snippet, which usually reads worse and lowers click-through.', 'Write a 140–160 character meta description that states the offer and a reason to click.'); }
  if (s.h1Count === 0) { seo -= 12; add('high', 'seo', 'No H1 heading', 'The homepage contains zero <h1> elements.', 'The H1 tells visitors and search engines what the page is about.', 'Add exactly one clear H1 naming the main offer.'); }
  else if (s.h1Count > 1) { seo -= 6; add('medium', 'seo', `${s.h1Count} H1 headings on one page`, `Found ${s.h1Count} <h1> elements; first: "${s.h1Text || ''}"`, 'Multiple H1s dilute the page topic for search engines and screen readers.', 'Keep one H1 and demote the rest to H2/H3.'); }
  if (s.imagesMissingAlt > 0) {
    const ratio = s.imagesTotal ? s.imagesMissingAlt / s.imagesTotal : 0;
    seo -= Math.min(12, 4 + Math.round(ratio * 10));
    add(ratio > 0.5 ? 'high' : 'medium', 'seo', `${s.imagesMissingAlt} of ${s.imagesTotal} images have no alt text`,
      `${s.imagesMissingAlt} <img> elements lack an alt attribute.`, 'Screen-reader users get no description, and image search cannot index the pictures.',
      'Add short descriptive alt text to meaningful images and alt="" to purely decorative ones.');
  }
  if (!s.canonical) { seo -= 6; add('medium', 'seo', 'No canonical URL declared', 'No <link rel="canonical"> on the homepage.', 'Duplicate URL variants can split ranking signals between copies of the page.', 'Add a self-referencing canonical link to every indexable page.'); }
  if (!s.lang) { seo -= 5; a11y -= 5; add('medium', 'seo', 'No lang attribute on <html>', 'document.documentElement has no lang attribute.', 'Screen readers may pronounce the page in the wrong language; search engines lose a locale signal.', 'Set <html lang="en"> (or the correct language code).'); }
  if (!s.viewport) { seo -= 10; bp -= 8; add('high', 'seo', 'No viewport meta tag', 'No <meta name="viewport"> found.', 'Phones render the desktop layout shrunk down, making text unreadable without zooming.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.'); }
  if (!s.ogImage) { seo -= 4; add('low', 'seo', 'No Open Graph image', 'No og:image meta tag; shared links will show no preview picture.', 'Link shares on social/messaging apps look bare and get fewer clicks.', 'Add og:title, og:description and a 1200×630 og:image.'); }

  if (!h.https) { bp -= 30; add('critical', 'bestPractices', 'Site is not served over HTTPS', `Audited URL uses ${new URL(url).protocol}`, 'Browsers mark the site "Not secure", data can be intercepted, and ranking suffers.', 'Install a TLS certificate (e.g. Let\'s Encrypt), force HTTPS and redirect HTTP to it.'); }
  else {
    if (!h.hsts) { bp -= 6; add('medium', 'bestPractices', 'No Strict-Transport-Security header', 'HTTPS works but no HSTS header was returned.', 'A first visit over HTTP can still be downgraded/intercepted.', 'Send Strict-Transport-Security: max-age=31536000; includeSubDomains.'); }
    if (!h.csp) { bp -= 6; add('medium', 'bestPractices', 'No Content-Security-Policy header', 'No CSP header was returned.', 'CSP is a key defence that limits damage if a script injection flaw exists.', 'Add a Content-Security-Policy, starting in report-only mode, then enforce it.'); }
    if (!h.xContentType) { bp -= 4; add('low', 'bestPractices', 'No X-Content-Type-Options header', 'Header missing on the homepage response.', 'Browsers may MIME-sniff files into executable content types.', 'Send X-Content-Type-Options: nosniff.'); }
    if (!h.referrer) { bp -= 3; add('low', 'bestPractices', 'No Referrer-Policy header', 'Header missing on the homepage response.', 'Full URLs (sometimes with tokens) leak to third-party sites via the Referer header.', 'Send Referrer-Policy: strict-origin-when-cross-origin.'); }
  }
  if (r.consoleErrors.length) { bp -= Math.min(12, 3 + r.consoleErrors.length * 2); add('medium', 'bestPractices', `${r.consoleErrors.length} console/page error(s) on load`, r.consoleErrors.slice(0, 3).join(' | '), 'JavaScript errors often mean a feature (menu, form, checkout) silently does not work for visitors.', 'Fix the thrown errors and re-test the affected interactions.'); }
  if (r.failedRequests.length) { bp -= Math.min(12, 3 + r.failedRequests.length * 2); add('medium', 'bestPractices', `${r.failedRequests.length} failed request(s) on load`, r.failedRequests.slice(0, 3).map((f) => `${f.url} (${f.error})`).join(' | '), 'Missing assets show as broken images, unstyled areas or dead features.', 'Restore or remove the failing resources and check for mixed-content blocking.'); }
  if (r.mobileOverflow.length) { bp -= 10; add('high', 'bestPractices', 'Content overflows the mobile screen', `${r.mobileOverflow.length} element(s) extend past the 390px viewport, e.g. ${r.mobileOverflow[0].selector} reaches ${r.mobileOverflow[0].right}px.`, 'Horizontal scrolling on phones hides content and buttons and reads as broken.', 'Use fluid widths (max-width:100%), wrap long content, and test at 390px and 360px.'); }
  if (r.links.broken.length) {
    bp -= Math.min(15, 4 + r.links.broken.length * 2);
    add(r.links.broken.length > 3 ? 'high' : 'medium', 'bestPractices', `${r.links.broken.length} broken link(s) found`,
      r.links.broken.slice(0, 4).map((b) => `${b.url} → ${b.status || 'no response'} (linked from ${b.fromPage})`).join(' | '),
      'Dead ends frustrate visitors and waste search-engine crawl budget.',
      'Fix or remove each broken link and add redirects for moved pages.',
      [...new Set(r.links.broken.map((b) => b.fromPage))]);
  }
  for (const m of r.claims.mismatches) {
    bp -= 8;
    add('high', 'bestPractices', 'Conflicting claims on the site', `"${m.claimA}" (${m.urlA}) vs "${m.claimB}" (${m.urlB})`,
      'Contradictory prices/hours destroy trust at the exact moment a visitor decides to buy or call.',
      'Pick the correct figure and update every page, footer and FAQ to match.', [m.urlA, m.urlB]);
  }

  const categoryScores = {
    performance: clampScore(perf), accessibility: clampScore(a11y),
    seo: clampScore(seo), bestPractices: clampScore(bp),
  };
  const score = clampScore(
    categoryScores.performance * 0.35 + categoryScores.accessibility * 0.25
    + categoryScores.seo * 0.20 + categoryScores.bestPractices * 0.20);
  const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  findings.forEach((f, i) => { f.id = `F${i + 1}`; });
  return { findings, categoryScores, score };
}

// ---------- orchestration ----------

/**
 * Run one audit. `record` is mutated in place; `persist()` is called after
 * every step so pollers see live progress. Never throws — failures land in
 * record.status='error' / record.error with an honest message.
 */
export async function runAudit(record, { chromiumPath, shotsDir, persist }) {
  const r = record.result;
  const step = async (idx, fn) => {
    const s = record.steps[idx];
    s.state = 'running'; persist();
    const t0 = Date.now();
    try { const out = await fn(); s.state = 'done'; s.durationMs = Date.now() - t0; persist(); return out; }
    catch (err) { s.state = 'error'; s.durationMs = Date.now() - t0; persist(); throw err; }
  };
  let browser;
  try {
    const url = await step(0, async () => {
      const u = await validatePublicUrl(record.url);
      record.url = u.toString();
      try {
        const res = await fetchWithTimeout(u.toString(), { method: 'GET', timeoutMs: 8000 });
        if (res.body) { try { await res.body.cancel(); } catch { /* ignore */ } }
        const final = new URL(res.url || u.toString());
        r.headers = {
          https: final.protocol === 'https:',
          hsts: res.headers.get('strict-transport-security'),
          csp: res.headers.get('content-security-policy'),
          xContentType: res.headers.get('x-content-type-options'),
          referrer: res.headers.get('referrer-policy'),
        };
      } catch (err) {
        // Header probe failing (bot wall etc.) must not kill the audit;
        // the browser load below is the real reachability test.
        r.headers.https = u.protocol === 'https:';
        r.headerProbeError = describeFetchError(err, u.toString());
      }
      return u.toString();
    });

    browser = await launch(chromiumPath);
    const bag = { consoleErrors: [], failedRequests: [], resources: [], sizePromises: [], timingRefs: [] };
    let seedLinks = [], seedText = '';

    if (browser.__auditdeckProxied) r.tlsNote = 'This audit ran through a TLS-intercepting egress proxy, so the browser could not verify the site\'s real certificate. HTTPS presence was checked; certificate validity was not.';
    const desktop = await browser.newContext({ ignoreHTTPSErrors: Boolean(browser.__auditdeckProxied), viewport: { width: 1440, height: 900 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 AuditDeck/1.0' });
    await guardContext(desktop);
    const page = await desktop.newPage();
    wirePage(page, bag);
    await page.addInitScript(PERF_INIT);

    await step(1, async () => {
      await gotoPage(page, url);
      try { r.headers.https = new URL(page.url()).protocol === 'https:'; } catch { /* keep probe result */ }
      const file = path.join(shotsDir, `${record.id}-desktop.png`);
      await page.screenshot({ path: file, type: 'png' });
      r.screenshots.desktop = `/shots/${record.id}-desktop.png`;
      seedLinks = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href)).catch(() => []);
      seedLinks = [...new Set(seedLinks.map((l) => { try { const u = new URL(l); u.hash = ''; return u.toString(); } catch { return null; } }).filter(Boolean))]
        .filter((l) => /^https?:/.test(l));
      seedText = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    });

    await step(2, async () => {
      const mobile = await browser.newContext({
        ignoreHTTPSErrors: Boolean(browser.__auditdeckProxied),
        viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 AuditDeck/1.0',
      });
      await guardContext(mobile);
      const mPage = await mobile.newPage();
      const mBag = { consoleErrors: [], failedRequests: [], resources: [], sizePromises: [], timingRefs: [] };
      wirePage(mPage, mBag);
      try {
        await gotoPage(mPage, url);
        const file = path.join(shotsDir, `${record.id}-mobile.png`);
        await mPage.screenshot({ path: file, type: 'png' });
        r.screenshots.mobile = `/shots/${record.id}-mobile.png`;
        r.mobileOverflow = await readMobileOverflow(mPage);
      } finally { await mobile.close().catch(() => {}); }
    });

    await step(3, async () => { r.performance = await readPerformance(page, bag); });

    await step(4, async () => {
      const seo = await readSeo(page);
      r.seo = seo;
      r.siteName = seo.ogSiteName || (seo.title ? seo.title.split(/[|\-–—:]/)[0].trim() : null) || new URL(url).hostname;
      try { r.accessibility.violations = await runAxe(page); }
      catch (err) { r.accessibility.error = `axe-core could not run on this page: ${truncate(err.message, 200)}`; }
    });

    r.consoleErrors = [...new Set(bag.consoleErrors)].slice(0, 50);
    r.failedRequests = bag.failedRequests.slice(0, 50);

    const { pages, linkFrom } = await step(5, async () => {
      const crawled = await crawl(url, seedLinks, seedText);
      r.pagesCrawled = crawled.pages.length;
      r.links = await checkLinks(crawled.linkFrom);
      return crawled;
    });

    await step(6, async () => { r.claims.mismatches = findClaimMismatches(pages); });

    await step(7, async () => {
      const { findings, categoryScores, score } = buildFindingsAndScores(r, url);
      r.findings = findings; r.categoryScores = categoryScores; r.score = score;
    });

    record.status = 'done';
  } catch (err) {
    record.status = 'error';
    record.error = truncate(err.message || String(err), 500);
    r.error = record.error;
    for (const s of record.steps) if (s.state === 'pending' || s.state === 'running') s.state = s.state === 'running' ? 'error' : 'pending';
  } finally {
    record.finishedAt = new Date().toISOString();
    if (browser) await browser.close().catch(() => {});
    persist();
  }
  return record;
}

export { launch as launchBrowser };

// ---------- egress-proxy bridge ----------
// Some sandboxes route traffic through an authenticated egress proxy that
// Chromium cannot tunnel through directly (ERR_TUNNEL_CONNECTION_FAILED)
// and whose TLS-intercepting CA Chromium does not trust. When a proxy is
// configured in the environment we therefore run a tiny loopback bridge:
// Chromium -> 127.0.0.1 bridge -> upstream proxy (CONNECT + Basic auth).
// The bridge refuses CONNECT/HTTP targets on private/local hosts, which
// also hardens the SSRF guard for sub-resources. With no proxy env (normal
// deployment) none of this runs and TLS verification stays strict; with a
// MITM egress proxy the browser cannot see the site's real certificate
// anyway, so ignoreHTTPSErrors is enabled for that case only and noted.
import net from 'node:net';

function startProxyBridge(upstream) {
  const auth = upstream.username
    ? Buffer.from(`${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password || '')}`).toString('base64')
    : null;
  const server = net.createServer((client) => {
    client.setTimeout(60000, () => client.destroy());
    let buf = Buffer.alloc(0);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 65536) { client.destroy(); return; }
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      client.off('data', onData);
      const head = buf.slice(0, idx).toString('latin1');
      const rest = buf.slice(idx + 4);
      const line = head.split('\r\n')[0];
      const connect = line.match(/^CONNECT\s+(\S+)\s+/i);
      let targetHost = null;
      try {
        targetHost = connect
          ? new URL(`http://${connect[1]}`).hostname
          : new URL(line.split(/\s+/)[1]).hostname;
      } catch { /* unparseable -> refuse below */ }
      if (!targetHost || isBlockedHostLiteral(targetHost)) {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        return;
      }
      const up = net.connect(Number(upstream.port || 3128), upstream.hostname, () => {
        if (connect) {
          up.write(`CONNECT ${connect[1]} HTTP/1.1\r\nHost: ${connect[1]}\r\n`
            + (auth ? `Proxy-Authorization: Basic ${auth}\r\n` : '')
            + 'Proxy-Connection: Keep-Alive\r\n\r\n');
          let ub = Buffer.alloc(0);
          const onUp = (c) => {
            ub = Buffer.concat([ub, c]);
            const i2 = ub.indexOf('\r\n\r\n');
            if (i2 === -1) return;
            up.off('data', onUp);
            if (!/^HTTP\/1\.[01] 200/.test(ub.slice(0, i2).toString('latin1'))) {
              client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
              up.destroy();
              return;
            }
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            const leftover = ub.slice(i2 + 4);
            if (leftover.length) client.write(leftover);
            if (rest.length) up.write(rest);
            client.pipe(up); up.pipe(client);
          };
          up.on('data', onUp);
        } else {
          up.write(`${head}\r\n${auth ? `Proxy-Authorization: Basic ${auth}\r\n` : ''}\r\n`);
          if (rest.length) up.write(rest);
          client.pipe(up); up.pipe(client);
        }
      });
      up.setTimeout(120000, () => up.destroy());
      up.on('error', () => client.destroy());
      client.on('error', () => up.destroy());
    };
    client.on('data', onData);
    client.on('error', () => {});
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      close: () => { try { server.close(); } catch { /* already closed */ } },
    }));
  });
}
