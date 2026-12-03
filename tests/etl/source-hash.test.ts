/**
 * iter 184 (brief §5) — ETL source-hash freshness tracking.
 *
 * Fixes three defects:
 * 1. run-etl.ts computed `sourceHash` BEFORE the category loop fetched the
 *    pages — with `--fresh` (cache cleared first) or on a clean CI runner
 *    the cache was still empty → every run stamped the meaningless
 *    'no-cache' sentinel. Now the hash is computed AFTER all fetching
 *    (Step 11) from the exact HTML the run parsed.
 * 2. The hash was passed to assembleCategoryData() in the WRONG parameter
 *    position (7th arg = functionalCategoryMap) — it never reached the
 *    generated JSON at all, which is why shipped files have no sourceHash.
 * 3. checkStale() printed the generated sourceHash without comparing it to
 *    anything. Now every generated file is classified as
 *    [current]/[changed]/[untracked] against the current source hash.
 *
 * These tests cover the extracted helpers (computeSourceHashForUrls /
 * classifySourceHash in scripts/etl/fetch-poe2db.ts) against temp cache dirs,
 * plus the structural guarantees of run-etl.ts (Step 11 present, pre-fetch
 * computation removed).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { readFileSync } from 'fs';
import {
  computeSourceHashForUrls,
  classifySourceHash,
  hashContent,
} from '../../scripts/etl/fetch-poe2db';

const URLS = [
  'https://poe2db.tw/ru/Waystones',
  'https://poe2db.tw/ru/Tablet',
  'https://poe2db.tw/ru/Belts',
];

let cacheDir: string;

/** Write a fake cached page (same filename mangling as getCachePath). */
function cachePage(url: string, content: string): void {
  const safeName = url.replace(/https?:\/\//, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 200);
  writeFileSync(join(cacheDir, `${safeName}.html`), content, 'utf-8');
}

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'etl-hash-test-'));
});

afterEach(() => {
  rmSync(cacheDir, { recursive: true, force: true });
});

// ─── SECTION 1: computeSourceHashForUrls ───────────────────────────────────

describe('iter 184 — computeSourceHashForUrls', () => {
  it('empty cache → sentinel "no-cache" (clean checkout / --fresh before fetch)', () => {
    expect(computeSourceHashForUrls(URLS, cacheDir)).toBe('no-cache');
  });

  it('cache with pages → a real hash (not the sentinel)', () => {
    cachePage(URLS[0], '<html>waystones</html>');
    const hash = computeSourceHashForUrls(URLS, cacheDir);
    expect(hash).not.toBe('no-cache');
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('stable: same content → same hash across calls', () => {
    for (const url of URLS) cachePage(url, `<html>${url}</html>`);
    expect(computeSourceHashForUrls(URLS, cacheDir))
      .toBe(computeSourceHashForUrls(URLS, cacheDir));
  });

  it('order-independent: the URL list order does not matter', () => {
    for (const url of URLS) cachePage(url, `<html>${url}</html>`);
    expect(computeSourceHashForUrls(URLS, cacheDir))
      .toBe(computeSourceHashForUrls([...URLS].reverse(), cacheDir));
  });

  it('changed source HTML → different hash ("changed source HTML" case)', () => {
    for (const url of URLS) cachePage(url, `<html>${url} v1</html>`);
    const hashV1 = computeSourceHashForUrls(URLS, cacheDir);
    cachePage(URLS[1], '<html>tablet v2 — poe2db updated the page</html>');
    const hashV2 = computeSourceHashForUrls(URLS, cacheDir);
    expect(hashV1).not.toBe(hashV2);
  });

  it('a page added to the cache changes the global hash', () => {
    cachePage(URLS[0], '<html>a</html>');
    const hashPartial = computeSourceHashForUrls(URLS, cacheDir);
    cachePage(URLS[1], '<html>b</html>');
    const hashFull = computeSourceHashForUrls(URLS, cacheDir);
    expect(hashPartial).not.toBe(hashFull);
    expect(hashPartial).not.toBe('no-cache'); // partial cache is still useful
  });

  it('URL identity is part of the hash (same content under another URL differs)', () => {
    cachePage(URLS[0], '<html>same</html>');
    const hash1 = computeSourceHashForUrls([URLS[0]], cacheDir);
    // Pre-create a second cache file with IDENTICAL content but different URL.
    const safe = URLS[1].replace(/https?:\/\//, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 200);
    writeFileSync(join(cacheDir, `${safe}.html`), '<html>same</html>', 'utf-8');
    const hash2 = computeSourceHashForUrls([URLS[1]], cacheDir);
    expect(hash1).not.toBe(hash2);
  });

  it('ignores files that are not in the URL list', () => {
    for (const url of URLS) cachePage(url, `<html>${url}</html>`);
    const hash = computeSourceHashForUrls(URLS, cacheDir);
    // Drop one URL from the list → its cache file must not contribute.
    const hashWithoutTablet = computeSourceHashForUrls([URLS[0], URLS[2]], cacheDir);
    expect(hash).not.toBe(hashWithoutTablet);
  });

  it('hashContent is a 16-hex-char digest', () => {
    expect(hashContent('abc')).toMatch(/^[0-9a-f]{16}$/);
    expect(hashContent('abc')).not.toBe(hashContent('abd'));
  });
});

// ─── SECTION 2: classifySourceHash (checkStale comparison semantics) ───────

describe('iter 184 — classifySourceHash', () => {
  const current = 'abcdef0123456789';

  it('missing generated hash (legacy pre-iter 184 file) → "untracked"', () => {
    expect(classifySourceHash(undefined, current)).toBe('untracked');
    expect(classifySourceHash(null, current)).toBe('untracked');
    expect(classifySourceHash('', current)).toBe('untracked');
  });

  it('generated "no-cache" sentinel → "untracked" (rebuild required)', () => {
    expect(classifySourceHash('no-cache', current)).toBe('untracked');
  });

  it('generated "N/A" string (legacy print format) → "untracked"', () => {
    expect(classifySourceHash('N/A', current)).toBe('untracked');
  });

  it('matching hashes → "current"', () => {
    expect(classifySourceHash(current, current)).toBe('current');
  });

  it('different hashes → "changed" (source pages changed since generation)', () => {
    expect(classifySourceHash('1111222233334444', current)).toBe('changed');
  });

  it('generated hash present but current cache empty → "untracked"', () => {
    // Nothing left to compare against — cannot claim "changed" either.
    expect(classifySourceHash(current, 'no-cache')).toBe('untracked');
  });
});

// ─── SECTION 3: run-etl.ts structure guarantees ────────────────────────────

describe('iter 184 — run-etl.ts wiring (post-fetch hash, correct arg position)', () => {
  const runEtlSource = readFileSync(join(__dirname, '..', '..', 'scripts', 'run-etl.ts'), 'utf-8');

  it('the pre-fetch hash computation block is removed (no .etl-cache scan before the loop)', () => {
    expect(runEtlSource).not.toContain("readdirSync(cacheDir)");
  });

  it('Step 11 stamps the hash AFTER all fetching (computeSourceHashForUrls used at the end)', () => {
    expect(runEtlSource).toContain('Step 11');
    expect(runEtlSource).toContain('computeSourceHashForUrls(SOURCE_URLS)');
  });

  it('assembleCategoryData is no longer called with the hash in the functionalCategoryMap position', () => {
    // The old call passed sourceHash as the 7th argument — it never reached
    // the JSON. The fixed call passes undefined for both optional maps.
    expect(runEtlSource).not.toMatch(/assembleCategoryData\([\s\S]*?'ru',\s*undefined,\s*sourceHash/);
  });

  it('checkStale classifies generated files via classifySourceHash', () => {
    expect(runEtlSource).toContain('classifySourceHash(data.sourceHash, currentHash)');
  });
});
