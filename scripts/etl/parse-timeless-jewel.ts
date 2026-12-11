/**
 * parse-timeless-jewel.ts — One-off parser for Timeless Jewel atlas passives.
 *
 * iter 176 — NEW. NOT wired into `run-etl.ts`. Run manually:
 *
 *   npx tsx scripts/etl/parse-timeless-jewel.ts
 *
 * iter 187 (2026-12-12, poe2db 1.0 update) — data-hover is now ENCRYPTED.
 *   poe2db.tw migrated the `?s=` hover params from the readable URL-encoded
 *   `Data\AlternatePassiveSkills\<key>` form to an opaque encrypted token
 *   (`?s=LZ4…%3D`), so `decodeSourceKey()` can no longer recover the key.
 *   The href slug (`Sacrifice_of_Flesh`) is still plain and unique per node, so
 *   it is now the fallback identity. To keep node IDs stable for saved
 *   favorites/URL-sync, the script first tries to reuse the sourceKey stored
 *   in the EXISTING public/generated/timeless-jewel.json by matching slugs;
 *   genuinely new nodes get a slug-derived key.
 *
 * ## Why a separate script (not integrated into run-etl.ts)
 *
 *   1. Volume is tiny: 2 source pages, ~75 nodes total.
 *   2. The HTML structure (`<div class="col">…<a data-hover="?s=Data%5C…">…</a>…`)
 *      is different from the existing #ModsView / #RelicMods table parsers,
 *      so it would need a brand-new ETL type — overkill for a rarely-changing
 *      source.
 *   3. Output JSON is committed to the repo. Re-run only when GGG adds a new
 *      Timeless Jewel (then commit the regenerated file).
 *
 * ## What it does
 *
 *   For each of the 2 jewel pages on poe2db.tw:
 *     - Fetches the HTML (via the shared fetch-poe2db.ts cache).
 *     - Finds the `#ВневременнойсамоцветPassive` section.
 *     - Within the section, walks every `<div class="col">` block. Each block
 *       represents one atlas passive node and contains:
 *         • icon <img src="https://cdn.poe2db.tw/image/Art/2DArt/SkillIcons/passives/…">
 *         • name <a data-hover="?s=Data%5CAlternatePassiveSkills%2F<key>" href="/ru/<slug>">Russian name</a>
 *         • one or more effect lines <div class="implicitMod">…</div>
 *     - Extracts: sourceKey (URL-decoded from data-hover), slug, name, iconUrl,
 *       description (effect lines joined with `\n`, with HTML stripped and
 *       `<span class="mod-value">N</span>` collapsed to `N`).
 *     - iter 178: downloads each unique icon to `public/icons/atlas-nodes/`
 *       and stores the LOCAL relative path in `iconUrl` (e.g.
 *       `icons/atlas-nodes/AmanamusDefiance.webp`). Self-hosting avoids
 *       CDN latency on first page load. Falls back to the remote URL if
 *       download fails (rare — logged to stderr).
 *
 *   Output: `public/generated/timeless-jewel.json` validated against
 *   `AtlasJewelCategoryDataSchema`.
 *
 * ## Manual review step
 *
 *   After running, open the JSON in a diff view and sanity-check:
 *     - Node count per jewel matches the source page header (35 / 40).
 *     - No empty descriptions.
 *     - Names match `регис/undying_hate_nodes.txt` and `регис/heroic_tragedy_nodes.txt`.
 */
import * as cheerio from 'cheerio';
import * as fs from 'fs';
import * as path from 'path';
import { fetchPage, hashContent } from './fetch-poe2db.js';
import { AtlasJewelCategoryDataSchema } from '../../src/shared/schemas.js';
import type { AtlasJewelCategoryData, AtlasJewelId, AtlasNodeToken } from '../../src/shared/types.js';

const OUT_PATH = path.resolve(process.cwd(), 'public/generated/timeless-jewel.json');

interface JewelSource {
  id: AtlasJewelId;
  /** Russian display name of the jewel itself (header on poe2db). */
  name: string;
  /** poe2db.tw URL (Russian locale). */
  url: string;
  /** Anchor id of the passives section on the page. */
  sectionAnchor: string;
}

const JEWEL_SOURCES: JewelSource[] = [
  {
    id: 'undying-hate',
    name: 'Вечная ненависть',
    url: 'https://poe2db.tw/ru/Undying_Hate',
    // poe2db generates anchor ids by transliterating the section heading
    // "Вневременной самоцвет Passive" → "ВневременнойсамоцветPassive"
    // (whitespace stripped, leading uppercase preserved).
    sectionAnchor: 'ВневременнойсамоцветPassive',
  },
  {
    id: 'heroic-tragedy',
    name: 'Трагедия героев',
    url: 'https://poe2db.tw/ru/Heroic_Tragedy',
    sectionAnchor: 'ВневременнойсамоцветPassive',
  },
];

/** Decode the legacy `?s=Data%5CAlternatePassiveSkills%2F<key>` data-hover attribute.
 * Returns null for the encrypted `?s=LZ4…` format poe2db switched to (1.0). */
function decodeSourceKey(dataHover: string): string | null {
  // Format: "?s=Data%5CAlternatePassiveSkills%2Fabyss_notable_1"
  const match = dataHover.match(/\bs=([^&]+)/);
  if (!match) return null;
  const decoded = decodeURIComponent(match[1]);
  // Expect "Data\AlternatePassiveSkills\<key>"
  const keyMatch = decoded.match(/AlternatePassiveSkills[\\/](.+)$/);
  return keyMatch ? keyMatch[1] : null;
}

/** Strip HTML, collapse whitespace, keep numeric mod-values inline. */
function cleanText($: cheerio.CheerioAPI, el: cheerio.AnyNode): string {
  // Clone so we don't mutate the source DOM.
  const $clone = $(el).clone();
  // Replace <span class="mod-value">N</span> with the bare value (keeps "5%" readable).
  $clone.find('span.mod-value').each((_, span) => {
    const txt = $(span).text();
    $(span).replaceWith(txt);
  });
  const text = $clone.text().replace(/\s+/g, ' ').trim();
  return text;
}

/**
 * iter 178: localize icon URL — download the remote icon to
 * `public/icons/atlas-nodes/<filename>` and return the relative
 * local path. Skips download if file already exists (idempotent).
 * Falls back to the remote URL on download failure.
 *
 * Self-hosted icons avoid CDN TLS/DNS overhead on first page load
 * (15 unique icons, ~50KB total). Runtime resolverves the relative
 * path against `import.meta.env.BASE_URL` (see AtlasNodeList.tsx).
 */
const ICONS_DIR = path.resolve(process.cwd(), 'public/icons/atlas-nodes');
const ICON_URL_PREFIX = 'https://cdn.poe2db.tw/image/Art/2DArt/SkillIcons/passives/';
const iconCache = new Map<string, string>(); // remote URL → local path (or remote URL on failure)

function localizeIconUrl(remoteUrl: string): string {
  if (iconCache.has(remoteUrl)) return iconCache.get(remoteUrl)!;
  if (!remoteUrl.startsWith(ICON_URL_PREFIX)) {
    // Not a poe2db CDN URL — keep as-is.
    iconCache.set(remoteUrl, remoteUrl);
    return remoteUrl;
  }
  const fname = remoteUrl.slice(ICON_URL_PREFIX.length);
  const localFile = path.join(ICONS_DIR, fname);
  const localRel = `icons/atlas-nodes/${fname}`;

  if (fs.existsSync(localFile)) {
    iconCache.set(remoteUrl, localRel);
    return localRel;
  }

  // Download with browser-like headers (some CDNs 403 plain urllib).
  try {
    fs.mkdirSync(ICONS_DIR, { recursive: true });
    const resp = fetch(remoteUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Referer: 'https://poe2db.tw/',
        Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = Buffer.from(resp.arrayBuffer());
    fs.writeFileSync(localFile, buf);
    iconCache.set(remoteUrl, localRel);
    return localRel;
  } catch (e) {
    console.warn(
      `[parse-timeless-jewel] icon download failed: ${remoteUrl} — ${(e as Error).message}. ` +
        `Keeping remote URL as fallback.`,
    );
    iconCache.set(remoteUrl, remoteUrl);
    return remoteUrl;
  }
}

/**
 * Load the previous generation's slug → sourceKey mapping for a jewel
 * (iter 187). Keeps node ids (`undying-hate.abyss_keystone_3`) stable across
 * regenerations when poe2db no longer exposes the original key.
 */
function loadLegacyKeyMap(jewelId: string): Map<string, string> {
  const map = new Map<string, string>();
  try {
    if (!fs.existsSync(OUT_PATH)) return map;
    const prev = JSON.parse(fs.readFileSync(OUT_PATH, 'utf-8')) as AtlasJewelCategoryData;
    const jewel = prev.jewels?.find((j) => j.id === jewelId);
    if (!jewel?.nodes) return map;
    for (const node of jewel.nodes) {
      if (node.slug && node.sourceKey) map.set(node.slug, node.sourceKey);
    }
    if (map.size > 0) {
      console.log(`  [legacy] reusing ${map.size} existing sourceKeys for ${jewelId} (matched by slug)`);
    }
  } catch {
    // Missing/corrupt previous file — start fresh with slug-derived keys.
  }
  return map;
}

function parseJewel(html: string, source: JewelSource): AtlasNodeToken[] {
  const $ = cheerio.load(html);

  // Find the section by anchor id. poe2db uses raw cyrillic in the id.
  const sectionHeader = $(`#${source.sectionAnchor}`);
  if (sectionHeader.length === 0) {
    throw new Error(
      `Section #${source.sectionAnchor} not found on ${source.url}. ` +
      `Page structure may have changed — inspect HTML manually.`,
    );
  }

  // The section header sits inside a container; sibling structure varies.
  // iter 187: the id sits on the tab-pane <div> itself, so .col blocks must
  // be searched WITHIN the section. The legacy climb-up
  // (closest('div').parent().find('.col')) now also catches .col blocks from
  // SIBLING tab-panes sharing the parent wrapper (e.g. #AbyssPassive — 25
  // regular Abyss tree passives, NOT jewel notables) — keep it only as a
  // fallback for older page layouts.
  let container = sectionHeader.find('.col');
  if (container.length === 0) {
    container = sectionHeader.closest('div').parent().find('.col');
  }

  if (container.length === 0) {
    throw new Error(
      `No .col blocks found near #${source.sectionAnchor} on ${source.url}.`,
    );
  }

  const legacyKeyMap = loadLegacyKeyMap(source.id);

  const nodes: AtlasNodeToken[] = [];
  const seenKeys = new Set<string>();

  container.each((_, el) => {
    const $el = $(el);
    const $link = $el.find('a[data-hover]').first();
    if ($link.length === 0) return;

    const dataHover = $link.attr('data-hover') ?? '';
    // href: legacy "/ru/<slug>" or the new bare "<slug>" — both yield the slug.
    const href = $link.attr('href') ?? '';
    // iter 187: the icon is now ALSO wrapped in an <a data-hover> (no text),
    // so the name must come from the first anchor that has visible text.
    const $nameLink = $el.find('a').filter((_, a) => $(a).text().trim().length > 0).first();
    const name = $nameLink.text().trim();
    if (!name) return;
    // iter 187: encrypted hover param — fall back to the href slug, reusing
    // the legacy sourceKey when this node was already shipped before.
    const slug = href.split('/').filter(Boolean).pop() ?? '';
    if (!slug) return;
    const legacyKey = legacyKeyMap.get(slug);
    const sourceKey = decodeSourceKey(dataHover) ?? legacyKey ?? slug.toLowerCase();

    // Icon URL — first <img> with cdn.poe2db.tw src inside the block.
    // iter 178: download to public/icons/atlas-nodes/ and use local path.
    const $img = $el.find('img').first();
    const rawIconUrl = $img.attr('src') ?? '';
    if (!rawIconUrl.startsWith('http')) return; // skip placeholder/broken
    const iconUrl = localizeIconUrl(rawIconUrl);

    // Effects — every `.implicitMod` div under this block.
    const effectLines: string[] = [];
    $el.find('.implicitMod').each((_, modEl) => {
      const line = cleanText($, modEl);
      if (line) effectLines.push(line);
    });
    if (effectLines.length === 0) return; // skip nodes with no effects (data noise)
    const description = effectLines.join('\n');

    // Dedup by sourceKey — poe2db sometimes lists the same notable twice
    // (once per jewel socket variant).
    if (seenKeys.has(sourceKey)) return;
    seenKeys.add(sourceKey);

    nodes.push({
      id: `${source.id}.${sourceKey}`,
      jewel: source.id,
      name: { ru: name },
      description: { ru: description },
      iconUrl,
      slug,
      sourceKey,
    });
  });

  if (nodes.length === 0) {
    throw new Error(
      `Parsed 0 nodes from ${source.url}. Check HTML structure.`,
    );
  }

  console.log(`  [${source.id}] parsed ${nodes.length} nodes`);
  return nodes;
}

async function main(): Promise<void> {
  console.log('Timeless Jewel parser — iter 187 (encrypted data-hover fallback)');

  const jewels: AtlasJewelCategoryData['jewels'] = [];
  const sourceHashes: string[] = [];

  for (const source of JEWEL_SOURCES) {
    console.log(`\nFetching ${source.id} (${source.url})…`);
    const html = await fetchPage(source.url);
    sourceHashes.push(hashContent(html));
    const nodes = parseJewel(html, source);
    jewels.push({
      id: source.id,
      name: { ru: source.name },
      nodes,
    });
  }

  const output: AtlasJewelCategoryData = {
    version: new Date().toISOString(),
    category: 'timeless-jewel',
    source: 'poe2db.tw',
    sourceHash: hashContent(sourceHashes.join('|')),
    jewels,
  };

  // Validate against Zod schema before writing.
  const validated = AtlasJewelCategoryDataSchema.safeParse(output);
  if (!validated.success) {
    console.error('\nSchema validation FAILED:');
    console.error(JSON.stringify(validated.error.issues, null, 2));
    process.exit(1);
  }

  // Ensure output dir exists.
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf-8');

  const totalNodes = jewels.reduce((s, j) => s + j.nodes.length, 0);
  console.log(
    `\n✓ Wrote ${OUT_PATH}\n  ${jewels.length} jewels, ${totalNodes} nodes total`,
  );
}

main().catch((err) => {
  console.error('\nFATAL:', err);
  process.exit(1);
});
