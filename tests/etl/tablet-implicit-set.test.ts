/**
 * iter 192: full tablet implicit set — data contract test.
 *
 * The user reported missing Breach/Expedition tablet tiles in the tablet
 * category (RU client capture, 2026-12-23). Root cause: ETL's
 * generateTabletImplicitTokens() only listed 4 of 8 tablet kinds from
 * poe2db's «Плитки Предмет» tab, and the id `tablet.implicit.breach` was
 * misused for the Infected tablet («Добавляет Заражение на карту»).
 *
 * These tests pin the FULL 8-kind contract (poe2db.tw/ru/Tablet#
 * ПлиткиПредмет, RU client wording):
 *   Breach_Tablet       «Плитка Разлома»      → tablet.implicit.breach
 *   Expedition_Tablet   «Плитка Экспедиции»   → tablet.implicit.expedition
 *   Delirium_Tablet     «Плитка Делириума»    → tablet.implicit.delirium
 *   Ritual_Tablet       «Плитка Ритуала»      → tablet.implicit.ritual_altars
 *   Irradiated_Tablet   «Заражённая плитка»   → tablet.implicit.irradiated
 *   Overseer_Tablet     «Плитка Смотрителя»   → tablet.implicit.overseer
 *   Abyss_Tablet        «Плитка Бездны»       → tablet.implicit.abyss
 *   Temple_Tablet       «Плитка Храма»        → tablet.implicit.vaal
 * plus the shared «Осталось зарядов - #» line → tablet.implicit.charges.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const tabletJsonPath = resolve(__dirname, '../../public/generated/tablet.json');

interface GameToken {
  id: string;
  rawText: { ru: string };
  regex: { ru: string };
  affix: string;
}

interface TabletData {
  tokens: GameToken[];
}

/** The 8 tablet kinds + charges line, keyed by expected implicit id. */
const EXPECTED_TABLET_IMPLICITS: Record<string, string> = {
  'tablet.implicit.breach': 'Добавляет Потусторонний Разлом на карту',
  'tablet.implicit.expedition': 'Добавляет калгууранскую экспедицию на карту',
  'tablet.implicit.delirium': 'Добавляет Зеркало Делириума на карту',
  'tablet.implicit.ritual_altars': 'Добавляет алтари Ритуала на карту',
  'tablet.implicit.irradiated': 'Добавляет Заражение на карту',
  'tablet.implicit.overseer': 'Усиливает босса карты на карте',
  'tablet.implicit.abyss': 'Добавляет Бездны на карту',
  'tablet.implicit.vaal': 'Добавляет маяки ваал на карту',
  'tablet.implicit.charges': 'Осталось зарядов - #',
};

function loadTabletTokens(): GameToken[] {
  const raw = readFileSync(tabletJsonPath, 'utf-8');
  return (JSON.parse(raw) as TabletData).tokens;
}

describe('tablet.json implicit set — full 8 tablet kinds (iter 192)', () => {
  const tokens = loadTabletTokens();
  const implicits = tokens.filter((t) => t.affix === 'implicit');
  const byId = new Map(implicits.map((t) => [t.id, t]));

  it('contains all 9 implicit tokens (8 tablet kinds + charges)', () => {
    expect(implicits.length).toBe(9);
  });

  it('every expected implicit id exists with the exact RU client wording', () => {
    for (const [id, text] of Object.entries(EXPECTED_TABLET_IMPLICITS)) {
      const token = byId.get(id);
      expect(token, `missing implicit token ${id}`).toBeDefined();
      expect(token!.rawText.ru).toBe(text);
    }
  });

  it('breach id names the Breach tablet, NOT the Infected tablet (iter 192 rename)', () => {
    // Regression: before iter 192 the id `tablet.implicit.breach` held
    // «Добавляет Заражение на карту» (Infected tablet) — wrong on both
    // counts: no real Breach tablet existed and breach≠irradiated.
    const breach = byId.get('tablet.implicit.breach');
    expect(breach).toBeDefined();
    expect(breach!.rawText.ru).toBe('Добавляет Потусторонний Разлом на карту');
    expect(breach!.rawText.ru).not.toContain('Заражение');

    const irradiated = byId.get('tablet.implicit.irradiated');
    expect(irradiated).toBeDefined();
    expect(irradiated!.rawText.ru).toBe('Добавляет Заражение на карту');
  });

  it('every implicit token has a non-empty regex fragment', () => {
    for (const t of implicits) {
      expect(t.regex.ru.length, `${t.id} regex must be non-empty`).toBeGreaterThan(0);
    }
  });

  it('regex fragments do not cross-match other tablet kinds (FP check)', () => {
    // Each implicit's regex must match ONLY its own rawText among the
    // implicit set — a regex leaking onto another tablet kind would break
    // the type filter chips (iter 192).
    // NOTE: `i` flag — the PoE2 search engine is case-insensitive (verified
    // in-game, iter 184), and the project matcher lowercases both sides;
    // ETL regexes may use any case («ет зеркало» matches «Зеркало»).
    const texts = Object.values(EXPECTED_TABLET_IMPLICITS);
    for (const t of implicits) {
      const pattern = new RegExp(t.regex.ru, 'i');
      const matches = texts.filter((text) => pattern.test(text));
      expect(
        matches,
        `${t.id} regex "${t.regex.ru}" must match exactly its own line, matched: ${JSON.stringify(matches)}`
      ).toEqual([t.rawText.ru]);
    }
  });
});

describe('tablet.json implicit regexes — in-game matcher check (iter 192)', () => {
  // The user's RU client capture (2026-12-23): a Breach tablet item copies as
  //   «Класс предмета: Плитки / Редкость: Обычный / Плитка Разлома /
  //     Уровень предмета: 79 / Добавляет Потусторонний Разлом на карту /
  //     Осталось зарядов - 10 / Можно использовать в личной Машине картоходца…»
  // The implicit line block is what the regex must match.
  // Case-insensitive (`i`) — the in-game engine lowercases both sides.
  const CLIENT_CAPTURED_BLOCKS: Array<{ kind: string; lines: string[] }> = [
    { kind: 'Плитка Разлома', lines: ['Добавляет Потусторонний Разлом на карту', 'Осталось зарядов - 10'] },
    { kind: 'Плитка Экспедиции', lines: ['Добавляет калгууранскую экспедицию на карту', 'Осталось зарядов - 10'] },
    { kind: 'Заражённая плитка', lines: ['Добавляет Заражение на карту', 'Осталось зарядов - 10'] },
  ];

  it('each new tablet kind regex matches its client-captured implicit line', () => {
    const tokens = loadTabletTokens();
    const byText = new Map(tokens.map((t) => [t.rawText.ru, t]));
    for (const capture of CLIENT_CAPTURED_BLOCKS) {
      const token = byText.get(capture.lines[0]);
      expect(token, `no token for captured line "${capture.lines[0]}"`).toBeDefined();
      const pattern = new RegExp(token!.regex.ru, 'i');
      expect(
        pattern.test(capture.lines[0]),
        `regex "${token!.regex.ru}" must match the client-captured ${capture.kind} line`
      ).toBe(true);
    }
  });
});
