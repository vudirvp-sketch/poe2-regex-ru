/**
 * Fetch a page from poe2db.tw with retry logic and local caching.
 * All data is server-rendered HTML — no JS challenges.
 *
 * CLI flags (consumed by run-etl.ts):
 *   --fresh       Clear all cached HTML before fetching (force re-download)
 *   --check-stale Report cache staleness per URL and exit (no ETL run)
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const CACHE_DIR = path.resolve(process.cwd(), '.etl-cache');
const RETRY_COUNT = 3;
const RETRY_DELAY_MS = 2000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ─── Cache management ───

/** Clear all cached HTML files. Returns number of files deleted. */
export function clearCache(): number {
  if (!fs.existsSync(CACHE_DIR)) return 0;
  const files = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.html'));
  let deleted = 0;
  for (const file of files) {
    try {
      fs.unlinkSync(path.join(CACHE_DIR, file));
      deleted++;
    } catch {
      // Ignore individual file deletion errors
    }
  }
  return deleted;
}

export interface CacheEntryInfo {
  url: string;
  cached: boolean;
  ageMs: number | null;
  sizeBytes: number | null;
  contentHash: string | null;
  stale: boolean;
}

/** Get cache info for a specific URL (staleness check). */
export function getCacheInfo(url: string): CacheEntryInfo {
  const cachePath = getCachePath(url);
  if (!fs.existsSync(cachePath)) {
    return { url, cached: false, ageMs: null, sizeBytes: null, contentHash: null, stale: true };
  }
  const stat = fs.statSync(cachePath);
  const ageMs = Date.now() - stat.mtimeMs;
  const content = fs.readFileSync(cachePath, 'utf-8');
  const contentHash = hashContent(content);
  return {
    url,
    cached: true,
    ageMs,
    sizeBytes: stat.size,
    contentHash,
    stale: ageMs >= CACHE_TTL_MS,
  };
}

/** Compute a short SHA-256 hash of content for change detection. */
export function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
}

// ─── Global source-hash tracking (iter 184) ─────────────────────────────────

/**
 * Compute a deterministic GLOBAL source hash over the cached content of the
 * given URLs (the canonical ETL source-page list — see SOURCE_URLS in
 * scripts/run-etl.ts).
 *
 * Contract (docs/ETL_GUIDE.md):
 * - URLs are processed in SORTED order → the hash is order-independent.
 * - Each contribution is `"<url>:<contentHash>"` → a page MOVED to a different
 *   URL or a page ADDED/REMOVED from the list changes the global hash.
 * - Pages missing from the cache are SKIPPED (checkStale reports them
 *   separately as [missing]); a hash over a partial cache is still useful —
 *   it will simply not equal the hash of a fully-cached run.
 * - Returns the sentinel 'no-cache' when NOTHING is cached (clean checkout,
 *   --fresh before fetch, or total network failure).
 *
 * run-etl.ts stamps this value into every generated JSON AFTER all fetching
 * has completed — the hash reflects the exact HTML parsed by the run.
 */
export function computeSourceHashForUrls(urls: string[], cacheDir: string = CACHE_DIR): string {
  const contributions: string[] = [];
  for (const url of [...urls].sort()) {
    const cachePath = getCachePath(url, cacheDir);
    if (!fs.existsSync(cachePath)) continue;
    const content = fs.readFileSync(cachePath, 'utf-8');
    contributions.push(`${url}:${hashContent(content)}`);
  }
  if (contributions.length === 0) return 'no-cache';
  return hashContent(contributions.join('\n'));
}

export type SourceHashStatus = 'current' | 'changed' | 'untracked';

/**
 * Classify a generated JSON's sourceHash against the current cache hash.
 *
 * - 'untracked': the generated file has NO sourceHash (legacy, pre-iter 184
 *   files) or the sentinel 'no-cache' (generated without any cached source) —
 *   a rebuild is required before the file can be trusted as current.
 * - 'current':  hashes match — the file was generated from exactly the
 *   source content that is still cached.
 * - 'changed':  hashes differ — the source pages changed since generation
 *   (or the cache is partial/refreshed) — re-run the ETL.
 */
export function classifySourceHash(
  generatedHash: string | null | undefined,
  currentHash: string
): SourceHashStatus {
  if (!generatedHash || generatedHash === 'no-cache' || generatedHash === 'N/A') {
    return 'untracked';
  }
  if (generatedHash === currentHash) return 'current';
  if (currentHash === 'no-cache') return 'untracked';
  return 'changed';
}

// ─── Fetch logic ───

export async function fetchPage(url: string, useCache = true): Promise<string> {
  if (useCache) {
    const cached = loadFromCache(url);
    if (cached) {
      console.log(`  [cache] ${url}`);
      return cached;
    }
  }

  console.log(`  [fetch] ${url}`);

  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'poe2-regex-ru-etl/1.0 (https://github.com/user/poe2-regex-ru)',
          'Accept': 'text/html',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const html = await response.text();
      saveToCache(url, html);
      return html;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`  [retry ${attempt}/${RETRY_COUNT}] ${lastError.message}`);
      if (attempt < RETRY_COUNT) {
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  throw new Error(`Failed to fetch ${url} after ${RETRY_COUNT} attempts: ${lastError?.message}`);
}

// ─── Internal helpers ───

function getCachePath(url: string, cacheDir: string = CACHE_DIR): string {
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  // Create a safe filename from URL
  const safeName = url
    .replace(/https?:\/\//, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 200);
  return path.join(cacheDir, `${safeName}.html`);
}

function loadFromCache(url: string): string | null {
  const cachePath = getCachePath(url);
  if (fs.existsSync(cachePath)) {
    const stat = fs.statSync(cachePath);
    const ageMs = Date.now() - stat.mtimeMs;
    // Cache is valid for 24 hours
    if (ageMs < CACHE_TTL_MS) {
      return fs.readFileSync(cachePath, 'utf-8');
    }
  }
  return null;
}

function saveToCache(url: string, html: string): void {
  const cachePath = getCachePath(url);
  fs.writeFileSync(cachePath, html, 'utf-8');
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
