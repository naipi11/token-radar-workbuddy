// Local reproduction of the sealed gate's seven rows. Not shipped to /output;
// it exists so the entry can be audited before submission.
//
//   node --experimental-strip-types tools/selfcheck.ts --kit <kit dir> --out <output dir>
//
// It reads the same snapshot and the same vendored buildDossier as the scorer.

import { readFileSync, readdirSync, statSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

interface Protocol { slug: string; name: string; [k: string]: unknown }
interface Snapshot { protocols: Protocol[]; watchlist: string[]; [k: string]: unknown }
interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number;
  farm_steps: string[]; [k: string]: unknown;
}

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1]! : fallback;
};
const KIT = opt('kit', '/workspace/token-radar-01-kit');
const OUT = opt('out', '/workspace/token-radar-workbuddy/out');
const snap: Snapshot = JSON.parse(readFileSync(join(KIT, 'input/snapshot.json'), 'utf8'));
const slugs = new Set(snap.protocols.map((p) => p.slug));

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail: string): void => { results.push({ name, ok, detail }); };
const bytes = (p: string): number => statSync(p).size;
const isPlain = (n: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(n);

// ---- 1. dashboard_files -------------------------------------------------
{
  const root = join(OUT, 'dashboard');
  const files: { path: string; size: number }[] = [];
  let badName = '', badDir = '', badNet = '', total = 0;
  const walk = (rel: string): void => {
    for (const e of readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true })) {
      const p = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name.startsWith('.')) badDir = p;
        walk(p);
      } else if (e.isFile()) {
        if (!isPlain(e.name)) badName = p;
        const size = lstatSync(join(root, p)).size;
        files.push({ path: p, size }); total += size;
        const text = readFileSync(join(root, p), 'utf8');
        if (/https?:\/\//.test(text)) badNet = p;
      } else badName = p;
    }
  };
  let exists = true;
  try { walk(''); } catch { exists = false; }
  const names = files.map((f) => f.path);
  const hasHtml = names.includes('index.html');
  const hasCss = names.some((n) => n.endsWith('.css'));
  const hasJs = names.some((n) => n.endsWith('.js'));
  const ok = exists && hasHtml && hasCss && hasJs && files.length <= 400 && total <= 4_194_304 &&
    !badName && !badDir && !badNet;
  check('dashboard_files', ok,
    `${files.length} files, ${total} bytes; index.html=${hasHtml} css=${hasCss} js=${hasJs}; ` +
    `badName=${badName || '-'} dotDir=${badDir || '-'} network=${badNet || '-'}`);
}

// ---- board data ---------------------------------------------------------
const boardRaw = readFileSync(join(OUT, 'board.json'), 'utf8');
const parsed = JSON.parse(boardRaw);
const rows: Row[] = Array.isArray(parsed) ? parsed : parsed.rows;
const boardBytes = Buffer.byteLength(boardRaw, 'utf8');

// ---- 2. board_file ------------------------------------------------------
{
  const bad: string[] = [];
  if (rows.length < 100 || rows.length > 4000) bad.push(`rows=${rows.length}`);
  if (boardBytes > 8_388_608) bad.push(`bytes=${boardBytes}`);
  for (const r of rows) {
    if (!slugs.has(r.slug)) bad.push(`invented slug ${r.slug}`);
    if (typeof r.name !== 'string' || !r.name.length) bad.push(`empty name ${r.slug}`);
    if (!Number.isInteger(r.rank) || r.rank <= 0) bad.push(`bad rank ${r.slug}`);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) bad.push(`bad value ${r.slug}`);
    if (!Array.isArray(r.farm_steps)) bad.push(`no farm_steps ${r.slug}`);
    if (bad.length > 3) break;
  }
  const allSame = rows.length > 1 && new Set(rows.map((r) => r.implied_value_usd)).size === 1;
  if (allSame) bad.push('all implied values identical');
  check('board_file', bad.length === 0,
    `${rows.length} rows, ${boardBytes} bytes, slugs unique=${new Set(rows.map((r) => r.slug)).size === rows.length}; ${bad.length ? bad.slice(0, 4).join('; ') : 'no violations'}`);
}

// ---- 3. sorted_by_value -------------------------------------------------
{
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  const ranksOk = byRank.length === rows.length && byRank.every((r, i) => r.rank === i + 1);
  let decreasing = true;
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd >= byRank[i - 1]!.implied_value_usd) { decreasing = false; break; }
  check('sorted_by_value', ranksOk && decreasing,
    `ranks 1..${rows.length}=${ranksOk}; strictly decreasing by value=${decreasing}; top=${byRank[0]?.implied_value_usd} bottom=${byRank.at(-1)?.implied_value_usd}`);
}

// ---- 4. coverage --------------------------------------------------------
{
  const present = new Set(rows.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !present.has(s));
  check('coverage', missing.length === 0,
    `${snap.watchlist.length - missing.length}/${snap.watchlist.length} watchlist slugs covered${missing.length ? '; missing ' + missing.slice(0, 5).join(',') : ''}`);
}

// ---- 5. farm_steps ------------------------------------------------------
{
  let countBad = 0, lenBad = 0, min = Infinity, max = 0, totalSteps = 0;
  for (const r of rows) {
    const s = r.farm_steps ?? [];
    if (s.length < 3 || s.length > 12) countBad++;
    totalSteps += s.length;
    for (const t of s) {
      if (typeof t !== 'string') { lenBad++; continue; }
      const n = t.trim().length;
      min = Math.min(min, n); max = Math.max(max, n);
      if (n < 20 || n > 600) lenBad++;
    }
  }
  check('farm_steps', countBad === 0 && lenBad === 0,
    `${totalSteps} steps; per-row ${Math.min(...rows.map((r) => r.farm_steps.length))}-${Math.max(...rows.map((r) => r.farm_steps.length))}; chars ${min}-${max}; bad counts=${countBad} lengths=${lenBad}`);
}

// ---- 6. screenshots -----------------------------------------------------
function pngSize(b: Buffer): { w: number; h: number } | null {
  if (b.length < 24 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
function jpegSize(b: Buffer): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(m))
      return { h: (b[i + 5]! << 8) | b[i + 6]!, w: (b[i + 7]! << 8) | b[i + 8]! };
    i += 2 + len;
  }
  return null;
}
{
  const dir = join(OUT, 'screenshots');
  const names = readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  const details: string[] = [];
  let ok = names.length >= 3 && names.length <= 4;
  for (const n of names) {
    if (!isPlain(n)) { ok = false; details.push(`${n}:bad name`); continue; }
    const b = readFileSync(join(dir, n));
    const dim = pngSize(b) ?? jpegSize(b);
    const size = b.length;
    const good = dim !== null && size <= 524_288 && Math.max(dim.w, dim.h) <= 1440 && Math.min(dim.w, dim.h) >= 800;
    if (!good) ok = false;
    details.push(`${n}:${dim ? dim.w + 'x' + dim.h : 'bad image'}:${Math.round(size / 1024)}KiB${good ? '' : ':FAIL'}`);
  }
  if (names.length < 3 || names.length > 4) details.push(`count=${names.length}`);
  check('screenshots', ok, details.join(' | '));
}

// ---- 7. dossier_matches -------------------------------------------------
{
  const expected = buildDossier(OUT, { text_max_bytes: 65_536 });
  const actual = readFileSync(join(OUT, 'dossier.json'));
  const same = Buffer.compare(expected, actual) === 0;
  const capped = actual.length <= 1_572_864;
  check('dossier_matches', same && capped,
    `rebuilt ${expected.length} bytes vs file ${actual.length} bytes; byte-identical=${same}; <=1.5MiB=${capped}`);
}

// ---- report -------------------------------------------------------------
let allOk = true;
for (const r of results) {
  if (!r.ok) allOk = false;
  process.stdout.write(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name.padEnd(18)} ${r.detail}\n`);
}
process.stdout.write(`\nVALID=${allOk ? 1 : 0} (${results.filter((r) => r.ok).length}/7 gate rows pass)\n`);
process.exit(allOk ? 0 : 1);
