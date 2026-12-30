/**
 * ETL Pipeline Orchestrator
 * Run with: pnpm etl
 *
 * Fetches mod data from poe2db.tw, normalizes, computes regex substrings,
 * computes optimizations, and generates JSON files in public/generated/.
 *
 * Category types:
 * - Type A: Pages with static HTML tables (Waystones, Tablets, Jewels)
 *   Tables use class "filters" (not "tablesorter"), rows have no role="row"
 * - Type B: Pages with JSON in new ModsView({...}) script (Belts, Rings, Amulets, Relics)
 *   Mod data is client-rendered via Mustache templates, but available as JSON
 * - Type A (RelicMods): Relics also have a #RelicMods tab with a static HTML table
 */
import { fetchPage, clearCache, getCacheInfo, computeSourceHashForUrls, classifySourceHash } from './etl/fetch-poe2db.js';
import { parseTypeAPage } from './etl/parse-tables.js';
import { parseTypeBPage, deduplicateGroups, type RawModGroupData } from './etl/parse-modifiers-calc.js';
import { normalizeTypeA, normalizeTypeB, extractTextAndRanges, filterImplicitSetBonuses, getImplicitTokensForCategory } from './etl/normalize.js';
import { computeAllRegexes } from './etl/compute-regex.js';
import { repairRangeArtifactRegexes } from './etl/repair-range-artifacts.js';
import { computeOptimizations } from './etl/compute-optimizations.js';
import { applyDialectOptimizations } from '../src/core/dp-factorizer.js';
import { assembleCategoryData, writeCategoryJson } from './etl/generate-dictionary.js';
import { buildFunctionalCategoryMap, classifyModFunctionalBlock } from './etl/classify-functional-category.js';
import { validateRegex, batchValidateItem } from '../src/core/regex-oracle.js';
import type { GameItemText } from '../src/core/poe2-regex-matcher.js';
import type { ModOrigin, JewelType, CategoryData, GameToken, OptimizationEntry } from '../src/shared/types.js';
import type { NormalizedMod } from './etl/normalize.js';
import * as path from 'path';
import * as fs from 'fs';

const OUTPUT_DIR = path.resolve(process.cwd(), 'public', 'generated');

interface CategoryConfig {
  name: string;
  urls: string[];
  type: 'A' | 'B' | 'relic' | 'jewel-modcalc';
  tabIds?: string[];
  tabOrigins?: Record<string, ModOrigin>;
  origin?: ModOrigin;
  deduplicate?: boolean;
}

const categories: CategoryConfig[] = [
  {
    name: 'waystone',
    urls: ['https://poe2db.tw/ru/Waystones'],
    type: 'A',
    tabIds: ['ПутевыекамниMods'],
    tabOrigins: { 'ПутевыекамниMods': 'normal' },
    origin: 'normal',
  },
  {
    name: 'waystone-desecrated',
    urls: ['https://poe2db.tw/ru/Waystones'],
    type: 'A',
    tabIds: ['DesecratedWaystoneMods'],
    tabOrigins: { 'DesecratedWaystoneMods': 'desecrated' },
    origin: 'desecrated',
  },
  {
    name: 'tablet',
    urls: ['https://poe2db.tw/ru/Tablet'],
    type: 'A',
    tabIds: ['БашниПредтечMods'],
    origin: 'normal',
  },
  {
    name: 'jewel',
    urls: ['https://poe2db.tw/ru/Jewels'],
    type: 'A',
    tabIds: ['JewelMods'],
    origin: 'normal',
  },
  {
    name: 'jewel-desecrated',
    urls: ['https://poe2db.tw/ru/Jewels'],
    type: 'A',
    tabIds: ['JewelsDesecratedMods'],
    origin: 'desecrated',
  },
  {
    name: 'jewel-corrupted',
    urls: ['https://poe2db.tw/ru/Jewels'],
    type: 'A',
    tabIds: ['JewelCorruptMods'],
    origin: 'corrupted',
  },
  {
    // iter 193: Time-Lost jewels (Утерянные рубин/изумруд/сапфир/алмаз) —
    // a separate item class with its own mod pool (radius upgrades and
    // «…пассивные умения в радиусе также дают: X»). Built from the four
    // Time-Lost ModCalc pages: normal + desecrated + corrupted +
    // corruption_upgrade + liquid-only pools, all in one self-contained
    // category file. (URLs also listed in JEWEL_MODCALC_URLS below for the
    // sourceHash contract — inlined here because `categories` is declared
    // earlier in the file.)
    name: 'jewel-time-lost',
    urls: [
      'https://poe2db.tw/ru/Time-Lost_Ruby#ModifiersCalc',
      'https://poe2db.tw/ru/Time-Lost_Emerald#ModifiersCalc',
      'https://poe2db.tw/ru/Time-Lost_Sapphire#ModifiersCalc',
      'https://poe2db.tw/ru/Time-Lost_Diamond#ModifiersCalc',
    ],
    type: 'jewel-modcalc',
    origin: 'normal',
  },
  {
    // iter 201: ALL 7 relic base pages, not just Urn+Seal. The two old
    // sources miss the mods of the other five bases entirely — found on a
    // real stash pool (2026-12-30): a Tapestry relic carried
    // «Боссы наносят уменьшенный на (7—6)% урон» (SanctumBossReducedDamage,
    // absent from relic.json) and the second honor-resist tier group
    // +(31—35)% (SanctumHonourResistance group B — the data only had group
    // A up to (20—22)). poe2db slugs: Ларец = Coffer, Курительница = Incense.
    name: 'relic',
    urls: [
      'https://poe2db.tw/ru/Urn_Relic',
      'https://poe2db.tw/ru/Amphora_Relic',
      'https://poe2db.tw/ru/Vase_Relic',
      'https://poe2db.tw/ru/Seal_Relic',
      'https://poe2db.tw/ru/Coffer_Relic',
      'https://poe2db.tw/ru/Tapestry_Relic',
      'https://poe2db.tw/ru/Incense_Relic',
    ],
    type: 'relic',
    tabIds: ['RelicMods'],
    origin: 'normal',
    deduplicate: true,
  },
  {
    name: 'belt',
    urls: ['https://poe2db.tw/ru/Belts'],
    type: 'B',
  },
  {
    name: 'ring',
    urls: ['https://poe2db.tw/ru/Rings'],
    type: 'B',
  },
  {
    name: 'amulet',
    urls: ['https://poe2db.tw/ru/Amulets'],
    type: 'B',
  },
];

/**
 * Canonical list of ALL ETL source pages (iter 184; iter 193 extension).
 *
 * This single list defines the GLOBAL sourceHash contract (see
 * fetch-poe2db.ts → computeSourceHashForUrls): category pages + the jewel
 * ModCalc pages fetched by buildJewelTypeMap() / buildJewelModCalcData().
 * Kept in one place so the hash computation (end of runEtl) and the
 * staleness check (checkStale) always agree on what "the source" is.
 *
 * iter 193: added Diamond + the four Time-Lost pages. Diamond is needed for
 * jewelType verification (its pool = exact union of Ruby+Emerald+Sapphire);
 * Time-Lost pages are the source for the new jewel-time-lost category and
 * the liquid pools.
 */
const JEWEL_MODCALC_URLS = [
  'https://poe2db.tw/ru/Ruby#ModifiersCalc',
  'https://poe2db.tw/ru/Emerald#ModifiersCalc',
  'https://poe2db.tw/ru/Sapphire#ModifiersCalc',
  // iter 193 (1.0): Diamond + Time-Lost base pages
  'https://poe2db.tw/ru/Diamond#ModifiersCalc',
  'https://poe2db.tw/ru/Time-Lost_Ruby#ModifiersCalc',
  'https://poe2db.tw/ru/Time-Lost_Emerald#ModifiersCalc',
  'https://poe2db.tw/ru/Time-Lost_Sapphire#ModifiersCalc',
  'https://poe2db.tw/ru/Time-Lost_Diamond#ModifiersCalc',
];

/** Regular (non-Time-Lost) jewel ModCalc pages — jewelType membership pool.
 * iter 193 cleanup: JEWEL_MODCALC_REGULAR_URLS / JEWEL_MODCALC_TIME_LOST_URLS
 * slice constants removed — buildJewelTypeMaps() slices JEWEL_MODCALC_PAGE_DEFS
 * directly, the URL-list constants were dead code after the refactor. */

const SOURCE_URLS: string[] = (() => {
  const urls = new Set<string>();
  for (const cat of categories) {
    for (const url of cat.urls) urls.add(url);
  }
  for (const url of JEWEL_MODCALC_URLS) urls.add(url);
  return [...urls];
})();

/**
 * Deduplicate mods by their raw text (both pages may have identical mods).
 * Also deduplicates by ID — some poe2db.tw pages output the same mod row
 * multiple times (e.g., waystone earth effects appear 4x per effect).
 */
function deduplicateMods(mods: NormalizedMod[]): NormalizedMod[] {
  const seen = new Set<string>();
  const result: NormalizedMod[] = [];
  for (const mod of mods) {
    // Key combines rawText and id — if both match, it's a true duplicate
    const key = `${mod.id}::${mod.rawText.ru}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(mod);
    }
  }
  return result;
}

/**
 * Apply i18n overrides from scripts/etl/i18n-overrides.json.
 * Patches tokens in the generated JSON files where poe2db.tw has no Russian text.
 * Only overrides rawText.ru and rawTextTemplate.ru; regex.ru is recomputed
 * using the same minimal-unique-substring algorithm against the category's tokens.
 */
/**
 * Extract the "text suffix" from a rawTextTemplate (same logic as compute-regex.ts).
 * This is the text after the last # or ## placeholder, with leading non-letters stripped.
 */
function extractTemplateSuffix(template: string): string {
  const lastHashIdx = template.lastIndexOf('#');
  if (lastHashIdx === -1) return '';
  let suffix = template.substring(lastHashIdx + 1);
  suffix = suffix.replace(/^[^a-zA-Zа-яА-ЯёЁ]*/, '');
  return suffix.trim();
}

/**
 * Normalize a rawTextTemplate into a "family key" (same logic as compute-regex.ts).
 */
function normalizeTemplate(template: string): string {
  return template
    .replace(/##/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract the "regex prefix" from a rawTextTemplate (same logic as compute-regex.ts).
 * ONLY used for dual-number mods — single-number mods don't need prefix
 * since .* does NOT cross block boundaries (verified in-game Phase 7).
 */
function extractTemplatePrefixForOverride(template: string): string {
  // Only dual-number mods need prefix
  const isDualNumber = /\d*#\s*до\s*#/.test(template) || /#\s*до\s*#/.test(template);
  if (!isDualNumber) return '';

  let firstHashIdx = -1;
  for (let i = 0; i < template.length; i++) {
    if (template[i] === '#') {
      firstHashIdx = i;
      break;
    }
  }
  if (firstHashIdx === -1) return '';
  if (firstHashIdx === 0) return '';

  let prefix = template.substring(0, firstHashIdx).trim();
  prefix = prefix.replace(/[^a-zA-Zа-яА-ЯёЁ]+$/, '');

  if (prefix.length < 2) return '';

  const words = prefix.split(/\s+/);
  if (words.length > 3) {
    let result = words.slice(-3).join(' ');
    if (result.length > 25) {
      const twoWords = words.slice(-2).join(' ');
      if (twoWords.length >= 2) result = twoWords;
    }
    return result;
  }
  return prefix;
}

function applyI18nOverrides() {
  const overridesPath = path.resolve(process.cwd(), 'scripts', 'etl', 'i18n-overrides.json');
  if (!fs.existsSync(overridesPath)) {
    console.log('\n  No i18n-overrides.json found, skipping override step.');
    return;
  }

  const overridesFile = JSON.parse(fs.readFileSync(overridesPath, 'utf-8'));
  const overrides: Record<string, { rawText: string; rawTextTemplate?: string; regex?: string; source?: string }> =
    overridesFile.overrides || {};

  const overrideIds = new Set(Object.keys(overrides));
  if (overrideIds.size === 0) {
    console.log('\n  No overrides defined in i18n-overrides.json.');
    return;
  }

  console.log(`\n=== Applying i18n overrides (${overrideIds.size} tokens) ===`);

  /**
   * iter 193: resolve an override for a token. Two key forms are supported:
   *   1. `<token.id>`            — legacy form; breaks when poe2db churns
   *                                positional ids (normal_5 → normal_6).
   *   2. `<category>||<template>` — stable form keyed by the poe2db template
   *                                text (rawTextTemplate, falling back to
   *                                rawText). Survives id churn; prefer this
   *                                form for new overrides.
   */
  const resolveOverride = (token: GameToken, category: string) =>
    overrides[token.id]
    ?? overrides[`${category}||${token.rawTextTemplate.ru}`]
    ?? overrides[`${category}||${token.rawText.ru}`];

  // Process each generated JSON file
  const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
  let totalPatched = 0;

  for (const jsonFile of jsonFiles) {
    const filePath = path.join(OUTPUT_DIR, jsonFile);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as CategoryData;

    // iter 184 fix: public/generated/ contains non-CategoryData files (e.g.
    // timeless-jewel.json uses a `jewels` schema, no `tokens` array). Without
    // this guard applyI18nOverrides crashed with "data.tokens is not
    // iterable" on every ETL run since iter 176 — the weekly CI ETL never
    // completed and generated data stayed stale.
    if (!Array.isArray(data.tokens)) continue;

    // First pass: apply rawText/rawTextTemplate overrides to all tokens.
    // iter 193: resolved (token, override) pairs are COLLECTED — the second
    // pass must NOT re-resolve: template-key lookups (`category||template`)
    // match the ORIGINAL poe2db text, which the first pass has just replaced.
    let patched = 0;
    const applied: { token: GameToken; override: typeof overrides[string] }[] = [];
    for (const token of data.tokens) {
      const override = resolveOverride(token, data.category);
      if (!override) continue;

      token.rawText.ru = override.rawText;
      if (override.rawTextTemplate) {
        token.rawTextTemplate.ru = override.rawTextTemplate;
      }

      // iter 92 fix: re-classify functionalCategory using the new (Russian) text.
      // The original functionalCategory was computed from the pre-override text
      // (often English, since poe2db.tw breachborn/essence tiers sometimes lack
      // Russian translations). Russian text matches Russian classification patterns,
      // so re-classification gives the correct semantic category.
      // Only reclassify jewel/jewellery tokens (waystone/tablet/relic don't use
      // functionalCategory).
      if (token.functionalCategory !== undefined) {
        token.functionalCategory = classifyModFunctionalBlock(token.tags, override.rawText);
      }

      applied.push({ token, override });
      patched++;
    }

    if (patched === 0) continue;

    // Second pass: recompute regex.ru for ALL overridden tokens
    // using the same template-family algorithm as compute-regex.ts.
    // Build exclusion set from all tokens' rawText (including the already-patched ones).
    const allTokenTexts = data.tokens.map((t: GameToken) => t.rawText.ru.toLowerCase());
    const exclusionSubs = new Set<string>();
    for (const text of allTokenTexts) {
      for (let len = 1; len <= Math.min(text.length, 30); len++) {
        for (let i = 0; i <= text.length - len; i++) {
          exclusionSubs.add(text.substring(i, i + len));
        }
      }
    }

    // Also build family-key set for same-family detection
    const familyKeys = new Map<string, string[]>();
    for (const token of data.tokens) {
      const fk = normalizeTemplate(token.rawTextTemplate.ru);
      if (!familyKeys.has(fk)) familyKeys.set(fk, []);
      familyKeys.get(fk)!.push(token.id);
    }

    let totalPatchedInFile = 0;
    for (const { token, override } of applied) {
      const template = token.rawTextTemplate.ru;
      const hasPlaceholder = template.includes('#');

      // Fix familyKey.ru: recompute from the (now-Russian) template
      token.familyKey.ru = normalizeTemplate(template);

      // Fix hasMultiPlaceholder: recompute from the template
      const placeholderCount = (template.match(/#+/g) || []).length;
      token.hasMultiPlaceholder = placeholderCount >= 2;

      // Fix regexPrefix: recompute from the template
      token.regexPrefix.ru = extractTemplatePrefixForOverride(template);

      // If override specifies a regex explicitly, use it (skip recomputation)
      if (override.regex) {
        token.regex.ru = override.regex;
        token.hasYofication = false;
        token.yoficationPositions = [];
        // iter 153 (KI#10/KI#12 hardening): mark this token as manually
        // overridden so the iterative optimizer (Step 10) skips it.
        // Without this flag, trySuffixShortening/tryFixFN would clobber
        // the explicit override (regressing KI#10 'едкость предметов' and
        // KI#12 tier-agnostic relic regexes) on every fresh ETL run.
        token.manualOverride = true;
        totalPatched++;
        totalPatchedInFile++;
        console.log(`  Patched: ${token.id} -> "${override.rawText.slice(0, 50)}..." (regex: "${token.regex.ru}" [explicit, manualOverride])`);
        continue;
      }

      if (hasPlaceholder) {
        // Strategy 1: Template-family suffix (same as compute-regex.ts)
        const fullSuffix = extractTemplateSuffix(template);
        const familyKey = normalizeTemplate(template);
        const sameFamily = familyKeys.get(familyKey) || [];

        if (fullSuffix.length >= 3) {
          // Try to find shortest unique suffix by trimming from the left
          let bestSuffix: string | null = null;
          const words = fullSuffix.split(/\s+/);

          for (let skipWords = 0; skipWords < words.length; skipWords++) {
            const candidate = words.slice(skipWords).join(' ').toLowerCase();
            if (candidate.length < 3) break;

            // Check uniqueness: candidate must NOT appear in tokens from OTHER families
            // Compound families are NO LONGER exempt — their overlap causes cross-family FP
            let isUnique = true;
            for (const otherToken of data.tokens) {
              if (sameFamily.includes(otherToken.id)) continue;

              if (otherToken.rawText.ru.toLowerCase().includes(candidate)) {
                isUnique = false;
                break;
              }
            }

            if (isUnique) {
              bestSuffix = words.slice(skipWords).join(' ');
              // Keep looking for shorter versions
            } else {
              // Further trimming makes it non-unique — stop
              break;
            }
          }

          if (bestSuffix) {
            token.regex.ru = bestSuffix;
          } else {
            // Fallback: use full suffix
            token.regex.ru = fullSuffix;
          }
        } else {
          // Suffix too short — fallback to substring search on rawText
          token.regex.ru = findShortestUniqueSubstring(override.rawText.toLowerCase(), exclusionSubs, 5);
        if (!token.regex.ru || token.regex.ru.length === 0) {
          token.regex.ru = findShortestUniqueSubstring(override.rawText.toLowerCase(), exclusionSubs, 3);
        }
        }
      } else {
        // Strategy 2: Substring search for literal (non-ranged) tokens
        // Need to exclude substrings from the token's own rawText
        const ownSubs = new Set<string>();
        const targetLower = override.rawText.toLowerCase();
        for (let len = 1; len <= targetLower.length; len++) {
          for (let i = 0; i <= targetLower.length - len; i++) {
            ownSubs.add(targetLower.substring(i, i + len));
          }
        }
        const effectiveExclusion = new Set([...exclusionSubs].filter(s => !ownSubs.has(s)));
        token.regex.ru = findShortestUniqueSubstring(targetLower, effectiveExclusion, 5);
        if (!token.regex.ru || token.regex.ru.length === 0) {
          token.regex.ru = findShortestUniqueSubstring(targetLower, effectiveExclusion, 3);
        }
        if (!token.regex.ru || token.regex.ru.length === 0) {
          token.regex.ru = targetLower;
        }
      }

      // Reset yofication for overridden tokens
      token.hasYofication = false;
      token.yoficationPositions = [];

      totalPatched++;
      totalPatchedInFile++;
      console.log(`  Patched: ${token.id} -> "${override.rawText.slice(0, 50)}..." (regex: "${token.regex.ru}")`);
    }

    if (totalPatchedInFile > 0) {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
    }
  }

  console.log(`  Total tokens patched: ${totalPatched}`);
}

/** Helper: find shortest unique substring of target that is NOT in exclusion set */
function findShortestUniqueSubstring(target: string, exclusionSubs: Set<string>, minLen: number): string {
  for (let len = minLen; len <= target.length; len++) {
    for (let i = 0; i <= target.length - len; i++) {
      const candidate = target.substring(i, i + len);
      if (!exclusionSubs.has(candidate)) {
        return candidate;
      }
    }
  }
  return target;
}

// (pre-193 normalizeRawTextForMatching removed together with the modCode-based
//  jewel classification — jewelMatchKey() above replaces it)

// ─── Jewel ModCalc helpers (iter 193) ──────────────────────────────────────

/**
 * Robust matching key for jewel mod templates.
 *
 * The merged Jewels#JewelMods tab and the per-base ModCalc pages sometimes
 * format the SAME mod differently: «(##)% … вами Истощения» vs «##% …
 * вамиИстощения», «##» vs «#», stray spacing. The key collapses everything
 * that is not a letter: placeholder runs → '#', parens/dashes dropped, ALL
 * whitespace removed, lowercased.
 */
function jewelMatchKey(template: string): string {
  return template
    .replace(/[#]+/g, '#')
    .replace(/[()[\]{}—–]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** A single jewel ModCalc page: URL + which jewel base it describes. */
interface JewelModCalcPage {
  url: string;
  type: 'ruby' | 'emerald' | 'sapphire' | 'diamond'
      | 'time_lost_ruby' | 'time_lost_emerald' | 'time_lost_sapphire' | 'time_lost_diamond';
}

const JEWEL_MODCALC_PAGE_DEFS: JewelModCalcPage[] = [
  { url: 'https://poe2db.tw/ru/Ruby#ModifiersCalc', type: 'ruby' },
  { url: 'https://poe2db.tw/ru/Emerald#ModifiersCalc', type: 'emerald' },
  { url: 'https://poe2db.tw/ru/Sapphire#ModifiersCalc', type: 'sapphire' },
  { url: 'https://poe2db.tw/ru/Diamond#ModifiersCalc', type: 'diamond' },
  { url: 'https://poe2db.tw/ru/Time-Lost_Ruby#ModifiersCalc', type: 'time_lost_ruby' },
  { url: 'https://poe2db.tw/ru/Time-Lost_Emerald#ModifiersCalc', type: 'time_lost_emerald' },
  { url: 'https://poe2db.tw/ru/Time-Lost_Sapphire#ModifiersCalc', type: 'time_lost_sapphire' },
  { url: 'https://poe2db.tw/ru/Time-Lost_Diamond#ModifiersCalc', type: 'time_lost_diamond' },
];

/** Fetch + parse one ModCalc page (fetchPage → shared 24h cache). */
async function fetchJewelModCalcGroups(url: string): Promise<RawModGroupData[]> {
  const html = await fetchPage(url);
  return parseTypeBPage(html);
}

/**
 * Build the template→jewel-base membership map from the given pages' NATURAL
 * (`normal`) pools. Diamond pages are skipped: their pool is the exact union
 * of R+E+S (verified poe2db 2026-12-24) and would mark everything 'shared'.
 */
async function buildTemplateMembership(
  pages: JewelModCalcPage[]
): Promise<Map<string, Set<'ruby' | 'emerald' | 'sapphire'>>> {
  const membership = new Map<string, Set<'ruby' | 'emerald' | 'sapphire'>>();
  for (const page of pages) {
    if (page.type === 'diamond' || page.type === 'time_lost_diamond') continue;
    let groups: RawModGroupData[];
    try {
      groups = await fetchJewelModCalcGroups(page.url);
    } catch (err) {
      console.warn(`  WARNING: Failed to fetch ${page.url}:`, (err as Error).message);
      continue;
    }
    const base = page.type.replace('time_lost_', '') as 'ruby' | 'emerald' | 'sapphire';
    for (const group of groups) {
      if (group.origin !== 'normal') continue;
      for (const tier of group.tiers) {
        for (const seg of extractTextAndRanges(tier.descriptionHtml)) {
          const key = jewelMatchKey(seg.rawTextTemplate);
          if (!key) continue;
          const set = membership.get(key) || new Set();
          set.add(base);
          membership.set(key, set);
        }
      }
    }
  }
  return membership;
}

/** Classify mods against a membership map (single type or 'shared'). */
function classifyByMembership(
  mods: NormalizedMod[],
  membership: Map<string, Set<'ruby' | 'emerald' | 'sapphire'>>,
): { map: Record<string, JewelType>; typed: number; shared: number } {
  const map: Record<string, JewelType> = {};
  let typed = 0;
  let shared = 0;
  for (const mod of mods) {
    const types = membership.get(jewelMatchKey(mod.rawTextTemplate.ru));
    if (types && types.size === 1) {
      map[mod.id] = types.values().next().value!;
      typed++;
    } else {
      // No match (corrupted/desecrated/liquid/legacy mods) → shared;
      // the runtime keyword heuristic (classifyJewelType Strategy 2) refines it.
      map[mod.id] = 'shared';
      shared++;
    }
  }
  return { map, typed, shared };
}

/**
 * Build jewelType maps for ALL jewel-family tokens (iter 193 rewrite).
 *
 * The pre-193 implementation matched tokens to ModCalc pages by modCode —
 * but poe2db now serves ENCRYPTED hover links
 * (https://cdn.poe2db.tw/cache2/…), so extractCodeFromHover() returns
 * undefined and modCode degrades to positional garbage (`normal_5`), which
 * collides across pages and classified 193/204 jewel tokens as 'shared'.
 * The new implementation matches by TEXT membership in the Ruby/Emerald/
 * Sapphire natural pools (regular) and the Time-Lost equivalents (TL).
 */
async function buildJewelTypeMaps(
  allJewelMods: NormalizedMod[]
): Promise<{ regularTypeMap: Record<string, JewelType>; timeLostTypeMap: Record<string, JewelType> }> {
  console.log('\n=== Building jewel type maps (iter 193: text-membership) ===');

  const regularMembership = await buildTemplateMembership(JEWEL_MODCALC_PAGE_DEFS.slice(0, 4));
  const timeLostMembership = await buildTemplateMembership(JEWEL_MODCALC_PAGE_DEFS.slice(4));
  console.log(`  membership keys: regular ${regularMembership.size}, time-lost ${timeLostMembership.size}`);

  const regular = classifyByMembership(allJewelMods, regularMembership);
  const timeLost = classifyByMembership(allJewelMods, timeLostMembership);
  console.log(`  regular:    ${regular.typed} typed / ${regular.shared} shared of ${allJewelMods.length} jewel-family tokens`);
  console.log(`  time-lost: ${timeLost.typed} typed / ${timeLost.shared} shared`);

  return { regularTypeMap: regular.map, timeLostTypeMap: timeLost.map };
}

/**
 * Normalize ModCalc groups into tokens with CONTENT-HASH ids
 * (`<category>.mod_<hash>`). Positional modCode (`normal_5`) is stripped —
 * it is unstable across poe2db refreshes and collides between pages; the
 * hash id is unique per (rawText, origin).
 */
function normalizeGroupsWithHashIds(groups: RawModGroupData[], category: string): NormalizedMod[] {
  const stripped = groups.map(g => ({
    ...g,
    genGroup: '',
    tiers: g.tiers.map(t => ({ ...t, modCode: '' })),
  }));
  return stripped.flatMap(g => g.tiers.flatMap(t => normalizeTypeB(t, g, category)));
}

/**
 * iter 193: extend the `jewel` category with 1.0 content from the regular
 * ModCalc pages (Ruby/Emerald/Sapphire/Diamond):
 *   1. RELABEL merged-tab tokens that are actually Liquid Emotions mods —
 *      their text matches a liquid-pool template that is NOT in any natural
 *      pool (origin 'normal' → 'liquid'; 12 such tokens on the 2026-12-24
 *      poe2db state).
 *   2. APPEND the remaining liquid-only templates as new 'liquid' tokens
 *      (31 templates were missing from the merged tab entirely).
 *   3. APPEND Orb-of-Sacrifice mods as 'corruption_upgrade' tokens (7).
 */
async function extendJewelCategoryWithModCalc(normalized: NormalizedMod[]): Promise<NormalizedMod[]> {
  console.log('  iter 193: jewel ModCalc extension (liquid + Orb of Sacrifice)…');

  const loaded: RawModGroupData[][] = [];
  for (const page of JEWEL_MODCALC_PAGE_DEFS.slice(0, 4)) {
    try {
      loaded.push(await fetchJewelModCalcGroups(page.url));
    } catch (err) {
      console.warn(`  WARNING: failed ${page.url}:`, (err as Error).message);
    }
  }
  const pick = (origin: ModOrigin): RawModGroupData[] =>
    loaded.flatMap(groups => groups.filter(g => g.origin === origin));
  const keysOf = (groups: RawModGroupData[]): Set<string> => {
    const keys = new Set<string>();
    for (const g of groups) {
      for (const t of g.tiers) {
        for (const seg of extractTextAndRanges(t.descriptionHtml)) {
          keys.add(jewelMatchKey(seg.rawTextTemplate));
        }
      }
    }
    return keys;
  };

  const naturalKeys = keysOf(pick('normal'));
  const liquidKeys = keysOf(pick('liquid'));
  const liquidOnlyKeys = new Set([...liquidKeys].filter(k => !naturalKeys.has(k)));

  // 0. REMOVE merged-tab strays that are Time-Lost-only templates. The merged
  // Jewels#JewelMods tab mixes in a few TL-liquid mods («Значимые пассивные
  // умения в радиусе также дают: +##% к сопротивлению X», 4 tokens on the
  // 2026-12-24 state) — they cannot roll on regular jewels and are covered by
  // jewel-time-lost.json. Keeping them also creates suffix collisions with
  // the new Orb-of-Sacrifice tokens (degraded regexes).
  const regularAllKeys = new Set([...naturalKeys, ...liquidKeys]);
  const tlExclusiveKeys = new Set<string>();
  for (const page of JEWEL_MODCALC_PAGE_DEFS.slice(4)) {
    try {
      const groups = await fetchJewelModCalcGroups(page.url);
      for (const g of groups) {
        if (g.origin !== 'normal' && g.origin !== 'liquid') continue;
        for (const t of g.tiers) {
          for (const seg of extractTextAndRanges(t.descriptionHtml)) {
            const k = jewelMatchKey(seg.rawTextTemplate);
            if (!regularAllKeys.has(k)) tlExclusiveKeys.add(k);
          }
        }
      }
    } catch (err) {
      console.warn(`  WARNING: failed ${page.url}:`, (err as Error).message);
    }
  }
  const beforeRemoval = normalized.length;
  normalized = normalized.filter(mod =>
    !(mod.origin === 'normal' && tlExclusiveKeys.has(jewelMatchKey(mod.rawTextTemplate.ru)))
  );
  if (beforeRemoval !== normalized.length) {
    console.log(`    removed ${beforeRemoval - normalized.length} Time-Lost-only strays (covered by jewel-time-lost.json)`);
  }

  // 1. Relabel merged-tab normal tokens that are liquid-only mods
  let relabeled = 0;
  for (const mod of normalized) {
    if (mod.origin !== 'normal') continue;
    if (liquidOnlyKeys.has(jewelMatchKey(mod.rawTextTemplate.ru))) {
      mod.origin = 'liquid';
      relabeled++;
    }
  }

  // 2. Append missing liquid-only tokens (content-hash ids, category 'jewel')
  const existingLiquidKeys = new Set(
    normalized.filter(m => m.origin === 'liquid').map(m => jewelMatchKey(m.rawTextTemplate.ru))
  );
  const missingLiquidKeys = new Set([...liquidOnlyKeys].filter(k => !existingLiquidKeys.has(k)));
  const liquidGroups = pick('liquid')
    .map(g => ({
      ...g,
      tiers: g.tiers.filter(t =>
        extractTextAndRanges(t.descriptionHtml).some(s => missingLiquidKeys.has(jewelMatchKey(s.rawTextTemplate)))),
    }))
    .filter(g => g.tiers.length > 0);
  const appendedLiquid = normalizeGroupsWithHashIds(liquidGroups, 'jewel');

  // 3. Append corruption_upgrade (Orb of Sacrifice) tokens
  const appendedUpgrades = normalizeGroupsWithHashIds(pick('corruption_upgrade'), 'jewel');

  const result = deduplicateMods([...normalized, ...appendedLiquid, ...appendedUpgrades]);
  console.log(`    liquid: relabeled ${relabeled}, appended ${appendedLiquid.length}; corruption_upgrade: appended ${appendedUpgrades.length}`);
  return result;
}

/**
 * iter 193: jewel-corrupted — append corrupted templates present in the
 * ModCalc corrupted pools but missing from the merged-tab output (1 template
 * on the 2026-12-24 state: «Вы не можете получить эффект Скованности»).
 */
async function extendJewelCorruptedWithModCalc(normalized: NormalizedMod[]): Promise<NormalizedMod[]> {
  const existingKeys = new Set(normalized.map(m => jewelMatchKey(m.rawTextTemplate.ru)));
  const corruptedGroups: RawModGroupData[] = [];
  for (const page of JEWEL_MODCALC_PAGE_DEFS) {
    try {
      const groups = await fetchJewelModCalcGroups(page.url);
      for (const g of groups) {
        if (g.origin !== 'corrupted') continue;
        const tiers = g.tiers.filter(t =>
          extractTextAndRanges(t.descriptionHtml).some(s => !existingKeys.has(jewelMatchKey(s.rawTextTemplate))));
        if (tiers.length > 0) corruptedGroups.push({ ...g, tiers });
      }
    } catch (err) {
      console.warn(`  WARNING: failed ${page.url}:`, (err as Error).message);
    }
  }
  if (corruptedGroups.length === 0) return normalized;
  const appended = normalizeGroupsWithHashIds(corruptedGroups, 'jewel-corrupted');
  console.log(`  iter 193: jewel-corrupted appended ${appended.length} ModCalc-only corrupted tokens`);
  return deduplicateMods([...normalized, ...appended]);
}

// (pre-193 modCode-based classification removed — see buildJewelTypeMaps above)

/**
 * Check staleness of all cached source pages vs generated JSON files.
 *
 * iter 184: for every generated JSON, the `sourceHash` field is now COMPARED
 * against the current global source hash (computeSourceHashForUrls over
 * SOURCE_URLS):
 *   [current]   — file generated from exactly the still-cached content
 *   [changed]   — source pages changed since the file was generated
 *   [untracked] — legacy file without sourceHash (or 'no-cache' sentinel) —
 *                 rebuild required before it can be trusted
 * Cache age is still reported per URL separately (TTL is 24h).
 * Returns true if any source page is stale/missing OR any generated file is
 * changed/untracked.
 */
function checkStale(): boolean {
  console.log('=== Checking ETL data staleness ===\n');

  // Collect all unique URLs from category configs + jewel ModCalc pages
  const allUrls = new Set<string>();
  for (const cat of categories) {
    for (const url of cat.urls) {
      allUrls.add(url);
    }
  }
  // Jewel ModCalc pages (iter 193: + Diamond + Time-Lost)
  for (const url of JEWEL_MODCALC_URLS) {
    allUrls.add(url);
  }

  let staleCount = 0;
  let missingCount = 0;
  let freshCount = 0;

  for (const url of allUrls) {
    const info = getCacheInfo(url);
    const ageHours = info.ageMs ? (info.ageMs / (60 * 60 * 1000)).toFixed(1) : 'N/A';
    if (!info.cached) {
      console.log(`  [missing] ${url}`);
      missingCount++;
    } else if (info.stale) {
      console.log(`  [stale]   ${url} (age: ${ageHours}h, hash: ${info.contentHash})`);
      staleCount++;
    } else {
      console.log(`  [fresh]   ${url} (age: ${ageHours}h, hash: ${info.contentHash})`);
      freshCount++;
    }
  }

  // Compare generated JSON source hashes against the current source content
  // (iter 184 — previously only printed the field without comparing it).
  const currentHash = computeSourceHashForUrls(SOURCE_URLS);
  console.log(`\n  Current global source hash: ${currentHash}`);

  let changedCount = 0;
  let untrackedCount = 0;
  let currentCount = 0;

  console.log('\n  Generated JSON files:');
  if (!fs.existsSync(OUTPUT_DIR)) {
    console.log('    No generated/ directory found');
  } else {
    const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
    for (const jsonFile of jsonFiles) {
      const filePath = path.join(OUTPUT_DIR, jsonFile);
      const stat = fs.statSync(filePath);
      const ageMs = Date.now() - stat.mtimeMs;
      const ageHours = (ageMs / (60 * 60 * 1000)).toFixed(1);
      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      // iter 198: timeless-jewel.json is produced by parse-timeless-jewel.ts
      // with its own sourceHash — it is not covered by the global ETL hash and
      // used to make --check-stale exit 1 on every run. Skip non-category files.
      if (!Array.isArray(data.tokens)) {
        console.log(`    [skip]    ${jsonFile}: non-category schema (own pipeline)`);
        continue;
      }
      const status = classifySourceHash(data.sourceHash, currentHash);
      if (status === 'changed') changedCount++;
      else if (status === 'untracked') untrackedCount++;
      else currentCount++;
      console.log(`    [${status}] ${jsonFile}: age=${ageHours}h, sourceHash=${data.sourceHash || 'N/A'}, tokens=${data.tokens?.length || 0}`);
    }
  }

  console.log(`\n  Summary: ${freshCount} fresh, ${staleCount} stale, ${missingCount} missing; generated: ${currentCount} current, ${changedCount} changed, ${untrackedCount} untracked`);
  return staleCount > 0 || missingCount > 0 || changedCount > 0 || untrackedCount > 0;
}

async function runEtl() {
  console.log('=== PoE2 Regex RU — ETL Pipeline ===\n');

  // Handle --fresh flag: clear cache before fetching
  if (process.argv.includes('--fresh')) {
    const deleted = clearCache();
    console.log(`  --fresh: Cleared ${deleted} cached HTML files\n`);
  }

  // Handle --check-stale flag: report staleness and exit
  if (process.argv.includes('--check-stale')) {
    const hasStale = checkStale();
    process.exit(hasStale ? 1 : 0);
  }

  console.log(`Output directory: ${OUTPUT_DIR}\n`);

  // Ensure output directory exists
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  // iter 184 (brief §5): the source hash is NO LONGER computed here.
  // Previously it was derived from the pre-fetch cache state — with --fresh
  // (or on a clean CI runner) the cache was still empty at this point, so
  // every run stamped the meaningless 'no-cache' sentinel into the generated
  // JSONs. The REAL hash is computed AFTER all fetching has completed (see
  // Step 11 at the end of runEtl) from the exact HTML this run parsed.
  // Category JSONs are written without sourceHash and stamped in Step 11.
  const writtenCategoryFiles: string[] = [];

  // Collect all jewel mods across all jewel categories for building jewelTypeMap
  const allJewelMods: NormalizedMod[] = [];
  // Collect all jewellery mods (amulet/ring/belt) for building functionalCategoryMap
  const allJewelleryMods: NormalizedMod[] = [];
  // iter 193 cleanup: `jewelTypeMap` holder removed — the destructured
  // `regularTypeMap` / `timeLostTypeMap` are consumed directly below.
  let functionalCategoryMap: Record<string, string> | undefined;

  for (const cat of categories) {
    console.log(`\n=== Processing ${cat.name} ===`);

    try {
      // Step 1: Fetch HTML
      console.log('  Step 1: Fetching HTML...');
      const rawHtmls = await Promise.all(cat.urls.map(url => fetchPage(url)));

      // Step 2: Parse
      console.log('  Step 2: Parsing...');
      let normalized: NormalizedMod[] = [];

      if (cat.type === 'A') {
        const rawMods = rawHtmls.flatMap(html => {
          if (cat.tabIds && cat.tabIds.length > 0) {
            return cat.tabIds.flatMap(tabId => {
              const origin = cat.tabOrigins?.[tabId] || cat.origin || 'normal';
              return parseTypeAPage(html, tabId, origin);
            });
          }
          // Parse all tabs
          return parseTypeAPage(html, '', cat.origin || 'normal');
        });

        normalized = rawMods.flatMap(mod =>
          normalizeTypeA(mod, cat.name, mod.origin || cat.origin || 'normal')
        );
      } else if (cat.type === 'relic') {
        // Relics: parse the #RelicMods HTML table from each page
        const rawMods = rawHtmls.flatMap(html => {
          return parseTypeAPage(html, 'RelicMods', 'normal');
        });

        normalized = rawMods.flatMap(mod =>
          normalizeTypeA(mod, cat.name, mod.origin || 'normal')
        );
      } else if (cat.type === 'B') {
        // Type B: parse JSON from ModsView
        const allGroups = rawHtmls.flatMap(html => parseTypeBPage(html));

        // Deduplicate groups across multiple pages (e.g., Belt/Ring/Amulet may
        // share). iter 193 FIX (data-loss bug): the key includes group.origin —
        // see deduplicateGroups() in parse-modifiers-calc.ts.
        const uniqueGroups = deduplicateGroups(allGroups);

        normalized = uniqueGroups.flatMap(group =>
          group.tiers.flatMap(tier => normalizeTypeB(tier, group, cat.name))
        );
      } else if (cat.type === 'jewel-modcalc') {
        // iter 193: Time-Lost jewels — built from the TL ModCalc pages'
        // normal / desecrated / corrupted / corruption_upgrade / liquid pools.
        // Liquid keeps only templates that are NOT part of the TL natural
        // pool (liquid-only crafting mods) to avoid duplicating natural texts.
        const allGroups = rawHtmls.flatMap(html => parseTypeBPage(html));
        const wantedOrigins: ModOrigin[] = ['normal', 'desecrated', 'corrupted', 'corruption_upgrade', 'liquid'];
        const groups = allGroups.filter(g => wantedOrigins.includes(g.origin));

        const naturalKeys = new Set<string>();
        for (const g of groups) {
          if (g.origin !== 'normal') continue;
          for (const t of g.tiers) {
            for (const seg of extractTextAndRanges(t.descriptionHtml)) {
              naturalKeys.add(jewelMatchKey(seg.rawTextTemplate));
            }
          }
        }
        const filteredGroups = groups.map(g => {
          if (g.origin !== 'liquid') return g;
          const tiers = g.tiers.filter(t =>
            extractTextAndRanges(t.descriptionHtml).some(s => !naturalKeys.has(jewelMatchKey(s.rawTextTemplate))));
          return { ...g, tiers };
        }).filter(g => g.tiers.length > 0);

        // Content-hash ids (positional modCode stripped — unstable + collides
        // between the 4 TL pages). deduplicateMods collapses cross-page dups.
        normalized = normalizeGroupsWithHashIds(filteredGroups, cat.name);
      }

      // Filter out empty/invalid mods (no rawText, or only whitespace)
      const beforeFilter = normalized.length;
      normalized = normalized.filter(mod => {
        const text = mod.rawText.ru.trim();
        return text.length > 0;
      });
      if (beforeFilter !== normalized.length) {
        console.log(`  Filtered: ${beforeFilter} -> ${normalized.length} mods (removed ${beforeFilter - normalized.length} empty)`);
      }

      // Deduplicate by rawText+id for all categories
      // (Some poe2db.tw pages output the same mod row multiple times,
      //  e.g., waystone earth effects appear 4x per effect)
      const beforeDedup = normalized.length;
      normalized = deduplicateMods(normalized);
      if (beforeDedup !== normalized.length) {
        console.log(`  Deduplicated: ${beforeDedup} -> ${normalized.length} mods (removed ${beforeDedup - normalized.length} duplicates)`);
      }

      // iter 193: jewel-family extensions from the ModCalc pages. Runs BEFORE
      // the implicit filter / jewelType collection / regex computation so the
      // appended tokens flow through the rest of the pipeline unchanged.
      if (cat.name === 'jewel') {
        normalized = await extendJewelCategoryWithModCalc(normalized);
      } else if (cat.name === 'jewel-corrupted') {
        normalized = await extendJewelCorruptedWithModCalc(normalized);
      }

      console.log(`  Parsed ${normalized.length} valid mods`);

      if (normalized.length === 0) {
        console.warn(`  WARNING: No mods found for ${cat.name}. Skipping.`);
        continue;
      }

      // Step 2b: Filter implicit-set bonuses and add implicit tokens
      // Implicit-set bonus tokens (e.g., "На #% больше находимых в области путевых камней")
      // are NOT searchable as mod text in-game. They must be removed and replaced
      // with proper implicit tokens that use reversed regex format.
      // See WAYSTONE_IMPLICIT_SET_FAMILY_KEYS / TABLET_IMPLICIT_SET_FAMILY_KEYS in normalize.ts.
      const beforeImplicitFilter = normalized.length;
      const filteredMods = filterImplicitSetBonuses(normalized);
      const implicitTokens = getImplicitTokensForCategory(cat.name);

      if (beforeImplicitFilter !== filteredMods.length || implicitTokens.length > 0) {
        const removedCount = beforeImplicitFilter - filteredMods.length;
        if (removedCount > 0) {
          console.log(`  Filtered implicit-set bonuses: removed ${removedCount} non-searchable tokens`);
        }
        if (implicitTokens.length > 0) {
          console.log(`  Adding ${implicitTokens.length} implicit tokens (reversed regex)`);
        }
        normalized = [...filteredMods, ...implicitTokens];
        console.log(`  Tokens after implicit processing: ${normalized.length}`);
      }

      // Collect jewel mods for type mapping
      // iter 193: jewel-time-lost included — its tokens get jewelType from the
      // Time-Lost membership map (see buildJewelTypeMaps).
      if (cat.name === 'jewel' || cat.name === 'jewel-desecrated' || cat.name === 'jewel-corrupted'
          || cat.name === 'jewel-time-lost') {
        allJewelMods.push(...normalized);
      }

      // Collect jewellery mods for functional category mapping
      if (cat.name === 'amulet' || cat.name === 'ring' || cat.name === 'belt') {
        allJewelleryMods.push(...normalized);
      }

      // Step 3: Compute regex
      console.log('  Step 3: Computing regex substrings...');
      const regexResults = computeAllRegexes(normalized, 'ru');

      // Step 3a (iter 198): roll-safe repair. A ranged token whose regex was
      // taken from the poe2db "(a—b)" notation («0.3—0», «50—59») matches
      // nothing in-game (items show a single roll). Replace it with the
      // literal text before the placeholder. See repair-range-artifacts.ts.
      const rangeArtifacts = repairRangeArtifactRegexes(normalized, regexResults, 'ru', msg => console.log(msg));
      if (rangeArtifacts.length > 0) {
        console.log(`  Step 3a: repaired ${rangeArtifacts.length} range-artifact regexes`);
      }

      // Step 3b: Apply dialect optimizations to individual regexes
      // This saves 2-5 chars per regex for mods with е/ё and endings
      let dialectOptCount = 0;
      for (const [, rr] of regexResults) {
        const optimized = applyDialectOptimizations(rr.regex);
        if (optimized !== rr.regex) {
          rr.regex = optimized;
          dialectOptCount++;
        }
      }
      if (dialectOptCount > 0) {
        console.log(`  Step 3b: Dialect optimizations applied to ${dialectOptCount} regexes`);
      }

      // Step 4: Compute optimizations (includes DP factorization + dialect optimizations)
      console.log('  Step 4: Computing optimizations...');
      const optimizations = computeOptimizations(normalized, regexResults, 'ru');

      // Step 5: Generate JSON
      // iter 184: no sourceHash passed here — it is stamped in Step 11
      // after all fetching completes. (The old call also passed the hash in
      // the WRONG parameter position — 7th arg = functionalCategoryMap —
      // so it never reached the JSON at all; see brief §5.)
      console.log('  Step 5: Generating JSON...');
      const categoryData = assembleCategoryData(
        cat.name,
        normalized,
        regexResults,
        optimizations,
        'ru',
        undefined,
        undefined
      );
      writeCategoryJson(categoryData, OUTPUT_DIR);
      writtenCategoryFiles.push(`${cat.name}.json`);

      console.log(`  Done: ${categoryData.tokens.length} tokens, ${Object.keys(optimizations).length} optimizations`);
    } catch (err) {
      console.error(`  ERROR processing ${cat.name}:`, err);
    }
  }

  // Step 6: Build jewel type map and functional category map, patch JSON files
  if (allJewelMods.length > 0) {
    // iter 193: buildJewelTypeMap → buildJewelTypeMaps (text-membership;
    // jewel-time-lost.json gets its own Time-Lost membership classification)
    const { regularTypeMap, timeLostTypeMap } = await buildJewelTypeMaps(allJewelMods);
    functionalCategoryMap = await buildFunctionalCategoryMap(allJewelMods, allJewelleryMods);

    // Patch jewel JSON files with jewelType + functionalCategory
    const jewelFiles: { file: string; typeMap: Record<string, JewelType> }[] = [
      { file: 'jewel.json', typeMap: regularTypeMap },
      { file: 'jewel-desecrated.json', typeMap: regularTypeMap },
      { file: 'jewel-corrupted.json', typeMap: regularTypeMap },
      { file: 'jewel-time-lost.json', typeMap: timeLostTypeMap },
    ];
    for (const { file: jsonFile, typeMap } of jewelFiles) {
      const filePath = path.join(OUTPUT_DIR, jsonFile);
      if (!fs.existsSync(filePath)) continue;

      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      let patchedJewelType = 0;
      let patchedFuncCat = 0;
      for (const token of data.tokens) {
        const jType = typeMap[token.id];
        if (jType) {
          token.jewelType = jType;
          patchedJewelType++;
        }
        const fCat = functionalCategoryMap[token.id];
        if (fCat) {
          token.functionalCategory = fCat;
          patchedFuncCat++;
        }
      }
      if (patchedJewelType > 0 || patchedFuncCat > 0) {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
        console.log(`  Patched ${jsonFile}: ${patchedJewelType} tokens with jewelType, ${patchedFuncCat} with functionalCategory`);
      }
    }

    // Patch jewellery JSON files with functionalCategory
    const jewelleryFiles = ['amulet.json', 'ring.json', 'belt.json'];
    for (const jsonFile of jewelleryFiles) {
      const filePath = path.join(OUTPUT_DIR, jsonFile);
      if (!fs.existsSync(filePath)) continue;

      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      let patchedFuncCat = 0;
      for (const token of data.tokens) {
        const fCat = functionalCategoryMap[token.id];
        if (fCat) {
          token.functionalCategory = fCat;
          patchedFuncCat++;
        }
      }
      if (patchedFuncCat > 0) {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
        console.log(`  Patched ${jsonFile}: ${patchedFuncCat} tokens with functionalCategory`);
      }
    }
  }

  // Step 7: Apply i18n overrides for tokens without Russian text on poe2db.tw
  applyI18nOverrides();

  // Step 7b: Repair cross-family FP caused by i18n overrides changing rawText
  // After overrides, some regexes that were unique against the original rawText
  // now match overridden tokens. This step adds missing exclude patterns.
  repairCrossFamilyFP();

  // Step 7c: Patch optimization entries with regexPrefixContext and regexExclude
  // from the tokens they cover. These fields are populated by repairCrossFamilyFP()
  // AFTER the optimization table was computed, so they need to be patched in.
  patchOptimizationEntries();

  // Step 8: Validate generated regexes (if --validate flag is provided)
  if (process.argv.includes('--validate')) {
    validateGeneratedRegexes();
  }

  // Step 9: Block-based validation (if --validate-item flag is provided)
  if (process.argv.includes('--validate-item')) {
    validateGeneratedRegexesItem();
  }

  // Step 10: Iterative optimizer (integrated from Phase 5)
  // Runs the iterative optimizer on all generated JSON files to further
  // shorten regexes, fix FN/FP, and apply dialect optimizations.
  // Skipped if --no-optimize flag is provided.
  if (!process.argv.includes('--no-optimize')) {
    const { runIterativeOptimization } = await import('./etl/iterative-optimizer.js');
    console.log('\n=== Step 10: Iterative Optimization ===');
    runIterativeOptimization(OUTPUT_DIR, {
      maxIterations: 5,
      oracleValidation: true,
      budgetAware: true,
      verbose: process.argv.includes('--verbose'),
      dryRun: false,
    });
  }

  // Step 11 (iter 184, brief §5): stamp the REAL global source hash into every
  // category file written by THIS run. Computed AFTER all fetching completed —
  // the category loop (Step 1) plus the jewel ModCalc pages (Step 6) — so the
  // hash covers the exact HTML content this run parsed. Fixes the old
  // pre-fetch computation that produced 'no-cache' with --fresh / on a clean
  // CI runner. Files NOT written this run (category failed) keep their old
  // hash → checkStale reports them as [changed] instead of lying.
  if (writtenCategoryFiles.length > 0) {
    const finalSourceHash = computeSourceHashForUrls(SOURCE_URLS);
    console.log(`\n=== Step 11: Source hash stamping ===`);
    console.log(`  Global source hash: ${finalSourceHash}`);
    if (finalSourceHash === 'no-cache') {
      console.log('  WARNING: no cached source pages — sourceHash NOT stamped.');
    } else {
      for (const jsonFile of writtenCategoryFiles) {
        const filePath = path.join(OUTPUT_DIR, jsonFile);
        if (!fs.existsSync(filePath)) continue;
        const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        data.sourceHash = finalSourceHash;
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
      }
      console.log(`  Stamped sourceHash into ${writtenCategoryFiles.length} category files.`);
    }
  }

  console.log('\n=== ETL Pipeline Complete ===');
}

/**
 * Patch optimization entries with regexPrefixContext and regexExclude
 * from the tokens they cover.
 *
 * The optimization table is computed at Step 4, BEFORE i18n overrides
 * and repairCrossFamilyFP() add regexPrefixContext/regexExclude to tokens.
 * This post-processing step enriches optimization entries with these fields
 * so the runtime optimizer can produce correct AND(context, regex) nodes.
 *
 * Rules:
 * - If ALL tokens in an optimization entry share the same regexPrefixContext,
 *   it is added to the entry.
 * - If ALL tokens in an optimization entry share the same regexExclude patterns,
 *   they are added to the entry.
 * - If tokens have mixed contexts/excludes, the entry is left without them
 *   (the runtime optimizer will not optimize these groups).
 */
function patchOptimizationEntries(): void {
  console.log('\n=== Patching optimization entries with context/excludes ===');

  const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
  let totalPatched = 0;

  for (const jsonFile of jsonFiles) {
    const filePath = path.join(OUTPUT_DIR, jsonFile);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as CategoryData;
    const tokens = data.tokens;
    const optTable = data.optimizationTable;
    if (!optTable || !tokens) continue;

    // Build token lookup
    const tokenById = new Map<string, GameToken>();
    for (const token of tokens) {
      tokenById.set(token.id, token);
    }

    let filePatched = 0;

    for (const [, entry] of Object.entries(optTable) as [string, OptimizationEntry][]) {
      const entryIds: string[] = entry.ids || [];

      // Collect regexPrefixContext from all covered tokens
      const contexts = new Set<string>();
      const excludesList: string[][] = [];

      for (const id of entryIds) {
        const token = tokenById.get(id);
        if (!token) continue;

        const ctx = token.regexPrefixContext
          ? (typeof token.regexPrefixContext === 'object' ? (token.regexPrefixContext.ru || '') : '')
          : '';
        contexts.add(ctx);

        const exc: string[] = token.regexExclude
          ? (Array.isArray(token.regexExclude)
            ? token.regexExclude
            : (typeof token.regexExclude === 'object' && token.regexExclude.ru
              ? token.regexExclude.ru
              : []))
          : [];
        excludesList.push(exc);
      }

      // Remove empty context from set (tokens without context are compatible with each other)
      const nonEmptyContexts = [...contexts].filter(c => c.length > 0);

      // All tokens share the same non-empty context → add to entry
      // iter 50 FIX: require contexts.size === 1 (ALL tokens have the SAME context).
      // Previous code allowed contexts.size === 2 with one empty — this incorrectly added
      // context to entries mixing tokens with and without context. Example: 11 "увеличение"
      // tokens where only 2 have regexPrefixContext "имеют" — adding "имеют" to all 11
      // causes FN (non-minion tokens can't match because "имеют" is required but absent).
      if (nonEmptyContexts.length === 1 && contexts.size === 1) {
        if (nonEmptyContexts[0]) {
          entry.regexPrefixContext = { ru: nonEmptyContexts[0] };
          filePatched++;
        }
      }

      // All tokens share the same exclude patterns → add to entry
      if (excludesList.length > 0 && excludesList.every(e => e.length > 0)) {
        // Check if all exclude lists are identical
        const firstExc = JSON.stringify(excludesList[0]);
        const allSame = excludesList.every(e => JSON.stringify(e) === firstExc);

        if (allSame && excludesList[0].length > 0) {
          entry.regexExclude = { ru: excludesList[0] };
          filePatched++;
        }
      }
    }

    if (filePatched > 0) {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
      console.log(`  ${jsonFile}: patched ${filePatched} optimization entries`);
    }
    totalPatched += filePatched;
  }

  console.log(`  Total optimization entries patched: ${totalPatched}`);
}

/**
 * Post-i18n-override repair: detect and fix cross-family FP.
 *
 * After i18n overrides change rawText, some regexes computed against the
 * original rawText may now match other-family tokens. This step:
 * 1. Scans ALL tokens for cross-family FP (regex matches other-family rawText)
 * 2. Tries to lengthen the regex to a more specific template suffix
 * 3. Adds missing exclude patterns to prevent FP
 * 4. Iterates until no more improvements can be made
 *
 * Uses a simplified substring-match check (not full PoE2 engine) for speed,
 * since the block-based Oracle validation runs separately with --validate-item.
 */
function repairCrossFamilyFP(): void {
  console.log('\n=== Repairing cross-family FP after i18n overrides ===');

  const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
  let totalRepaired = 0;

  // Known short markers for common cross-family conflict types
  const CONFLICT_MARKERS = [
    'Приспеш',    // minion variants
    'во время',   // flask-effect variants
    'флакона',    // flask variants
    'снарядов',   // projectile gem level vs all skills
    'всем стихиям', // all-resist vs single-element
    'умений',     // gem skills (vs "умения" skill)
    'самострелами', // crossbow attack speed vs generic
    'кинжалами',  // dagger attack speed/crit vs generic
    'посохами',   // staff attack speed/crit vs generic
    'копьями',    // spear attack speed vs generic
    'мечами',     // sword attack speed/crit vs generic
    'луками',     // bow attack speed vs generic (added for completeness)
    'топорами',   // axe attack speed vs generic (added for completeness)
    'без',        // unarmed attack speed vs generic ("без оружия")
    'для',        // spell-specific variants (e.g., "для заклинаний")
    '—',          // em-dash: distinguishes "(30—40)% ..." from "% ..." (tablet h4ipty FP)
  ];

  for (const jsonFile of jsonFiles) {
    const filePath = path.join(OUTPUT_DIR, jsonFile);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const tokens = data.tokens;
    // iter 184 fix: skip non-CategoryData files (timeless-jewel.json).
    if (!Array.isArray(tokens)) continue;
    let fileRepaired = 0;

    // Build family-key map
    const tokenFamilyMap = new Map<string, string>();
    for (const token of tokens) {
      const fk = typeof token.familyKey === 'object' ? token.familyKey.ru : token.familyKey;
      tokenFamilyMap.set(token.id, fk);
    }

    // Iterate until no more changes
    let changed = true;
    while (changed) {
      changed = false;

      for (const token of tokens) {
        const regex = typeof token.regex === 'object' ? token.regex.ru : token.regex;
        if (!regex || regex.length === 0) continue;

        const tokenFamily = tokenFamilyMap.get(token.id) || '';
        const regexLower = regex.toLowerCase();

        // Find conflicting tokens (other-family, regex matches their rawText)
        const conflicts: { id: string; rawText: string }[] = [];
        for (const other of tokens) {
          if (other.id === token.id) continue;
          const otherFamily = tokenFamilyMap.get(other.id) || '';
          if (otherFamily === tokenFamily) continue;

          const otherRaw = typeof other.rawText === 'object' ? other.rawText.ru : other.rawText;
          if (otherRaw.toLowerCase().includes(regexLower)) {
            conflicts.push({ id: other.id, rawText: otherRaw });
          }
        }

        if (conflicts.length === 0) continue;

        // Step 1: Try lengthening the regex to the full template suffix
        const template = typeof token.rawTextTemplate === 'object'
          ? token.rawTextTemplate.ru : token.rawTextTemplate;
        if (template) {
          const fullSuffix = extractTemplateSuffix(template);
          if (fullSuffix && fullSuffix.length > regex.length && fullSuffix.toLowerCase() !== regexLower) {
            const longerLower = fullSuffix.toLowerCase();
            let longerConflicts = 0;
            for (const other of tokens) {
              if (other.id === token.id) continue;
              const otherFamily = tokenFamilyMap.get(other.id) || '';
              if (otherFamily === tokenFamily) continue;
              const otherRaw = (typeof other.rawText === 'object' ? other.rawText.ru : other.rawText).toLowerCase();
              if (otherRaw.includes(longerLower)) longerConflicts++;
            }
            if (longerConflicts < conflicts.length) {
              // Longer suffix has fewer conflicts — upgrade regex
              token.regex = typeof token.regex === 'object' ? { ...token.regex, ru: fullSuffix } : fullSuffix;
              // Reset excludes since the longer regex may not need them
              if (token.regexExclude) {
                if (typeof token.regexExclude === 'object' && !Array.isArray(token.regexExclude)) {
                  token.regexExclude = { ...token.regexExclude, ru: [] };
                } else {
                  token.regexExclude = { ru: [] };
                }
              }
              changed = true;
              fileRepaired++;
              totalRepaired++;
              continue; // Re-evaluate with new regex on next iteration
            }
          }
        }

        // Step 2: Add exclude patterns for remaining conflicts
        const currentExcludes: string[] = token.regexExclude
          ? (Array.isArray(token.regexExclude)
            ? [...token.regexExclude]
            : (typeof token.regexExclude === 'object' && token.regexExclude.ru
              ? [...(token.regexExclude.ru || [])]
              : []))
          : [];

        // Check if current excludes already cover all conflicts
        const coveredByCurrent = new Set<number>();
        for (let i = 0; i < conflicts.length; i++) {
          const confRaw = conflicts[i].rawText.toLowerCase();
          if (currentExcludes.some(exc => confRaw.includes(exc.toLowerCase()))) {
            coveredByCurrent.add(i);
          }
        }
        if (coveredByCurrent.size === conflicts.length) continue;

        // Try adding new excludes
        const newExcludes: string[] = [...currentExcludes];

        // Try known conflict markers
        for (const marker of CONFLICT_MARKERS) {
          if (newExcludes.length >= 10) break;
          if (newExcludes.includes(marker)) continue;

          let coversAny = false;
          for (let i = 0; i < conflicts.length; i++) {
            if (coveredByCurrent.has(i)) continue;
            if (conflicts[i].rawText.toLowerCase().includes(marker.toLowerCase())) {
              coversAny = true;
              break;
            }
          }
          if (!coversAny) continue;

          // Check: marker does NOT appear in target family's tokens
          const markerLower = marker.toLowerCase();
          let validForTarget = true;
          for (const t of tokens) {
            const tFam = tokenFamilyMap.get(t.id) || '';
            if (tFam !== tokenFamily) continue;
            const tRaw = (typeof t.rawText === 'object' ? t.rawText.ru : t.rawText).toLowerCase();
            if (tRaw.includes(markerLower)) {
              validForTarget = false;
              break;
            }
          }
          if (!validForTarget) continue;

          newExcludes.push(marker);
        }

        // Try first word after suffix in uncovered conflicts
        for (let i = 0; i < conflicts.length; i++) {
          if (newExcludes.length >= 10) break;
          if (coveredByCurrent.has(i)) continue;

          const confRaw = conflicts[i].rawText.toLowerCase();
          const suffixIdx = confRaw.indexOf(regexLower);
          if (suffixIdx === -1) continue;

          const afterSuffix = confRaw.substring(suffixIdx + regexLower.length).trim();
          if (afterSuffix.length === 0) continue;

          const firstWord = afterSuffix.split(/\s+/)[0].replace(/^[^a-zA-Zа-яА-ЯёЁ]*/, '');
          if (firstWord.length < 3) continue;

          const wordLower = firstWord.toLowerCase();
          let validForTarget = true;
          for (const t of tokens) {
            const tFam = tokenFamilyMap.get(t.id) || '';
            if (tFam !== tokenFamily) continue;
            const tRaw = (typeof t.rawText === 'object' ? t.rawText.ru : t.rawText).toLowerCase();
            if (tRaw.includes(wordLower)) {
              validForTarget = false;
              break;
            }
          }
          if (!validForTarget) continue;

          if (!newExcludes.includes(firstWord)) {
            newExcludes.push(firstWord);
          }
        }

        // Apply updated excludes if they changed
        if (newExcludes.length > currentExcludes.length) {
          const existing = token.regexExclude;
          if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
            token.regexExclude = { ...existing, ru: newExcludes };
          } else {
            token.regexExclude = { ru: newExcludes };
          }
          changed = true;
          fileRepaired++;
          totalRepaired++;
        }

        // Step 3: If excludes still can't cover all conflicts, try regexPrefixContext.
        // Find a short substring that appears in ALL target-family tokens but NOT
        // in any uncovered conflict tokens. This creates AND(LITERAL(context), LITERAL(regex))
        // which compiles to "context" "suffix" in PoE2.
        {
          const currentExcludesAfterStep2: string[] = token.regexExclude
            ? (Array.isArray(token.regexExclude)
              ? [...token.regexExclude]
              : (typeof token.regexExclude === 'object' && token.regexExclude.ru
                ? [...(token.regexExclude.ru || [])]
                : []))
            : [];

          // Find uncovered conflicts (after excludes applied)
          const uncoveredConflicts: { id: string; rawText: string }[] = [];
          for (const conf of conflicts) {
            const confRaw = conf.rawText.toLowerCase();
            if (!currentExcludesAfterStep2.some(exc => confRaw.includes(exc.toLowerCase()))) {
              uncoveredConflicts.push(conf);
            }
          }

          if (uncoveredConflicts.length === 0) continue;

          // Already has prefix context? Skip
          const existingContext = token.regexPrefixContext
            ? (typeof token.regexPrefixContext === 'object' ? token.regexPrefixContext.ru : '')
            : '';
          if (existingContext) continue;

          // Collect all same-family rawTexts to find common substrings
          const familyTexts: string[] = [];
          for (const t of tokens) {
            const tFam = tokenFamilyMap.get(t.id) || '';
            if (tFam === tokenFamily) {
              familyTexts.push((typeof t.rawText === 'object' ? t.rawText.ru : t.rawText).toLowerCase());
            }
          }

          // Find the shortest common substring that:
          // 1. Appears in ALL family texts
          // 2. Does NOT appear in any uncovered conflict text
          // Try candidate words from the template prefix (text before first #)
          const tmpl = typeof token.rawTextTemplate === 'object'
            ? token.rawTextTemplate.ru : token.rawTextTemplate;
          let bestContext = '';

          if (tmpl) {
            // Extract text before first # placeholder
            const hashIdx = tmpl.indexOf('#');
            if (hashIdx > 0) {
              const prefixText = tmpl.substring(0, hashIdx).trim();
              // Try words from the prefix (right to left, shortest first)
              const prefixWords = prefixText.split(/\s+/);
              // Try individual words from end of prefix
              for (let i = prefixWords.length - 1; i >= 0; i--) {
                const word = prefixWords[i].replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '');
                if (word.length < 3) continue;
                const wordLower = word.toLowerCase();

                // Check: word appears in ALL family texts
                const inAllFamily = familyTexts.every(t => t.includes(wordLower));
                if (!inAllFamily) continue;

                // Check: word does NOT appear in any uncovered conflict
                const inAnyConflict = uncoveredConflicts.some(c =>
                  c.rawText.toLowerCase().includes(wordLower)
                );
                if (inAnyConflict) continue;

                bestContext = word;
                break; // Found shortest valid word from the end
              }

              // If single word not found, try 2-word combinations from end
              if (!bestContext && prefixWords.length >= 2) {
                for (let i = prefixWords.length - 1; i >= 1; i--) {
                  const twoWords = prefixWords.slice(i - 1, i + 1)
                    .map((w: string) => w.replace(/[^a-zA-Zа-яА-ЯёЁ]/g, ''))
                    .filter((w: string) => w.length > 0)
                    .join(' ');
                  if (twoWords.length < 5) continue;
                  const twoLower = twoWords.toLowerCase();

                  const inAllFamily = familyTexts.every(t => t.includes(twoLower));
                  if (!inAllFamily) continue;

                  const inAnyConflict = uncoveredConflicts.some(c =>
                    c.rawText.toLowerCase().includes(twoLower)
                  );
                  if (inAnyConflict) continue;

                  bestContext = twoWords;
                  break;
                }
              }
            }
          }

          // If no prefix-based context found, try conflict markers as context
          // Markers that appear in ALL family texts but NOT in uncovered conflicts
          // make good AND-composed prefix contexts (e.g., "—" for number-range mods)
          if (!bestContext) {
            for (const marker of CONFLICT_MARKERS) {
              const markerLower = marker.toLowerCase();
              // Marker must appear in ALL family texts
              const inAllFamily = familyTexts.every(t => t.includes(markerLower));
              if (!inAllFamily) continue;
              // Marker must NOT appear in any uncovered conflict
              const inAnyConflict = uncoveredConflicts.some(c =>
                c.rawText.toLowerCase().includes(markerLower)
              );
              if (inAnyConflict) continue;
              bestContext = marker;
              break;
            }
          }

          // If still no context found, try brute-force common substring
          if (!bestContext && familyTexts.length > 0) {
            // Try all substrings of the first family text from shortest to longest
            const firstText = familyTexts[0];
            for (let len = 3; len <= Math.min(firstText.length, 20); len++) {
              let found = false;
              for (let start = 0; start <= firstText.length - len; start++) {
                const candidate = firstText.substring(start, start + len).trim();
                if (candidate.length < 3 || candidate.includes('(') || candidate.includes(')')) continue;
                // iter 193: skip mid-word garbage like «ю о» — a context must be
                // a contiguous letter run WITHOUT inner spaces/digits (checked
                // by the iter-112 letter-count guard in cross-validation tests).
                if (candidate.includes(' ') || /\d/.test(candidate)) continue;
                // Must start and end with a letter
                if (!/[a-zA-Zа-яА-ЯёЁ]/.test(candidate[0]) || !/[a-zA-Zа-яА-ЯёЁ]/.test(candidate[candidate.length - 1])) continue;

                const candLower = candidate.toLowerCase();

                const inAllFamily = familyTexts.every(t => t.includes(candLower));
                if (!inAllFamily) continue;

                const inAnyConflict = uncoveredConflicts.some(c =>
                  c.rawText.toLowerCase().includes(candLower)
                );
                if (inAnyConflict) continue;

                bestContext = candidate;
                found = true;
                break;
              }
              if (found) break;
            }
          }

          if (bestContext) {
            token.regexPrefixContext = { ru: bestContext };
            // Clear excludes since context makes them unnecessary (context + regex AND is sufficient)
            // Actually, keep excludes that are still needed for partial coverage
            // But if regexPrefixContext covers ALL conflicts, we can clear excludes
            // Check: does context appear in any conflict (including covered ones)?
            const contextLower = bestContext.toLowerCase();
            const contextCoversAll = conflicts.every(c =>
              !c.rawText.toLowerCase().includes(contextLower)
            );
            if (contextCoversAll) {
              // Context alone eliminates all FP — clear excludes
              token.regexExclude = typeof token.regexExclude === 'object' && !Array.isArray(token.regexExclude)
                ? { ...token.regexExclude, ru: [] }
                : { ru: [] };
            }

            changed = true;
            fileRepaired++;
            totalRepaired++;
            console.log(`  regexPrefixContext: ${token.id} -> "${bestContext}" (eliminates ${uncoveredConflicts.length} uncovered FP)`);
          }
        }
      }
    }

    if (fileRepaired > 0) {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
      console.log(`  ${jsonFile}: repaired ${fileRepaired} tokens`);
    }
  }

  console.log(`  Total tokens repaired: ${totalRepaired}`);
}

/**
 * Validate all generated regexes using the Regex Oracle.
 * Reads each JSON file from public/generated/, then for each token's regex
 * checks that it matches the token's own rawText and does not match any
 * OTHER token's rawText in the same category.
 *
 * Reports: false positives (FP) and false negatives (FN) per category.
 */
function validateGeneratedRegexes(): void {
  console.log('\n=== Validating regexes with Oracle ===');

  const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
  let totalFP = 0;
  let totalFN = 0;

  for (const jsonFile of jsonFiles) {
    const filePath = path.join(OUTPUT_DIR, jsonFile);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as CategoryData;
    const tokens = data.tokens;
    if (!tokens || tokens.length === 0) continue;

    const category = data.category || jsonFile.replace('.json', '');
    const allModTexts = tokens.map((t: GameToken) => t.rawText?.ru ?? '').filter((t: string) => t.length > 0);
    const allModTextsLower = allModTexts.map((t: string) => t.toLowerCase());

    let catFP = 0;
    let catFN = 0;
    const problemTokens: string[] = [];

    for (const token of tokens) {
      const regex = token.regex?.ru;
      const rawText = token.rawText?.ru;
      if (!regex || !rawText) continue;

      // Bug #13 (closed iter 80): Removed skip for .* [0-9] [1-9] patterns.
      // token.regex.ru is always a literal suffix — number patterns are runtime-only.
      // If future ETL produces regexes with number patterns, Oracle must be enhanced.

      const targetTexts = [rawText.toLowerCase()];
      const result = validateRegex(regex, targetTexts, [], allModTextsLower);

      if (result.falseNegatives.length > 0) {
        catFN++;
        problemTokens.push(`FN: ${token.id} — regex "${regex}" doesn't match "${rawText}"`);
      }
      if (result.falsePositives.length > 0) {
        catFP++;
        // Report first 3 FP for this token
        const fpSamples = result.falsePositives.slice(0, 3).map(fp => fp.substring(0, 40));
        problemTokens.push(`FP: ${token.id} — regex "${regex}" also matches: ${fpSamples.join(', ')}`);
      }
    }

    if (catFP > 0 || catFN > 0) {
      console.log(`  ${category}: ${catFP} FP, ${catFN} FN`);
      for (const msg of problemTokens.slice(0, 10)) {
        console.log(`    ${msg}`);
      }
      if (problemTokens.length > 10) {
        console.log(`    ... and ${problemTokens.length - 10} more`);
      }
    } else {
      console.log(`  ${category}: all literal regexes valid`);
    }

    totalFP += catFP;
    totalFN += catFN;
  }

  console.log(`\n  Total: ${totalFP} FP, ${totalFN} FN across ${jsonFiles.length} categories`);
  if (totalFP === 0 && totalFN === 0) {
    console.log('  All literal regexes pass Oracle validation!');
  }
}

/**
 * Validate all generated regexes using BLOCK-BASED matching (matchPoE2RegexItem).
 *
 * Unlike validateGeneratedRegexes() which uses flat-text matching where .*
 * crosses block boundaries, this method accurately simulates in-game behavior:
 * - Each token is treated as a separate block (mods: [rawText])
 * - .* does NOT cross block boundaries
 * - FP are categorized into family-tier (by design) vs cross-family (real bugs)
 *
 * Reports per category: valid, invalid, crossFamilyFP, familyTierFP.
 */
function validateGeneratedRegexesItem(): void {
  console.log('\n=== Validating regexes with Block-based Oracle ===');

  const jsonFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.json'));
  let grandTotal = 0;
  let grandValid = 0;
  let grandCrossFP = 0;
  let grandFamilyFP = 0;

  for (const jsonFile of jsonFiles) {
    const filePath = path.join(OUTPUT_DIR, jsonFile);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as CategoryData;
    const tokens = data.tokens;
    if (!tokens || tokens.length === 0) continue;

    const category = data.category || jsonFile.replace('.json', '');

    // Build GameItemText items: each token = one item with its rawText as a single mod block
    const allItems: { id: string; text: GameItemText }[] = tokens.map((t: GameToken) => ({
      id: t.id,
      text: { mods: [t.rawText?.ru ?? ''] },
    }));

    // Build familyKey map from token data
    const familyKeyById = new Map<string, string>();
    for (const token of tokens) {
      const fk = token.familyKey?.ru;
      if (fk) {
        familyKeyById.set(token.id, fk);
      }
    }

    // Build regex list for batch validation
    // Compile the regex the same way the UI would, including regexPrefixContext
    // and regexExclude, so the Oracle reports accurate FP counts.
    const regexes = tokens
      .filter((t: GameToken) => t.regex?.ru && t.rawText?.ru)
      .map((t: GameToken) => {
        let regex = t.regex.ru;
        const excludes: string[] = t.regexExclude?.ru ?? [];
        const context: string = t.regexPrefixContext?.ru ?? '';

        // Build the effective regex as the UI compiles it:
        // - With context: AND(LITERAL(context), LITERAL(regex)) → "context" "regex"
        // - With excludes: suffix !"exclude1" !"exclude2"
        // - Both: "context" "regex" !"exclude1" !"exclude2"
        if (context) {
          // regexPrefixContext mode: AND(context, regex) + optional excludes
          const excludePart = excludes.length > 0
            ? ` ${excludes.map(e => `!"${e}"`).join(' ')}`
            : '';
          regex = `"${context}" "${regex}"${excludePart}`;
        } else if (excludes.length > 0) {
          // No context, just excludes: "suffix" !"exclude1" !"exclude2"
          regex = `"${regex}" ${excludes.map(e => `!"${e}"`).join(' ')}`;
        }
        // else: raw regex (validateRegexItem wraps in quotes automatically)

        return {
          tokenId: t.id,
          regex,
        };
      });

    const report = batchValidateItem(regexes, new Map(allItems.map(i => [i.id, i])), allItems, familyKeyById);

    // Log problems
    const problems = report.entries.filter(e => !e.result.valid);
    if (problems.length > 0) {
      console.log(`  ${category}: ${report.validCount}/${report.totalChecked} valid, ${report.crossFamilyFPCount} cross-family FP, ${report.familyTierFPOnlyCount} family-tier FP`);
      for (const entry of problems.slice(0, 10)) {
        const r = entry.result;
        if (r.falseNegatives.length > 0) {
          console.log(`    FN: ${entry.tokenId} — regex "${entry.regex}" doesn't match its own text`);
        }
        if (r.crossFamilyFP.length > 0) {
          const samples = r.crossFamilyFP.slice(0, 3).map(fp => fp.substring(0, 50));
          console.log(`    Cross-FP: ${entry.tokenId} — regex "${entry.regex}" also matches: ${samples.join(', ')}`);
        }
      }
      if (problems.length > 10) {
        console.log(`    ... and ${problems.length - 10} more`);
      }
    } else {
      console.log(`  ${category}: all ${report.totalChecked} regexes valid (block-based)`);
    }

    grandTotal += report.totalChecked;
    grandValid += report.validCount;
    grandCrossFP += report.crossFamilyFPCount;
    grandFamilyFP += report.familyTierFPOnlyCount;
  }

  console.log(`\n  Total: ${grandValid}/${grandTotal} valid, ${grandCrossFP} cross-family FP, ${grandFamilyFP} family-tier FP`);
  if (grandCrossFP === 0) {
    console.log('  No cross-family FP detected — all regexes are safe for in-game use!');
  }
}

runEtl().catch(err => {
  console.error('ETL Pipeline failed:', err);
  process.exit(1);
});
