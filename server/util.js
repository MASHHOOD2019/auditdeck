import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const esc = (v) => String(v ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export const clampScore = (n) => Math.max(0, Math.min(100, Math.round(n)));
export const round = (n, d = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
export const truncate = (s, n = 240) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function findChromium() {
  const candidates = [];
  if (process.env.CHROMIUM_PATH) candidates.push(process.env.CHROMIUM_PATH);
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) candidates.push(process.env.PLAYWRIGHT_CHROMIUM_PATH);
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(base).sort().reverse()
      .sort((a, b) => (a.startsWith('chromium-') ? 0 : 1) - (b.startsWith('chromium-') ? 0 : 1));
    for (const dir of dirs) {
      if (!dir.startsWith('chromium')) continue;
      candidates.push(
        path.join(base, dir, 'chrome-linux64', 'chrome'),
        path.join(base, dir, 'chrome-linux', 'chrome'),
        path.join(base, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      );
    }
  } catch { /* not installed there */ }
  candidates.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome');
  return candidates.find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }) || null;
}

/** True for loopback / private / link-local / metadata / unspecified IPs. */
export function isPrivateIp(ip) {
  if (!ip) return true;
  let a = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (a.startsWith('::ffff:')) a = a.slice(7); // v4-mapped v6
  if (net.isIPv4(a)) {
    const [o1, o2] = a.split('.').map(Number);
    return o1 === 0 || o1 === 10 || o1 === 127
      || (o1 === 172 && o2 >= 16 && o2 <= 31)
      || (o1 === 192 && o2 === 168)
      || (o1 === 169 && o2 === 254)          // link-local incl. cloud metadata 169.254.169.254
      || (o1 === 100 && o2 >= 64 && o2 <= 127) // CGNAT
      || o1 >= 224;                           // multicast / reserved
  }
  if (net.isIPv6(a)) {
    return a === '::1' || a === '::'
      || a.startsWith('fc') || a.startsWith('fd')   // unique-local
      || /^fe[89ab]/.test(a);                        // link-local
  }
  return true; // unparseable -> treat as unsafe
}

const BLOCKED_HOST = /(^|\.)(localhost|local|internal|intranet|home|lan)$/i;

/**
 * Dev-only escape hatch: AUDITDECK_ALLOW_LOCAL=1 lets the QA seeded
 * localhost site be audited. It allows LOOPBACK only (localhost,
 * 127.0.0.0/8, ::1) — other private / link-local / metadata / CGNAT
 * addresses stay blocked even with the flag on. Default (flag unset
 * or any other value) blocks all local/private targets.
 * Never set this in production: it lets anyone who can reach the API
 * make the server fetch loopback services.
 */
export const allowLocal = () => process.env.AUDITDECK_ALLOW_LOCAL === '1';

function isLoopbackHost(host) {
  const h = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) return Number(h.split('.')[0]) === 127;
  if (net.isIPv6(h)) return h === '::1' || h === '::ffff:127.0.0.1';
  return false;
}

/**
 * Validate a user-supplied URL: http/https only, no credentials,
 * hostname must not be local and every resolved address must be public.
 * NOTE: a DNS-rebinding TOCTOU window remains between this check and the
 * browser/fetch connect; literal-IP and local-name requests are also
 * blocked at request time in the engine.
 */
export async function validatePublicUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? '').trim()); } catch { throw new Error('Invalid URL. Enter a full URL such as https://example.com'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http:// and https:// URLs can be audited.');
  if (url.username || url.password) throw new Error('URLs with embedded credentials are not accepted.');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, ''); // URL keeps [] on IPv6 in some Node versions
  if (!host) throw new Error('Local and private addresses cannot be audited.');
  // Dev-only: loopback targets allowed when AUDITDECK_ALLOW_LOCAL=1.
  if (allowLocal() && isLoopbackHost(host)) return url;
  if (BLOCKED_HOST.test(host)) throw new Error('Local and private addresses cannot be audited.');
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private, loopback and metadata IP addresses cannot be audited.');
    return url;
  }
  let addrs;
  try { addrs = await dns.lookup(host, { all: true }); }
  catch { throw new Error(`DNS lookup failed for ${host} — the domain may not exist or has no DNS records.`); }
  if (!addrs.length) throw new Error(`DNS lookup returned no addresses for ${host}.`);
  if (addrs.some((a) => isPrivateIp(a.address)
    && !(allowLocal() && isLoopbackHost(a.address)))) {
    throw new Error(`${host} resolves to a private address and cannot be audited.`);
  }
  return url;
}

/** Cheap synchronous check used per-request inside the browser / link checker. */
export function isBlockedHostLiteral(hostname) {
  const h = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (allowLocal() && isLoopbackHost(h)) return false; // dev-only, see allowLocal
  if (BLOCKED_HOST.test(h)) return true;
  if (net.isIP(h)) return isPrivateIp(h);
  return false;
}

export async function fetchWithTimeout(url, { method = 'GET', timeoutMs = 10000, headers = {}, redirect = 'follow' } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method, redirect, signal: ctrl.signal,
      headers: { 'user-agent': 'AuditDeck/1.0 (+website audit; Mashhood Ali)', accept: '*/*', ...headers },
    });
  } finally { clearTimeout(t); }
}

/** Run async fn over items with bounded concurrency, preserving order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  }));
  return out;
}

export function describeFetchError(err, url) {
  const code = err?.cause?.code || err?.code || '';
  if (err?.name === 'AbortError') return `Timed out waiting for ${url}. The site may be slow or blocking automated requests.`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `DNS lookup failed for ${new URL(url).hostname}.`;
  if (code === 'ECONNREFUSED') return `Connection refused by ${new URL(url).hostname}.`;
  if (String(code).startsWith('CERT') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT')
    return `TLS certificate problem on ${new URL(url).hostname} (${code}).`;
  return truncate(err?.message || String(err), 300);
}
