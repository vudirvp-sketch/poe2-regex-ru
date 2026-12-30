# PoE2 Regex Architect — ETL Guide

> **Version:** 21.0 | **Date:** 2026-12-30
>
> v21 — iter 200 (numeric-filter sweep, all categories clean):
> - **`extractTemplatePrefix` anchors the k-th RANGED placeholder (##)** —
>   a fixed value is a single `#` and is not a range slot. «Добавляет от # до
>   ## урона…» (ranged number second) → prefix «до», not «Добавляет от» (the
>   old prefix pointed the numeric filter at the FIXED 1 → FN). Values-only
>   templates (`#` without `##`) keep the old first-placeholder indexing
>   («От # до # урона…» → «От»). The runtime `getPrefixForSlot`/
>   `getSignPrefix` in `src/ui/hooks/category-ast-utils.ts` follow the same
>   slot alignment (and keep a trailing `:` of the pre-number text —
>   «…в радиусе также дают: ##%…»).
> - **i18n override `jewel-desecrated.mod_3yl2ru`**: dropped poe2db
>   range-notation parens from the template («(##)%…» → «##%…») — the RU
>   client renders a rolled mod as «15(10-20)%…» with the number at line
>   start; the parens broke numberAtStart detection.
>
> v20 — iter 198 (affix audit, poe2db state 2026-12-30):
> - **Tablet BTS key removed** — poe2db lists «(30—40)% увеличение
>   количества находимых на карте путевых камней» as a standalone Suffix row
>   (a real affix, user-confirmed in-game); the iter-187 key was deleting it
>   (tablet.json had 89 of 90 rows). `TABLET_IMPLICIT_SET_FAMILY_KEYS` is now
>   empty; waystone keys re-verified (all non-first `<br>` segments).
> - **Step 3a roll-safe repair** (`scripts/etl/repair-range-artifacts.ts`) — a
>   ranged token whose regex was taken from the poe2db "(a—b)" notation
>   («0.3—0», «50—59») matches nothing in-game — the RU client renders a rolled
>   mod as «value(min-max)» with a plain hyphen («39(30-40)% …», Ctrl+C,
>   user-verified 2026-12-30) — so it is replaced by the literal text before the
>   placeholder. Guard tests in `tests/etl/cross-validation.test.ts` and
>   `tests/etl/repair-range-artifacts.test.ts`.
> - `--check-stale` skips non-category files (timeless-jewel.json has its own
>   sourceHash and made the command exit 1 on every run).
>
> v19 — iter 193 (1.0 «Conquerors of Wraeclast» affix actualization):
> - **New poe2db ModView categories parsed** — `bloodmark` (Кровавые метки),
>   `breach_otherworldly` (reworked Разлом pool), `corruption_upgrade` (Сфера
>   жертвоприношения Камасы / Orb of Sacrifice, `ModGenerationTypeID=3`),
>   `liquid` (Жидкие эмоции) → new `ModOrigin` values, new UI sections.
>   Amulet/ring/belt gained +30/+42/+36 mods.
> - **Data-loss bug fixed**: the Type-B group dedup key omitted `origin`, so
>   essence «Сущность изобилия» (3+3 tiers), desecrated «+к уровню всех
>   камней умений» and breachborn «регенерация маны» (6) were silently
>   dropped — 16 mods returned. Extracted as `deduplicateGroups()`.
> - **New category `jewel-time-lost`** (199 tokens) — Time-Lost jewels
>   (Утерянные рубин/изумруд/сапфир/алмаз) built from the four TL ModCalc
>   pages (normal + desecrated + corrupted + corruption_upgrade +
>   liquid-only), `/time-lost-jewel` route.
> - **jewelType classification rewritten** (`buildJewelTypeMaps`): poe2db's
>   hover links are now encrypted, so modCode matching degraded to positional
>   garbage (193/204 tokens were 'shared'). Now classified by TEXT membership
>   in the Ruby/Emerald/Sapphire pools (regular) and TLR/TLE/TLS (TL);
>   Diamond = exact union of R+E+S (filter option 'Алмаз' shows all).
> - **jewel.json extension**: +7 Orb-of-Sacrifice tokens, 8 merged-tab tokens
>   relabeled `liquid`, 4 Time-Lost-only strays removed (covered by
>   jewel-time-lost.json); jewel-corrupted +1 («Вы не можете получить эффект
>   Скованности»).
> - **i18n-overrides.json**: 58 dead id-keys removed (breachborn/tablet/relic
>   ids that no longer exist — the sanctum relic mods vanished from poe2db);
>   stable `<category>||<template>` key form added (applyI18nOverrides
>   resolves pairs ONCE — re-resolving after text replacement never matched);
>   10 bloodmark/jewel translations added (explicit regexes, ё-safe).
>
> v18 — iter 192: `generateTabletImplicitTokens()` now emits the FULL 8-tablet
> set from poe2db's «Плитки Предмет» tab (was 4 of 8 — Breach / Expedition /
> Delirium / Overseer tablets were missing); the id `tablet.implicit.breach`,
> which wrongly named the Infected tablet, was renamed to
> `tablet.implicit.irradiated` (`breach` now names the real Breach tablet —
> «Добавляет Потусторонний Разлом на карту»); tablet.json 94 → 98 tokens.
> Full ETL re-run over the 2026-12-23 poe2db state (amulet/belt/ring essence
> internal_id churn comes from poe2db, not from this change — verified by a
> control ETL run on unmodified code).
>
> v17 — poe2db 1.0 refresh (iter 187): source pages re-fetched for patch 1.0;
> tablet BTS key fixed to `#%`-form (the pre-1.0 key never matched → the BTS
> token leaked into tablet.json); two waystone BTS wordings dropped (gone from
> the 1.0 source); 5 tablet i18n-override keys remapped to live token ids
> (includes the iter-184 «случайн» singular/plural fix); timeless-jewel parser
> adapted to the encrypted `data-hover` format (slug-based fallback + legacy
> key reuse).

---

## 1. Pipeline Overview

```
poe2db.tw/ru/*
    → Step 1: Fetch HTML (fetch-poe2db.ts + parse-tables.ts / parse-modifiers-calc.ts)
    → Step 2: Normalize (normalize.ts) — clean text, extract ranges/values, generate internal_id, gender forms, yofication
    → Step 2b: Implicit-set bonus filter (normalize.ts) — remove non-searchable implicit-set bonuses, add implicit tokens with reversed regex
    → Step 3: Compute Regex (compute-regex.ts) — minimal unique substrings per token
    → Step 3a: Roll-safe repair (repair-range-artifacts.ts) — regexes taken from the "(a—b)" range notation → literal text before the placeholder
    → Step 4: Compute Optimizations (compute-optimizations.ts) — shared regex groups for multi-token combos
        Phases: A (family grouping) → A1 (word truncation) → B (DP factorization) → C (dialect) → D (Path D transform) → D1 (char-limit diagnostic)
    → Step 5: Generate JSON (generate-dictionary.ts) — assemble CategoryData with sourceHash → public/generated/*.json
    → Step 6: i18n overrides (i18n-overrides.json, applied by run-etl.ts) — patch missing translations, recompute fields
    → Step 7: FP repair (repairCrossFamilyFP in run-etl.ts) — suffix lengthening + excludes + prefix context
    → Step 8: Patch optimization entries (patchOptimizationEntries) — copy context/excludes to optimization entries
    → Step 9: Validation (--validate / --validate-item) — flat-text and block-based Oracle
    → Step 10: Iterative Optimizer (iterative-optimizer.ts) — dialect opt, suffix shorten, FN fix, short-regex context + Oracle validation
    → Step 11: Source hash stamping (iter 184) — compute global hash AFTER all fetches, stamp into generated JSONs
    → public/generated/waystone.json, tablet.json, etc.
```

## 2. ETL Refresh & Change Detection

### CLI Flags

| Flag | Command | Description |
|------|---------|-------------|
| (default) | `pnpm etl` | Run ETL with cache (24h TTL) + optimizer (Step 10) |
| `--fresh` | `pnpm etl:fresh` | Clear all cached HTML before fetching + optimizer |
| `--check-stale` | `pnpm etl:check-stale` | Report cache staleness per URL, exit 1 if stale |
| `--no-optimize` | `pnpm etl:no-optimize` | ETL without Step 10 (skip iterative optimizer) |
| `--validate` | `pnpm etl -- --validate` | ETL + flat-text Oracle validation |
| `--validate-item` | `pnpm etl -- --validate-item` | ETL + block-based Oracle validation |
| `--verbose` | `pnpm etl -- --verbose` | ETL with verbose optimizer output |

### Standalone Optimizer

| Command | Description |
|---------|-------------|
| `pnpm optimize` | Run iterative optimizer separately |
| `pnpm optimize:dry` | Dry-run optimizer (verbose, no file changes) |
| `pnpm optimize:no-oracle` | Run without Oracle validation (faster, less safe) |

### Source Hash (Change Detection)

Each ETL run computes a **global `sourceHash`** — a SHA-256 16-char prefix over the per-URL content hashes of all **SOURCE_URLS** (category pages + jewel ModCalc pages; see `SOURCE_URLS` in `scripts/run-etl.ts`). Each contribution is `"<url>:<contentHash>"`, URLs are processed in sorted order, so the hash is order-independent and changes when a page moves, is added/removed, or its content changes.

**iter 184 note — when the hash is computed:** the hash is stamped in **Step 11, AFTER all fetching has completed** (category loop + jewel ModCalc pages), so it always reflects the exact HTML the run parsed. Before iter 184 the hash was derived from the cache state BEFORE fetching — with `--fresh` or on a clean CI runner that produced the meaningless `no-cache` sentinel (and, due to a parameter-position bug, the value never reached the JSON at all).

When `--check-stale` runs:
1. Computes the current global hash via `computeSourceHashForUrls(SOURCE_URLS)` from the cache
2. Compares it against `sourceHash` in each generated JSON via `classifySourceHash`
3. Reports per file: `[current]` (hashes match), `[changed]` (source changed since generation), `[untracked]` (legacy file without a hash, or `no-cache` — rebuild required)

When a file reports `[changed]` or `[untracked]` → re-run `pnpm etl` to regenerate. Exit code 1 signals stale/missing/changed/untracked.

Files whose category FAILED during a run keep their previous hash — `--check-stale` will report them as `[changed]`, not silently pass them off as current.

### Cache API (`scripts/etl/fetch-poe2db.ts`)

| Function | Description |
|----------|-------------|
| `fetchPage(url, useCache)` | Fetch with retry (3 attempts) + 24h cache |
| `clearCache()` | Delete all cached HTML files, returns count |
| `getCacheInfo(url)` | Returns `CacheEntryInfo` (age, size, hash, stale) |
| `hashContent(content)` | SHA-256 16-char prefix for change detection |
| `computeSourceHashForUrls(urls, cacheDir?)` | Global source hash over the cached content of the given URLs (sorted, order-independent; `'no-cache'` when nothing is cached) — iter 184 |
| `classifySourceHash(generatedHash, currentHash)` | `'current' \| 'changed' \| 'untracked'` classification used by `--check-stale` — iter 184 |

### CacheEntryInfo

```typescript
interface CacheEntryInfo {
  url: string;
  cached: boolean;
  ageMs: number | null;
  sizeBytes: number | null;
  contentHash: string | null;
  stale: boolean;  // true if age >= 24h
}
```

## 3. Source URLs

| Category | URL | Parser Type |
|----------|-----|-------------|
| Waystones (normal) | `poe2db.tw/ru/Waystones#ПутевыекамниMods` | A |
| Waystones (desecrated) | `poe2db.tw/ru/Waystones#DesecratedWaystoneMods` | A |
| Tablets | `poe2db.tw/ru/Tablet#БашниПредтечMods` | A |
| Relics (ALL 7 bases) | `poe2db.tw/ru/{Urn,Amphora,Vase,Seal,Coffer,Tapestry,Incense}_Relic#RelicMods` | B (relic) |
|     | iter 201: expanded from Urn+Seal only — the other five bases carry mods the two old sources miss entirely (SanctumBossReducedDamage, honor-resist tier group B +(15—40)%). NOTE poe2db slugs: Ларец = `Coffer_Relic`, Курительница = `Incense_Relic` (Casket/Censer are 404). | |
| Jewels (normal/desecrated/corrupt) | `poe2db.tw/ru/Jewels#JewelMods` etc. | A |
| Belts/Rings/Amulets | `poe2db.tw/ru/Belts#ModifiersCalc` etc. | B |

## 4. Type A Parser (Waystones, Tablets, Jewels)

HTML structure: `<table class="table table-hover table-striped mb-0 filters">` tables. All tab content in HTML (no lazy loading).

Column layouts vary by page:
- Waystones normal: [Level, Pre/Suf, Description] (3 cols)
- Waystones desecrated: [Name, Pre/Suf, Description] (3 cols)
- Tablets: [Level, Pre/Suf, Description] (3 cols)
- Jewels normal/desecrated: [Name, Level, Pre/Suf, Description] (4 cols)
- Jewels corrupted: [Level, Pre/Suf (Осквернено), Description] (3 cols)

Tags from `<span class="badge" data-tag="...">`. Mod codes from `<i class="fas fa-info-circle" data-hover="...">`.

*(Historical note, resolved in iter 193: the Type A parser does not extract a usable modCode for jewels — poe2db's hover links are encrypted — so `jewelType` is classified by text membership in the Ruby/Emerald/Sapphire ModCalc pools, see `buildJewelTypeMaps()` in run-etl.ts.)*

## 5. Type B Parser (Belts, Rings, Amulets, Relics)

Mod data NOT in static HTML. Extract JSON from `new ModsView({...})` in a `<script>` tag.

Category arrays: `normal[]`, `corrupted[]`, `desecrated[]`, `breach_tree[]`, `breach_minion[]`, `breach_caster[]`, `essence[]`, `perfect_essence[]`

Each mod object: `{ Name, Level, ModGenerationTypeID, ModFamilyList, DropChance, str, fossil_no, mod_no, hover, Code? }`

**JS→JSON parsing:** The ModsView data is extracted via regex and parsed with `JSON.parse()`. If strict JSON fails (unquoted keys, trailing commas), a safe `sanitizeJsObjectLiteral()` fallback converts JS object literal syntax to valid JSON before parsing. No `eval()` or `new Function()` — safe from code injection.

## 6. Normalize Step — Key Details

**Multi-line description splitting:** poe2db.tw stores multiple properties in one cell separated by `<br>`. Only the first line is the actual affix. `extractTextAndRanges()` splits by `<br>` and takes first segment only.

**Gender inflection template:** Russian mod names use UPPERCASE keys: `<if:MS>{...}<elif:FS>{...}...`. Keys: MS/FS/NS/MP/FP/NP.

**Numeric range encoding:** Parse with `/\((\d+)<span class="ndash">—<\/span>(\d+)\)/`. Fractional ranges via `parseFloat`.

## 7. Implicit-Set Bonus Filter (Step 2b)

**Problem:** poe2db.tw lists implicit-set bonuses as mod text, but these are NOT searchable in-game. Example: `"На ##% больше находимых в области путевых камней"` — the game doesn't index this text for search.

**Solution:** `normalize.ts` provides:
- `filterImplicitSetBonuses()` — removes tokens matching known implicit-set bonus familyKey patterns
- `getImplicitTokensForCategory()` — generates proper implicit tokens with `affix: 'implicit'` and reversed regex format

**FamilyKey patterns removed:**
- Waystone: `На #% больше находимых в области путевых камней`, `На #% больше редкости находимых в этой области предметов`, `На #% больше размера групп монстров`
- Tablet: **none** (iter 198). The iter-187 key `#% увеличение количества находимых на карте путевых камней` was removed — poe2db lists that text as a standalone Suffix row (a real affix), and the key was deleting it. Do not re-add a tablet key unless poe2db shows the wording as a non-first `<br>` segment of another row.

**Implicit tokens added (reversed regex format):**
- Waystone: Шанс выпадения путевого камня, Редкость предметов, Размер групп монстров, Эффективность монстров, Доступно возрождений
- Waystone-desecrated: Same 5 tokens with origin='desecrated'
- Tablet: Осталось зарядов, алтари Ритуала, Заражение, Бездны, маяки ваал

**Range config:** Waystone implicit ranges use [0, 350] (unrestricted, with margin for high-tier waystones). Reversed regex for implicits verified in-game (`"Шанс выпадения путевого камня.*85%"` works). Tablet implicit tokens use fixed values where applicable.

**`run-etl.ts` integration:** After Step 2 (normalize), `runEtl()` calls `filterImplicitSetBonuses()` and `getImplicitTokensForCategory()`, appending implicit tokens to the normalized mod list before regex computation.

## 8. Compute Regex Algorithm

**Module structure:**
- `compute-regex.ts` — Entry point: types + `computeMinimalUniqueSubstring` + `computeAllRegexes` + re-exports
- `compute-regex-core.ts` — Template extraction (`normalizeTemplate`, `extractTemplateSuffix/Extended/Prefix`), uniqueness (`isSuffixUniqueInCategory`, `findShortestUniqueSuffix`), PoE2 validation (`containsPoE2Grouping`, `regexMatchesRawText`), text utilities
- `compute-regex-strategies.ts` — Strategy implementations: `substringSearchFallback`, `tryWordTruncation`, `computeExcludePatterns`, `generateTruncatedSuffixes`, `checkYofication`, `isExcludeValid`

**Dependency flow:** `compute-regex → strategies → core` (no circular deps)

**Algorithm overview:**

1. Get candidate texts: target rawText + genderForms, all other tokens' rawText + genderForms
2. Build set of ALL substrings of exclusion texts (up to length 20) for O(1) lookup
3. Try all substrings shortest → longest for target
4. Among unique substrings of minimum length, prefer: end-of-word, no spaces, no common words
5. Check [её] variant at yoficationPositions
6. Fallback: full text

**Prefix extraction** (`extractTemplatePrefix`, iter 200): Text between the PREVIOUS placeholder and the FIRST RANGED placeholder (`##` — ranges align with `##`, fixed values are single `#`), trimmed to last 2-3 words (min 5 chars). Empty if the ranged number is at the start. Values-only templates (`#` without `##`) keep the old first-placeholder indexing. For dual-number: min prefix = 2 chars ("до" pattern).

**Suffix lengthening:** When suffix not unique within category, `extractExtendedSuffix()` adds inter-placeholder text.

### iter 201 — values-only members of mixed families (KI#12)

A values-only token (ranges=[], values≠[]) whose family also has ranged members
(e.g. relic «Боссы наносят уменьшенный на 5% урон» inside (7—6)/(10—8) tiers)
is hardened in three layers:

1. **Masked substring retry** (`computeMinimalUniqueSubstring`): when the
   fallback result embeds a value digit, the search re-runs on the raw text
   with the value masked out (length-preserving spaces; candidates overlapping
   the masked positions are skipped — a candidate spanning the gap can never
   match the real rawText), and same-family texts are removed from the
   exclusion set (family members legitimately share the digit-free text).
2. **Sibling reuse** (`computeAllRegexes` post-pass): if the result still
   embeds a digit, the token inherits a ranged sibling's digit-free regex
   (validated against its own rawText).
3. **Optimizer digit guard**: `tryReduceFP`/`tryFixFN` never introduce or
   extend with digit-containing candidates — this was the path that
   re-hardcoded «уменьшенный на 6» AFTER step 1 had already fixed it.

Runtime side (category-ast-utils): a values-only member of a family whose
ranged members carry an active numeric filter is DROPPED instead of
literalized — its value-pinned literal is AND-ed as a MUST and can never
match another tier's roll (hard FN on the whole family; F-25).

## 9. i18n Override System

Some tokens have English-only rawText on poe2db.tw. Override system patches with manually verified Russian translations.

**File:** `scripts/etl/i18n-overrides.json` — 28 overrides (2026-12-30) covering:
- 17 amulet breachborn, 23 belt breachborn, 1 ring breachborn
- 8 tablet tokens (typo fixes + content corrections + 2 explicit regex overrides)
- 7 original overrides (typo fixes, missing translations)

Override format:
```json
{
  "overrides": {
    "token.internal_id": {
      "rawText": "Russian translation",
      "rawTextTemplate": "Template with # (optional)",
      "regex": "explicit regex (optional — skip recomputation)",
      "source": "where this came from"
    }
  }
}
```

If `regex` is specified, applied directly without recomputation. After overrides, `run-etl.ts` recomputes: `regex.ru`, `familyKey.ru`, `hasMultiPlaceholder`, `regexPrefix.ru` (unless `regex` explicitly provided).

## 10. Cross-Family FP Repair (Post-Override)

`repairCrossFamilyFP()` in `run-etl.ts` — 3 steps per token, iterating until convergence:

1. **Suffix lengthening** — upgrade to full template suffix (fewer conflicts)
2. **Exclude patterns** — add short negation markers from CONFLICT_MARKERS + first-word-after-suffix heuristic
3. **regexPrefixContext** — find short substring from template prefix appearing in ALL target tokens but NOT in conflicts → stored as `regexPrefixContext` → compiled as AND(context, regex)

**CONFLICT_MARKERS:** Приспеш, во время, флакона, снарядов, всем стихиям, умений, самострелами, кинжалами, посохами, копьями, мечами, луками, топорами, без, для.

**Exclude limit:** 8 patterns per token.

## 11. Optimization Entry Patching (Post-Repair)

After FP repair, `patchOptimizationEntries()` enriches optimization entries with `regexPrefixContext` and `regexExclude` from their covered tokens.

**Rules:**
- ALL tokens share same `regexPrefixContext` → added to entry
- ALL tokens share same `regexExclude` → added to entry
- Mixed → entry left without them

**Runtime consumption:** When `applyOptimizationTable()` replaces a group with shared regex:
- With `regexPrefixContext`: `AND(LITERAL(context), LITERAL(regex))`
- With `regexExclude`: `AND(LITERAL(regex), EXCLUDE(OR(...excludes)))`
- With both: combined
- Without either: plain `LITERAL(regex)`

## 12. Path D + Char-Limit Diagnostic (Step 4, Phase D + D1)

### Path D transformation (PRODUCTION-VERIFIED)

PoE2 cannot parse `()` with multi-word `|` inside a quoted group `"..."` (Tests 15-17). Path D replaces `"prefix(A|B|C)"` with `"prefix.*A|prefix.*B|prefix.*C"` — single quoted group, top-level `|`, `.*` bridges.

**Implementation:**
- `scripts/etl/path-d-transform.ts` — `pathDTransform()` recursively flattens `(...)` alternation groups
- Phase D in `compute-optimizations.ts` (after Phase C dialect opt) — applies `pathDTransform()` to entries containing alternation groups
- `reoptimizeTable()` in `iterative-optimizer.ts` — applies Path D to new/updated entries

**Status:** 327/529 opt-table entries in Path D format, 0 broken `()`-with-`|` remain. Production-verified on 5 categories (jewel, amulet, ring, waystone, tablet), 5/5 in-game tests PASS, 6-9 alts verified.

### Char-limit diagnostic

PoE2 silently rejects single regex strings >~250 chars (in-game confirmed: 262-char and 327-char regexes both failed). Path D entries with many alternatives (10+) can exceed this limit.

**Implementation:**
- `POE2_REGEX_CHAR_LIMIT = 250` constant in `scripts/etl/path-d-transform.ts` (canonical source of truth)
- `findOverLimitEntries(table, locale?, limit?)` — diagnostic helper, returns entries > limit sorted by length desc; does NOT modify the table
- Phase D1 in `compute-optimizations.ts` (after Phase D) — logs WARNING per category with length, key preview, regex preview
- Final summary in `iterative-optimizer.ts` — after all iterations + reoptimizeTable, scans final tables and logs per-category over-limit entries + global warning

**Policy: diagnostic-only.** Entries are kept in the table (useful for subset selection — compiler picks the matching subset when fewer ids are selected), but the full entry cannot be used as a single in-game regex when ALL its ids are selected. Currently 2 entries >250 chars in jewel (317, 260 chars).

## 13. Iterative Optimizer (Step 10)

`runIterativeOptimization()` in `iterative-optimizer.ts` — integrated into ETL pipeline as Step 10.

**Strategies (in priority order):**

| # | Strategy | Description |
|---|----------|-------------|
| 1 | fn-repair | Fix false negatives by finding alternative unique substrings |
| 2 | dialect | Apply `[её]`, `[юя]`, `ь?` dialect optimizations |
| 3 | fp-reduce | Reduce FP >2 by extending regex with adjacent words from rawText. **iter 201: candidates containing DIGITS are always skipped** — rawText digits are placeholder tier values, so extending over one («уменьшенный на» + «6») tier-hardcodes the regex (KI#12). Same guard in fn-repair (Strategy 2). |
| 4 | suffix-shorten | Trim words from left while keeping regex unique (min 5/7/10 chars by category) |
| 5 | short-regex-context | Add `regexPrefixContext` for regexes < MIN_REGEX_LEN (e.g., "огня" = 4 chars) |

**Oracle validation (enabled by default):**
- After each iteration, ALL changed regexes are validated using block-based Oracle
- Changes introducing cross-family FP or FN are automatically reverted
- Prevents iterative improvements from degrading regex quality

**Short-regex context mechanism:**
- For tokens with regex < MIN_REGEX_LEN (e.g., "огня" = 4 chars below min 5)
- Finds a distinctive word from the rawText prefix unique to the target family
- Adds as `regexPrefixContext` → compiled regex: `"distinctive_word" "огня"`
- AND across blocks eliminates cross-family FP

**Configuration:**
```typescript
interface OptimizerConfig {
  maxIterations: number;     // default: 10 (ETL uses 5)
  dryRun: boolean;           // default: false
  verbose: boolean;          // default: false
  oracleValidation: boolean; // default: true (revert invalid changes)
  budgetAware: boolean;      // default: true (prefer shorter near 250 limit)
}
```

**Standalone usage:** `pnpm optimize` — runs optimizer on existing generated JSON files.
**Skip in ETL:** `pnpm etl:no-optimize` — runs ETL without Step 10.

## 14. Fallback Procedures

If poe2db.tw adds anti-bot: manual HTML save → local file → parse from file.
If some mods not translated: add manual translations to `i18n-overrides.json`.
If optimizer introduces regression: run `pnpm optimize:no-oracle` to skip Oracle validation for faster iteration, then validate with `pnpm etl -- --validate-item`.
