/**
 * Roll-safe regex repair (iter 198).
 *
 * Problem: poe2db lists ranged mods with their RANGE, e.g.
 *   «Флаконы получают зарядов в секунду: (0.3—0.35)», «Дарует святой воды в начале испытания: (50—59)».
 * The RU client (Ctrl+C, user-verified 2026-12-30) renders a rolled mod as
 * «value(min-max)» with a plain HYPHEN and the rolled value first —
 *   «39(30-40)% увеличение количества находимых на карте путевых камней»,
 *   «Флаконы получают зарядов в секунду: 0.52(0.5-0.55)», «… испытания: 55(50-59)».
 * For templates whose placeholder is the LAST token (empty template suffix) the
 * minimal-unique-substring search (compute-regex.ts Strategy 2) may pick the
 * poe2db range digits themselves as the "shortest unique substring" (e.g. `0.3—0`, `50—59`).
 * Such a regex matches the poe2db text (so the Oracle is happy) but NOTHING in-game:
 * the client text has the rolled value in front and a hyphen instead of poe2db's em dash.
 *
 * Fix: after Step 3, for every RANGE token whose regex is not contained in the
 * rawText with the range spans removed, replace the regex with the literal text
 * that precedes the placeholder (tier-agnostic family suffix/prefix).
 *
 * Only tokens with `ranges.length > 0` are touched — fixed-value tokens
 * («снарядов: 2») legitimately include their value, which the game does display.
 */
import type { Locale } from '../../src/shared/types.js';
import type { NormalizedMod } from './normalize.js';
import { MIN_REGEX_LEN_DEFAULT } from './compute-regex-core.js';
import type { RegexResult } from './compute-regex.js';

/** Matches a poe2db range span inside rawText: "(18—30)", "+(11—15)", "(-10—-8)", "(0.3—0.35)", "3—5". */
const RANGE_SPAN_RE = /\(?\s*[+-]?\d+(?:\.\d+)?\s*[—–-]\s*[+-]?\d+(?:\.\d+)?\s*\)?/g;

/** rawText with every range span removed (what the in-game line looks like, modulo the roll). */
export function stripRangeSpans(rawText: string): string {
  return rawText.replace(RANGE_SPAN_RE, ' ');
}

/**
 * True when a RANGE token's regex depends on the roll digits:
 * it is found in rawText but NOT in rawText with the range spans removed.
 */
export function isRangeArtifactRegex(token: NormalizedMod, regex: string, locale: Locale = 'ru'): boolean {
  if (token.ranges.length === 0) return false;
  const rx = regex.trim().toLowerCase();
  if (!rx) return false;
  const raw = token.rawText[locale];
  if (!raw.toLowerCase().includes(rx)) return false; // unrelated problem — not ours
  return !stripRangeSpans(raw).toLowerCase().includes(rx);
}

/**
 * Build a tier-agnostic replacement regex from the template's literal text.
 * Preference: text BEFORE the first placeholder (the in-game line keeps it verbatim);
 * otherwise the longest literal segment of the template.
 * Returns '' when nothing usable exists.
 */
export function buildRollSafeRegex(token: NormalizedMod, locale: Locale = 'ru'): string {
  const template = token.rawTextTemplate[locale];
  if (!template) return '';
  const rollless = stripRangeSpans(token.rawText[locale]).toLowerCase();
  const clean = (s: string) => s.replace(/^[^a-zA-Zа-яА-ЯёЁ]+/, '').replace(/[^a-zA-Zа-яА-ЯёЁ]+$/, '').trim();
  const usable = (s: string) => s.length >= MIN_REGEX_LEN_DEFAULT && rollless.includes(s.toLowerCase());

  // 1. Literal text before the first placeholder (kept verbatim on the in-game line).
  const firstHash = template.indexOf('#');
  if (firstHash > 0) {
    const prefix = clean(template.substring(0, firstHash));
    if (usable(prefix)) return prefix.toLowerCase();
  }
  // 2. Otherwise the longest literal segment of the template.
  let best = '';
  for (const seg of template.split(/#+/)) {
    const cand = clean(seg);
    if (usable(cand) && cand.length > best.length) best = cand;
  }
  return best.toLowerCase();
}

/**
 * Repair all range-artifact regexes in a category. Mutates `regexResults`
 * (same Map Step 3 produced) and returns the list of repaired ids.
 */
export function repairRangeArtifactRegexes(
  tokens: NormalizedMod[],
  regexResults: Map<string, RegexResult>,
  locale: Locale = 'ru',
  log: (msg: string) => void = () => {}
): string[] {
  const repaired: string[] = [];
  for (const token of tokens) {
    const rr = regexResults.get(token.id);
    if (!rr) continue;
    if (!isRangeArtifactRegex(token, rr.regex, locale)) continue;
    const replacement = buildRollSafeRegex(token, locale);
    if (!replacement) {
      log(`    range-artifact: ${token.id} — no roll-safe replacement found, left as "${rr.regex}"`);
      continue;
    }
    log(`    range-artifact: ${token.id} "${rr.regex}" → "${replacement}"`);
    rr.regex = replacement;
    repaired.push(token.id);
  }
  return repaired;
}
