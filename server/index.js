import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { runAudit, emptyResult, STEP_NAMES, launchBrowser } from './engine.js';
import { renderReportHtml, renderReportPdf } from './report.js';
import { findChromium, validatePublicUrl, allowLocal } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const DATA_DIR = process.env.AUDITDECK_DATA_DIR || path.join(APP_DIR, 'data');
const SHOTS_DIR = path.join(DATA_DIR, 'shots');
const STORE_FILE = path.join(DATA_DIR, 'audits.json');
const PORT = Number(process.env.PORT || 4173);
const CHROMIUM_PATH = findChromium();

fs.mkdirSync(SHOTS_DIR, { recursive: true });
if (!fs.existsSync(path.join(DATA_DIR, '.gitignore'))) fs.writeFileSync(path.join(DATA_DIR, '.gitignore'), '*\n!.gitignore\n');

// ---- JSON store (single-process; atomic replace on write) ----
let audits = new Map();
try {
  const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  for (const rec of Array.isArray(raw) ? raw : []) {
    if (rec.status === 'running') { rec.status = 'error'; rec.error = 'Server restarted while this audit was running.'; if (rec.result) rec.result.error = rec.error; }
    audits.set(rec.id, rec);
  }
} catch { audits = new Map(); }

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = `${STORE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...audits.values()].slice(-200), null, 2));
      fs.renameSync(tmp, STORE_FILE);
    } catch (err) { console.error('[auditdeck] persist failed:', err.message); }
  }, 50);
}
function persistNow() {
  clearTimeout(saveTimer);
  try {
    const tmp = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...audits.values()].slice(-200), null, 2));
    fs.renameSync(tmp, STORE_FILE);
  } catch { /* best effort on shutdown */ }
}

// ---- rate limit: 10 audit starts / 10 min / IP, max 2 concurrent ----
const starts = new Map();
let running = 0;
function rateLimited(ip) {
  const now = Date.now();
  const list = (starts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  starts.set(ip, list);
  return list.length >= 10;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

app.get('/health', (_req, res) => res.json({
  ok: true, service: 'auditdeck', version: '1.0.0',
  chromium: CHROMIUM_PATH ? 'found' : 'missing',
  running, audits: audits.size, uptimeSeconds: Math.round(process.uptime()),
  allowLocalDevFlag: allowLocal(),
}));

app.post('/api/audit', async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (rateLimited(ip)) return res.status(429).json({ error: 'Rate limit: max 10 audits per 10 minutes. Try again shortly.' });
  if (running >= 2) return res.status(429).json({ error: 'Two audits are already running. Wait for one to finish.' });
  let url;
  try { url = await validatePublicUrl(req.body?.url); }
  catch (err) { return res.status(400).json({ error: err.message }); }

  starts.get(ip).push(Date.now());
  const id = crypto.randomBytes(8).toString('hex');
  const record = {
    id, url: url.toString(), status: 'running',
    createdAt: new Date().toISOString(), finishedAt: null, error: null,
    steps: STEP_NAMES.map((name) => ({ name, state: 'pending', durationMs: null })),
    result: emptyResult(),
  };
  audits.set(id, record);
  persist();
  running++;
  runAudit(record, { chromiumPath: CHROMIUM_PATH, shotsDir: SHOTS_DIR, persist })
    .catch((err) => { record.status = 'error'; record.error = String(err.message || err); })
    .finally(() => { running--; persistNow(); });
  return res.status(202).json({ id });
});

app.get('/api/audit/:id', (req, res) => {
  const rec = audits.get(req.params.id);
  if (!rec) return res.status(404).json({ error: 'Audit not found.' });
  return res.json(rec);
});

app.get('/api/history', (_req, res) => {
  const list = [...audits.values()]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 100)
    .map((r) => {
      const findings = Array.isArray(r.result?.findings) ? r.result.findings : [];
      const done = r.status === 'done' || r.status === 'complete' || r.status === 'completed';
      const severityCounts = done ? { critical: 0, high: 0, medium: 0, low: 0 } : null;
      if (severityCounts) for (const f of findings) {
        const k = String(f?.severity || '').toLowerCase();
        if (k in severityCounts) severityCounts[k]++;
      }
      return {
        id: r.id, url: r.url, status: r.status, createdAt: r.createdAt, finishedAt: r.finishedAt,
        score: r.result?.score ?? null, siteName: r.result?.siteName ?? null,
        categoryScores: r.result?.categoryScores ?? null,
        severityCounts, findingsCount: done ? findings.length : null,
        screenshots: r.result?.screenshots ?? null, error: r.error ?? null,
      };
    });
  res.json(list);
});

function doneRecord(req, res) {
  const rec = audits.get(req.params.id);
  if (!rec) { res.status(404).json({ error: 'Audit not found.' }); return null; }
  if (rec.status === 'running') { res.status(409).json({ error: 'Audit is still running.' }); return null; }
  return rec;
}
const fileBase = (rec) => `auditdeck-${new URL(rec.url).hostname.replace(/[^a-z0-9.-]/gi, '')}-${rec.id}`;

app.get('/api/audit/:id/report.html', (req, res) => {
  const rec = doneRecord(req, res);
  if (!rec) return;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileBase(rec)}.html"`);
  res.send(renderReportHtml(rec, SHOTS_DIR));
});

app.get('/api/audit/:id/report.pdf', async (req, res) => {
  const rec = doneRecord(req, res);
  if (!rec) return;
  try {
    const pdf = await renderReportPdf(rec, SHOTS_DIR, CHROMIUM_PATH, launchBrowser);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileBase(rec)}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(500).json({ error: `PDF generation failed: ${err.message}` });
  }
});

app.use('/shots', express.static(SHOTS_DIR, { maxAge: '1d', immutable: true, fallthrough: true }));
if (fs.existsSync(PUBLIC_DIR)) app.use(express.static(PUBLIC_DIR));
app.get('/', (_req, res) => {
  if (fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  return res.json({ service: 'auditdeck', health: '/health', api: ['POST /api/audit', 'GET /api/audit/:id', 'GET /api/history'] });
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'Request body must be valid JSON.' : 'Internal server error.' }));

const server = app.listen(PORT, () => {
  console.log(`[auditdeck] listening on http://localhost:${PORT} chromium=${CHROMIUM_PATH || 'MISSING'} data=${DATA_DIR}`);
  if (allowLocal()) console.warn('[auditdeck] WARNING AUDITDECK_ALLOW_LOCAL=1 — loopback targets allowed (dev/QA only, never production)');
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { persistNow(); server.close(() => process.exit(0)); });
