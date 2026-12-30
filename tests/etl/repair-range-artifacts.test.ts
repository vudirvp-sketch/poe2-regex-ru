import { describe, it, expect } from 'vitest';
import {
  stripRangeSpans,
  isRangeArtifactRegex,
  buildRollSafeRegex,
  repairRangeArtifactRegexes,
} from '@etl/repair-range-artifacts';
import type { NormalizedMod } from '@etl/normalize';
import type { RegexResult } from '@etl/compute-regex';
import { matchPoE2RegexItem } from '@core/poe2-regex-matcher';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * iter 198 — roll-safe regex repair.
 *
 * poe2db shows ranged mods as "(a—b)"; in-game an item shows ONE rolled value.
 * A regex taken from the range notation («0.3—0», «50—59») matches nothing in-game.
 */
function mod(rawText: string, template: string, ranges: number[][], values: number[] = []): NormalizedMod {
  return {
    id: `test.${rawText}`,
    category: 'test',
    origin: 'normal',
    rawText: { ru: rawText },
    rawTextTemplate: { ru: template },
    genderForms: { ru: {} },
    affix: 'prefix',
    tags: [],
    ranges,
    values,
    hasYofication: false,
    yoficationPositions: [],
    level: 1,
  };
}

function result(regex: string): RegexResult {
  return {
    regex,
    hasYofication: false,
    yoficationPositions: [],
    familyKey: '',
    regexPrefix: '',
    hasMultiPlaceholder: false,
    regexExclude: [],
    regexPrefixContext: '',
  };
}

describe('stripRangeSpans', () => {
  it('removes parenthesised, signed, negative and fractional ranges', () => {
    expect(stripRangeSpans('(18—30)% увеличение редкости')).toBe(' % увеличение редкости');
    // The leading «+» sign stays — the in-game line keeps it («+13% к сопротивлению огня»).
    expect(stripRangeSpans('+(11—15)% к сопротивлению огня')).toBe('+ % к сопротивлению огня');
    expect(stripRangeSpans('(-10—-8)% максимум сопротивлений')).toBe(' % максимум сопротивлений');
    expect(stripRangeSpans('Флаконы получают зарядов в секунду: (0.3—0.35)')).toBe('Флаконы получают зарядов в секунду:  ');
    expect(stripRangeSpans('Регенерация (2.1—3) здоровья в секунду')).toBe('Регенерация   здоровья в секунду');
  });

  it('leaves fixed single values and literal digits untouched', () => {
    expect(stripRangeSpans('Монстры выпускают дополнительных снарядов: 2')).toBe('Монстры выпускают дополнительных снарядов: 2');
    expect(stripRangeSpans('… вплоть до 100%')).toBe('… вплоть до 100%');
  });
});

describe('isRangeArtifactRegex', () => {
  it('flags a regex that only matches through the range notation', () => {
    const t = mod('Флаконы получают зарядов в секунду: (0.3—0.35)', 'Флаконы получают зарядов в секунду: ##', [[0.3, 0.35]]);
    expect(isRangeArtifactRegex(t, '0.3—0')).toBe(true);
    expect(isRangeArtifactRegex(t, '0.5—0')).toBe(false); // not even in rawText — not our concern
  });

  it('accepts a regex that survives without the roll', () => {
    const t = mod('Дарует святой воды в начале испытания: (50—59)', 'Дарует святой воды в начале испытания: ##', [[50, 59]]);
    expect(isRangeArtifactRegex(t, 'святой воды в начале испытания')).toBe(false);
    expect(isRangeArtifactRegex(t, '50—59')).toBe(true);
  });

  it('never flags fixed-value tokens (the game displays the fixed value)', () => {
    const t = mod('Монстры выпускают дополнительных снарядов: 2', 'Монстры выпускают дополнительных снарядов: #', [], [2]);
    expect(isRangeArtifactRegex(t, 'ядов: 2')).toBe(false);
  });
});

describe('buildRollSafeRegex', () => {
  it('uses the literal text before the placeholder, lowercased, without trailing punctuation', () => {
    const t = mod('Флаконы получают зарядов в секунду: (0.57—0.62)', 'Флаконы получают зарядов в секунду: ##', [[0.57, 0.62]]);
    expect(buildRollSafeRegex(t)).toBe('флаконы получают зарядов в секунду');
  });

  it('falls back to the longest literal segment when there is no prefix', () => {
    const t = mod('+(0.3—0.4) м к дальности кувырка', '+## м к дальности кувырка', [[0.3, 0.4]]);
    expect(buildRollSafeRegex(t)).toBe('м к дальности кувырка');
  });
});

describe('repairRangeArtifactRegexes', () => {
  it('replaces only the artifact regexes and reports their ids', () => {
    const belt = mod('Флаконы получают зарядов в секунду: (0.3—0.35)', 'Флаконы получают зарядов в секунду: ##', [[0.3, 0.35]]);
    const beltOk = mod('Флаконы получают зарядов в секунду: (0.5—0.55)', 'Флаконы получают зарядов в секунду: ##', [[0.5, 0.55]]);
    const relic = mod('Дарует святой воды в начале испытания: (50—59)', 'Дарует святой воды в начале испытания: ##', [[50, 59]]);
    const fixed = mod('Монстры выпускают дополнительных снарядов: 2', 'Монстры выпускают дополнительных снарядов: #', [], [2]);
    const results = new Map<string, RegexResult>([
      [belt.id, result('0.3—0')],
      [beltOk.id, result('флаконы получают зарядов в секунду')],
      [relic.id, result('50—59')],
      [fixed.id, result('ядов: 2')],
    ]);
    const logs: string[] = [];
    const repaired = repairRangeArtifactRegexes([belt, beltOk, relic, fixed], results, 'ru', m => logs.push(m));
    expect(repaired).toEqual([belt.id, relic.id]);
    expect(results.get(belt.id)!.regex).toBe('флаконы получают зарядов в секунду');
    expect(results.get(relic.id)!.regex).toBe('дарует святой воды в начале испытания');
    expect(results.get(beltOk.id)!.regex).toBe('флаконы получают зарядов в секунду');
    expect(results.get(fixed.id)!.regex).toBe('ядов: 2');
    expect(logs).toHaveLength(2);
  });

  it('leaves a regex untouched (and warns) when no roll-safe replacement exists', () => {
    const t = mod('(1—2)%', '##%', [[1, 2]]);
    const results = new Map<string, RegexResult>([[t.id, result('1—2')]]);
    const logs: string[] = [];
    const repaired = repairRangeArtifactRegexes([t], results, 'ru', m => logs.push(m));
    expect(repaired).toEqual([]);
    expect(results.get(t.id)!.regex).toBe('1—2');
    expect(logs[0]).toContain('no roll-safe replacement');
  });
});

/**
 * In-game rendering (RU client, Ctrl+C — user-provided 2026-12-30): a rolled ranged mod
 * reads «value(min-max)» with a plain hyphen, e.g. «39(30-40)% увеличение количества
 * находимых на карте путевых камней». The generated regexes must work on THAT text.
 */
describe('generated regexes vs in-game «value(min-max)» rendering', () => {
  const generatedDir = join(__dirname, '..', '..', 'public', 'generated');
  const tokens = (file: string) => JSON.parse(readFileSync(join(generatedDir, file), 'utf-8')).tokens as Array<{
    id: string; regex: { ru: string }; rawText: { ru: string }; regexExclude?: { ru: string[] };
  }>;
  const matches = (regex: string, line: string) => matchPoE2RegexItem(`"${regex}"`, { mods: [line] });

  it('repaired belt regexes match «Флаконы получают зарядов в секунду: 0.52(0.5-0.55)»', () => {
    const belt = tokens('belt.json').filter(t => /Флаконы получают зарядов в секунду: \(0\./.test(t.rawText.ru));
    expect(belt).toHaveLength(5);
    for (const t of belt) {
      expect(t.regex.ru, t.id).toBe('флаконы получают зарядов в секунду');
      expect(matches(t.regex.ru, 'Флаконы получают зарядов в секунду: 0.52(0.5-0.55)'), t.id).toBe(true);
      expect(matches(t.regex.ru, 'Флаконы получают зарядов в секунду: 0.33(0.3-0.35)'), t.id).toBe(true);
    }
  });

  it('repaired relic regex matches «Дарует святой воды в начале испытания: 55(50-59)»', () => {
    const relic = tokens('relic.json').filter(t => /Дарует святой воды в начале испытания/.test(t.rawText.ru));
    expect(relic).toHaveLength(3);
    for (const t of relic) {
      expect(matches(t.regex.ru, 'Дарует святой воды в начале испытания: 55(50-59)'), t.id).toBe(true);
    }
  });

  it('the two tablet Waystone-quantity suffixes do not cross-match on in-game lines', () => {
    const tablet = tokens('tablet.json');
    const found = tablet.find(t => t.rawText.ru === '(30—40)% увеличение количества находимых на карте путевых камней');
    const bosses = tablet.find(t => t.rawText.ru === '(18—30)% увеличение количества выпадающих из боссов карты путевых камней');
    expect(found, '(30—40)% tablet suffix missing').toBeDefined();
    expect(bosses).toBeDefined();
    const lineFound = '39(30-40)% увеличение количества находимых на карте путевых камней';
    const lineBosses = '25(18-30)% увеличение количества выпадающих из боссов карты путевых камней';
    expect(matches(found!.regex.ru, lineFound)).toBe(true);
    expect(matches(found!.regex.ru, lineBosses)).toBe(false);
    expect(matches(bosses!.regex.ru, lineBosses)).toBe(true);
    expect(matches(bosses!.regex.ru, lineFound)).toBe(false);
  });
});
