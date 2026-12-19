#!/usr/bin/env node
// AuditDeck automated QA — seeded-fault end-to-end test. No dependencies (Node 18+).
//
// Assumes:
//   AuditDeck server running at http://localhost:4173   (AUDITDECK_URL to override)
//   Seeded site served at     http://localhost:4180/  (SEED_URL to override)
//   If the seeded site is not reachable, this script starts qa/serve-seed.mjs
//   itself and stops it at the end (set QA_NO_AUTOSTART=1 to disable that).
//
// Usage:  node qa/run-qa.mjs
// Env:    AUDITDECK_URL, SEED_URL, QA_TIMEOUT_MS (default 180000),
//         AUDITDECK_AUDIT_PATH (e.g. /api/audits — skips endpoint discovery),
//         AUDITDECK_POLL_PATH  (e.g. /api/audits/{id}),
//         AUDITDECK_PDF_PATH / AUDITDECK_HTML_PATH (e.g. /api/audits/{id}/report.pdf),
//         QA_AUDIT_GOOD=1 also audits seed-site/good.html and asserts it is clean.
// Exit:   0 = all asserts PASS (WARNs allowed), 1 = at least one FAIL.
// Every assert prints one PASS / FAIL / WARN line.

import { spawn, execFileSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const AUDITDECK = (process.env.AUDITDECK_URL || 'http://localhost:4173').replace(/\/$/, '');
const SEED = (process.env.SEED_URL || 'http://localhost:4180/').replace(/\/?$/, '/');
const TIMEOUT_MS = Number(process.env.QA_TIMEOUT_MS || 180000);
const POLL_MS = Number(process.env.QA_POLL_MS || 2000);

let passes = 0, fails = 0, warns = 0;
function pass(name, detail = '') { passes++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
function fail(name, detail = '') { fails++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
function warn(name, detail = '') { warns++; console.log(`WARN  ${name}${detail ? ` — ${detail}` : ''}`); }
function assert(name, cond, detail = '') { cond ? pass(name, detail) : fail(name, detail); return !!cond; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchT(url, opts = {}, timeoutMs = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { return await fetch(url, { ...opts, signal: ctl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}
async function fetchJson(url, opts = {}) {
  const res = await fetchT(url, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { res, text, json };
}

// ---- deep helpers: tolerate different API response shapes ------------------
function deepFind(obj, pred, seen = new Set()) {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return undefined;
  seen.add(obj);
  for (const [k, v] of Object.entries(obj)) {
    if (pred(k, v)) return v;
    const hit = deepFind(v, pred, seen);
    if (hit !== undefined) return hit;
  }
  return undefined;
}
function deepStrings(obj, out = [], seen = new Set()) {
  if (typeof obj === 'string') { out.push(obj); return out; }
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return out;
  seen.add(obj);
  for (const v of Object.values(obj)) deepStrings(v, out, seen);
  return out;
}
function findingsText(result) {
  // Prefer findings/issues/checks arrays so scraped page text in the payload
  // cannot cause a false PASS. Fall back to the whole payload, with a WARN.
  const arrays = [];
  (function walk(o, seen = new Set()) {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    for (const [k, v] of Object.entries(o)) {
      if (/^(findings|issues|checks|problems|violations)$/i.test(k) && Array.isArray(v) && v.length) arrays.push(v);
      walk(v, seen);
    }
  })(result);
  if (arrays.length) return { text: JSON.stringify(arrays).toLowerCase(), scoped: true };
  return { text: JSON.stringify(result ?? '').toLowerCase(), scoped: false };
}
function statusOf(obj) {
  const s = deepFind(obj, (k, v) => /^(status|state|phase)$/i.test(k) && typeof v === 'string');
  return typeof s === 'string' ? s.toLowerCase() : '';
}
const DONE = /(done|complete|completed|finished|succeeded|success|ready)/;
const FAILED = /(fail|error|cancel|blocked|timeout)/;

// ---- seeded site ------------------------------------------------------------
let seedChild = null;
async function ensureSeed() {
  try {
    const res = await fetchT(SEED, {}, 4000);
    if (res.ok) { pass('seeded site reachable', SEED); return await res.text(); }
    fail('seeded site reachable', `${SEED} returned HTTP ${res.status}`);
    return '';
  } catch (e) {
    if (process.env.QA_NO_AUTOSTART === '1') {
      fail('seeded site reachable', `${SEED} unreachable (${e.message}); start: node qa/serve-seed.mjs`);
      return '';
    }
    const port = new URL(SEED).port || '4180';
    console.log(`INFO  seeded site not reachable, starting qa/serve-seed.mjs on port ${port}`);
    seedChild = spawn(process.execPath,
      [fileURLToPath(new URL('./serve-seed.mjs', import.meta.url)), port],
      { stdio: 'ignore' });
    for (let i = 0; i < 25; i++) {
      await sleep(400);
      try {
        const res = await fetchT(SEED, {}, 2000);
        if (res.ok) { pass('seeded site reachable (auto-started)', SEED); return await res.text(); }
      } catch { /* keep waiting */ }
    }
    fail('seeded site reachable', `auto-start did not come up at ${SEED}`);
    return '';
  }
}

async function checkSeedFaults(homeHtml) {
  assert('seed home has hero claim "Free delivery on all orders"',
    homeHtml.includes('Free delivery on all orders'));
  assert('seed home has hero claim "Free to start"', homeHtml.includes('Free to start'));
  assert('seed home has pricing "Pro $99"', homeHtml.includes('Pro $99'));
  assert('seed home has pricing "Delivery $6.95"', homeHtml.includes('Delivery $6.95'));
  assert('seed home has NO meta description',
    !/<meta[^>]+name=["']description["']/i.test(homeHtml));
  const imgsNoAlt = (homeHtml.match(/<img\b(?![^>]*\balt\s*=)[^>]*>/gi) || []).length;
  assert('seed home has images missing alt', imgsNoAlt >= 3, `${imgsNoAlt} img(s) without alt`);
  assert('seed home has 600px overflow div', /width:\s*600px/.test(homeHtml));
  assert('seed home has console.error + thrown error',
    homeHtml.includes('console.error') && /throw new Error/.test(homeHtml));
  try {
    const broken = await fetchT(new URL('/definitely-missing-page-404.html', SEED).href, {}, 5000);
    assert('seed broken link returns HTTP 404', broken.status === 404, `got ${broken.status}`);
  } catch (e) { fail('seed broken link returns HTTP 404', e.message); }
  try {
    const good = await (await fetchT(new URL('/good.html', SEED).href, {}, 5000)).text();
    assert('seed good page HAS meta description',
      /<meta[^>]+name=["']description["']/i.test(good));
  } catch (e) { fail('seed good page HAS meta description', e.message); }
}

// ---- audit run ---------------------------------------------------------------
async function startAudit(targetUrl) {
  const candidates = process.env.AUDITDECK_AUDIT_PATH
    ? [process.env.AUDITDECK_AUDIT_PATH]
    : ['/api/audits', '/api/audit', '/api/jobs', '/api/runs', '/audits', '/audit'];
  // Send every common key name; a strict server ignores the extras.
  const body = JSON.stringify({ url: targetUrl, target: targetUrl, targetUrl });
  let lastErr = '';
  for (const path of candidates) {
    try {
      const { res, text, json } = await fetchJson(AUDITDECK + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      if (res.status === 404 || res.status === 405) { lastErr = `${path} -> ${res.status}`; continue; }
      if (!res.ok) { lastErr = `${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`; continue; }
      pass('POST audit accepted', `${path} -> HTTP ${res.status}`);
      return { path, json, text };
    } catch (e) { lastErr = `${path} -> ${e.message}`; }
  }
  fail('POST audit accepted', `no candidate endpoint worked (${lastErr}). ` +
    'Set AUDITDECK_AUDIT_PATH to the real route.');
  return null;
}

async function pollAudit(started) {
  const id = deepFind(started.json, (k, v) =>
    /^(id|auditId|audit_id|jobId|job_id|runId)$/i.test(k) &&
    (typeof v === 'string' || typeof v === 'number') && String(v).length > 0);
  // POST may already return the finished result.
  if (DONE.test(statusOf(started.json)) ||
      (id === undefined && findingsText(started.json).scoped)) {
    pass('audit completed (returned by POST)');
    return { id, result: started.json };
  }
  if (id === undefined) {
    fail('audit id in POST response', `no id field found in: ${started.text.slice(0, 300)}`);
    return { id, result: started.json };
  }
  pass('audit id in POST response', String(id));
  const pollPaths = process.env.AUDITDECK_POLL_PATH
    ? [process.env.AUDITDECK_POLL_PATH.replace('{id}', encodeURIComponent(id))]
    : [...new Set([`${started.path}/${id}`, `/api/audits/${id}`, `/api/audit/${id}`])];
  const deadline = Date.now() + TIMEOUT_MS;
  let lastStatus = '(none)', lastJson = null;
  while (Date.now() < deadline) {
    for (const path of pollPaths) {
      try {
        const { res, json } = await fetchJson(AUDITDECK + path);
        if (!res.ok || !json) continue;
        lastJson = json;
        lastStatus = statusOf(json) || '(no status field)';
        if (FAILED.test(lastStatus) && !DONE.test(lastStatus)) {
          fail('audit completed', `status=${lastStatus} via ${path}`);
          return { id, result: json };
        }
        if (DONE.test(lastStatus) || (!statusOf(json) && findingsText(json).scoped)) {
          pass('audit completed', `status=${lastStatus} via ${path}`);
          return { id, result: json };
        }
        break; // this path works; keep polling only it
      } catch { /* try next path / next round */ }
    }
    await sleep(POLL_MS);
  }
  fail('audit completed', `timed out after ${TIMEOUT_MS}ms, last status=${lastStatus}`);
  return { id, result: lastJson };
}

function checkFindings(result, label) {
  const { text, scoped } = findingsText(result);
  if (!scoped) warn(`${label}: findings array found`,
    'no findings/issues/checks array in payload; keyword checks ran on whole payload (false PASS possible)');
  else pass(`${label}: findings array found`);
  const has = (...res) => res.some((re) => re.test(text));
  assert(`${label}: broken link 404 finding`,
    has(/broken link/, /definitely-missing-page-404/, /\b404\b/));
  assert(`${label}: console.error finding`,
    has(/qa seeded console error/, /checkout widget/, /console (error|log)/, /consoleerror/));
  assert(`${label}: thrown / page error finding`,
    has(/qa seeded thrown error/, /pricing widget crashed/, /uncaught/, /page ?error/, /thrown/));
  assert(`${label}: missing meta description finding`,
    has(/meta description/, /missing description/, /description.{0,30}missing/));
  assert(`${label}: images missing alt finding`,
    has(/missing alt/, /alt (text|attribute)/, /\balt\b/));
  assert(`${label}: low contrast finding`,
    has(/contrast/, /#bdbdbd/, /1\.9\s*:\s*1/));
  assert(`${label}: mobile overflow finding`,
    has(/overflow/, /horizontal scroll/, /600\s*px/, /mobile.{0,30}(width|layout|viewport)/));
  assert(`${label}: claims mismatch — free delivery vs $6.95`,
    text.includes('free delivery') && text.includes('6.95'),
    'both quotes must appear in findings');
  assert(`${label}: claims mismatch — free to start vs Pro $99`,
    text.includes('free to start') && /(pro\s*)?\$?\s*99/.test(text),
    'both quotes must appear in findings');
  // Optional seeded fault: warn, never fail the run.
  if (has(/slow/, /1500\s*ms/, /performance/, /lcp/, /load time/)) {
    pass(`${label}: slow resource / performance noted (optional)`);
  } else {
    warn(`${label}: slow resource / performance noted (optional)`,
      'seeded /slow.js + /slow.svg (~1500ms) not mentioned');
  }
  const whole = JSON.stringify(result ?? '').toLowerCase();
  if (/screenshot|\.png|data:image/.test(whole)) pass(`${label}: screenshots present in result`);
  else warn(`${label}: screenshots present in result`, 'no screenshot/png reference found');
  if (/"score"\s*:\s*\d/.test(whole)) pass(`${label}: numeric score present`);
  else warn(`${label}: numeric score present`, 'no "score": <number> found');
  return text;
}

// ---- report downloads ---------------------------------------------------------
function pdfSearchableText(buf) {
  const parts = [buf.toString('latin1'), buf.toString('utf16le')];
  const raw = buf.toString('latin1');
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    try { parts.push(inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')); }
    catch { /* uncompressed or non-deflate stream; raw copy already included */ }
  }
  // Also decode hex strings <...> used by some PDF text operators.
  const joined = parts.join('\n');
  const hexDecoded = joined.replace(/<([0-9a-fA-F\s]{4,})>/g, (_, hex) => {
    try { return Buffer.from(hex.replace(/\s/g, ''), 'hex').toString('latin1'); }
    catch { return ''; }
  });
  return (joined + '\n' + hexDecoded).toLowerCase().replace(/[^a-z0-9©]/g, '');
}

async function downloadReport(kind, id, result) {
  const envPath = kind === 'pdf' ? process.env.AUDITDECK_PDF_PATH : process.env.AUDITDECK_HTML_PATH;
  const fromPayload = deepStrings(result)
    .filter((s) => kind === 'pdf' ? /\.pdf(\?|$)|report.*pdf|pdf.*report/i.test(s)
                                  : /\.html(\?|$)|report.*html|html.*report/i.test(s))
    .map((s) => (s.startsWith('http') ? s : AUDITDECK + (s.startsWith('/') ? s : '/' + s)));
  const constructed = id === undefined ? [] : [
    `/api/audits/${id}/report.${kind}`, `/api/audits/${id}/report?format=${kind}`,
    `/api/audits/${id}.${kind}`, `/api/audits/${id}/${kind}`,
    `/api/audit/${id}/report.${kind}`, `/audits/${id}/report.${kind}`,
    `/api/report/${id}.${kind}`, `/report/${id}.${kind}`,
  ].map((p) => AUDITDECK + p);
  // Constructed report routes first: payload strings include audited-site
  // URLs (e.g. seeded /pricing.html) which are NOT the report download.
  const reportPayload = fromPayload.filter((u) => /report/i.test(u));
  const candidates = [...new Set([
    ...(envPath ? [AUDITDECK + envPath.replace('{id}', encodeURIComponent(id ?? ''))] : []),
    ...constructed, ...reportPayload,
  ])];
  let lastErr = 'no candidate URLs (no audit id, none in payload)';
  for (const url of candidates) {
    try {
      const res = await fetchT(url, {}, 60000);
      if (!res.ok) { lastErr = `${url} -> HTTP ${res.status}`; continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) { lastErr = `${url} -> empty body`; continue; }
      pass(`${kind.toUpperCase()} report downloads`, `${url} (${buf.length} bytes)`);
      return buf;
    } catch (e) { lastErr = `${url} -> ${e.message}`; }
  }
  fail(`${kind.toUpperCase()} report downloads`, lastErr);
  return null;
}

function checkReports(pdf, html) {
  if (pdf) {
    assert('PDF size > 10KB', pdf.length > 10240, `${pdf.length} bytes`);
    assert('PDF is a real PDF (%PDF header)', pdf.subarray(0, 4).toString() === '%PDF');
    // Chromium subset-font PDFs store glyph IDs, not ASCII, in content
    // streams — naive stream search cannot see the text. Use pdftotext
    // (real extraction via ToUnicode maps) when available, else fall back.
    let extracted = '';
    try { extracted = execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf, timeout: 30000 }).toString('utf8'); } catch { /* not installed */ }
    const text = (extracted.toLowerCase().replace(/[^a-z0-9©]/g, '') + pdfSearchableText(pdf));
    assert('PDF contains "Mashhood Ali" copyright',
      text.includes('mashhoodali') && text.includes('copyright'),
      extracted ? 'verified via pdftotext extraction' : 'pdftotext unavailable; searched raw + inflated streams');
  }
  if (html) {
    assert('HTML report size > 10KB', html.length > 10240, `${html.length} bytes`);
    const text = html.toString('utf8');
    assert('HTML report contains "Mashhood Ali"', text.includes('Mashhood Ali'));
    assert('HTML report contains copyright mark/word',
      /©|&copy;|copyright/i.test(text));
    assert('HTML report mentions seeded findings',
      /404|broken link/i.test(text) && /free delivery/i.test(text));
  }
}

// ---- main ---------------------------------------------------------------------
async function main() {
  console.log(`AuditDeck QA — server ${AUDITDECK}  seed ${SEED}`);
  const homeHtml = await ensureSeed();
  if (homeHtml) await checkSeedFaults(homeHtml);

  let up = false;
  try {
    const res = await fetchT(AUDITDECK + '/', {}, 5000);
    up = res.ok;
    assert('AuditDeck server reachable', up, `${AUDITDECK}/ -> HTTP ${res.status}`);
  } catch (e) {
    fail('AuditDeck server reachable', `${AUDITDECK}/ unreachable (${e.message})`);
  }
  if (!up) return;

  const started = await startAudit(SEED);
  if (!started) return;
  const { id, result } = await pollAudit(started);
  if (result) checkFindings(result, 'faulty site');

  const pdf = await downloadReport('pdf', id, result);
  const html = await downloadReport('html', id, result);
  checkReports(pdf, html);

  if (process.env.QA_AUDIT_GOOD === '1') {
    const goodUrl = new URL('/good.html', SEED).href;
    const gStarted = await startAudit(goodUrl);
    if (gStarted) {
      const g = await pollAudit(gStarted);
      const { text } = findingsText(g.result);
      assert('good page: no seeded-fault findings',
        !/definitely-missing|qa seeded|free delivery|missing alt|meta description|overflow/.test(text),
        'good.html is the clean control');
    }
  }
}

main()
  .catch((e) => fail('QA runner itself', e.stack || e.message))
  .finally(() => {
    if (seedChild) seedChild.kill();
    console.log(`\nQA SUMMARY: ${passes} PASS, ${fails} FAIL, ${warns} WARN`);
    process.exit(fails > 0 ? 1 : 0);
  });
