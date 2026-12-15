# In-Game Regex Verification Results

> Результаты проверки поведения PoE2 regex в игре (RU клиент).
> **Текущее состояние:** iter 125 — `(A|B|C) after .* bridge` FIX (distributeAlternation Path D). `^(?!…).*Z` bidirectional exclude — IMPLEMENTED + IN-GAME VERIFIED (iter 46).

---

## iter 125 — `(A|B|C) after .* bridge` fix (distributeAlternation Path D)

**User-reported FP:** при выборе «И» имплисетов путеводных камней `Редкость предметов: +(0—999)%` и `Эффективность монстров: +(0—999)% ×2` с min=25, генератор выдавал:
```
"едкость.*\+(2[5-9]|[3-9][0-9]|\d{3,})" "ивность.*\+(2[5-9]|[3-9][0-9]|\d{3,})"
```
В игре подсвечивал карты с `+15%` и `+11%` (значения < 25, FP).

**Root cause:** PoE2 in-game regex engine **игнорирует содержимое `(A|B|C)`, когда `()` стоит ПОСЛЕ `.*` bridge + literal prefix** — движок матчит prefix broadly. Симулятор в `src/core/poe2-regex-matcher.ts` парсит `(A|B|C)` корректно (через `groupOpen`/`groupClose` токены + `alternation` AST node), поэтому юнит-тесты пропускали кейс.

**Verified in-game patterns where `()` WORKS:**
- `(A|B|C)` alone (entire quoted group) — ✅ (iter 15)
- `(A|B|C)%.*suffix` (`()` at start of quoted group, followed by `%`) — ✅ T2 (iter 15)
- `prefix (A|B|C)%.*suffix` (`()` after literal prefix + space) — ✅ iter 15
- `^(A|B|C).*suffix` (`()` after `^` anchor) — ✅ Phase 9b

**Verified in-game pattern where `()` is BROKEN:**
- `prefix.*literal(A|B|C)` (`()` at END after `.*` bridge + literal) — ❌ **iter 125 discovery**

**Fix (2 parts):**
1. **`src/core/compiler.ts`** — `distributeAlternation()` helper converts `prefix(A|B|C)suffix` → `prefixAsuffix|prefixBsuffix|prefixCsuffix` (Path D — top-level `|`, in-game verified up to 9 alts). Applied in 3 places of `compileInner` for reversed `RANGE` (single-placeholder case).
2. **`src/ui/hooks/category-ast-utils.ts`** — extended `anchorEnd` detection: reversed implicits ending in `...##%` (e.g., "Редкость предметов: +##%") now get `%` as endAnchor → each Path-D alternative anchored to `%` (FP-протекция от range notation like `(15-25)`).

**After fix:**
```
"едкость.*\+[2-9][0-9]%|едкость.*\+\d{3,}%" "ивность.*\+[2-9][0-9]%|ивность.*\+\d{3,}%"
```
- ✅ Корректно НЕ матчит +15% / +11% (FP fixed)
- ✅ Корректно матчит ≥20% (round10 от 25 = floor(25/10)*10 = 20)
- ✅ `%(15-25)` range notation — НЕ матчит (потому что `25` в `(15-25)` не следует `%`)
- ✅ ≤250 char PoE2 limit

**Awaiting in-game verification (user):**
- Waystone с `Редкость предметов: +15%` + `Эффективность монстров: +11%` → НЕ должен подсветиться
- Waystone с `Редкость предметов: +25%` + `Эффективность монстров: +25%` → должен подсветиться
- Waystone с `Редкость предметов: +(15-25)%` + `Эффективность монстров: +30%` → НЕ должен подсветиться (range notation)

**NOT yet fixed (KI#9):** MULTI_RANGE slot N>0 (multi-placeholder tokens like "Добавляет от X до Y урона") — same problem, but `()` is rare in practice. Regression tests: `tests/core/iter125-alt-after-bridge.test.ts` (25 tests).

---

## iter 46 VERIFICATION — `^(?!…).*Z` bidirectional exclude

**User-reported FP (post-iter 44):** regex `"повышение скорости атаки(?!.*Приспеш)…|перезарядки умений|…"` совпадал с minion-аффиксом «Приспешники имеют х% повышение скорости атаки и сотворения чар». Root cause: `(?!…)` forward-only, не видит excludes ДО суффикса. Fix: `^(?!…).*Z` вместо `Z(?!…)`.

### In-game test plan (verified)

| Тест | Regex | Ожидание | Результат | Вывод |
|------|-------|----------|-----------|-------|
| **A** (single-quoted baseline) | `"^(?!.*Приспеш).*повышение скорости атаки"` | Матчит только non-minion блоки | ✅ **PASS** — minions НЕ подсвечены | `^`-anchor работает в single-quoted context |
| **B** (OR-context, ключевой) | `"^(?!.*Приспеш).*повышение скорости атаки\|перезарядки умений"` | (a) non-minion «повышение скорости атаки» И (b) любые «перезарядки умений» | ✅ **PASS** — результат идентичен A (`^` НЕ leaks ко второй альтернативе) | `^` работает в OR-context, применяется только к первой альтернативе |
| **C** (control — старый формат iter 44) | `"повышение скорости атаки(?!.*Приспеш)\|перезарядки умений"` | ❌ FP с minion-блоком | ❌ **EXPECTED FP** — minion-блоки подсвечены | Forward-only `(?!…)` не видит «Приспеш» ДО суффикса |

### Фикс

`src/core/compiler.ts` normalizeAst (AND-in-OR transform):
```diff
- const mergedValue = `${literalChild.value}${lookaheads}`;
+ const mergedValue = `^${lookaheads}.*${literalChild.value}`;
```

Production regex для user scenario: `"^(?!.*Приспеш)(?!.*топорами)(?!.*луками)(?!.*самострелами)(?!.*кинжалами)(?!.*посохами)(?!.*мечами)(?!.*без)(?!.*боевыми).*повышение скорости атаки|перезарядки умений|передвижения|атаки копьями"` (195 chars ≤250 ✅).

---

## PoE2 Regex Dialect — VERIFIED

| Feature | Status | Key test |
|---------|--------|----------|
| `\|` OR (single-word, whole quoted group) | ✅ | `"огня\|холоду"`, `"луками\|посохами"` |
| `\|` OR (multi-word with `.*` inside ONE quoted group — Path D) | ✅ | verified up to 9 alts + same-block AND + cross-cat FP |
| `()` grouping (single-word OR, alone) | ✅ | `"(огня\|холоду)"` |
| `\d` digit shorthand | ✅ | `"\d.*к максимуму здоровья"` |
| `{N,}` quantifier | ✅ | `"\d{2,}%.*золота"` |
| `!` + `\|` = `!(A\|B)` | ✅ | `"к сопротивлению" "!молнии\|хаосу"` |
| `?` optional | ❌ | NOT supported — use `\d{2,}` |
| `.*` within single block | ✅ | Does NOT cross block boundaries |
| `.*` bridging (prefix→suffix) | ✅ | `"увеличение урона.*луками"` |
| `-` literal | ✅ | `"-11"` matches negative values |
| `%` and `+` are literals | ✅ | `"+66"`, `\+` matches literal + |
| `^` start-of-block anchor (single-quoted) | ✅ | `"^28%"` anchors to block start |
| `^` start-of-block anchor (внутри `\|`-группы) | ✅ | `^(?!.*X).*Z\|Y` — `^` применяется только к первой альтернативе, не leaks |
| Case insensitive | ✅ | Cyrillic verified |
| `!X` item-wide | ✅ | Excludes item if X in ANY block |
| AND across blocks (cross-block) | ✅ | `"максимуму здоровья" "к силе"` |
| AND within single block (same-block AND) | ✅ | `"имеют" "повышение.*шанса критического удара"` matches `Монстры имеют X повышение шанса критического удара` (BOTH in ONE block) |
| Threshold ≥N% | ✅ | `"Монстры с (3[4-9]\|[4-9][0-9]\|\d{3,})%.*отравление"` |
| Substring search (truncated words) | ✅ | `"оберег"` matches `"оберега"`, `"посох"` matches `"посохами"` |
| `(?!…)` negative lookahead — bidirectional via `^(?!…).*Z` | ✅ | Forward-only `Z(?!…)` FP. iter 46 fix: anchor `^` + `.*` bridge = bidirectional. **Simulator models `(?!…)` as `lookaheadNeg` AST node (iter 48 — Known Issue #2 CLOSED). Multi-LITERAL AND-in-OR transform extended iter 49 (Known Issue #4 CLOSED) — `^(?!…).*ctx.*Z` form.** |
| `"prefix (A\|B)"` (`\|` after non-`.*` prefix inside quotes) | ❌ | matches only the prefix broadly |
| `"(A B\|C D)"` (multi-word `\|` inside `()`) | ❌ | nothing matches |
| `"X"\|"Y"` (`\|` BETWEEN two quoted groups) | ❌ | zero matches (B0) |
| Regex char limit ≈ 250 chars | ⚠️ | ETL diagnostic only (`findOverLimitEntries`) |

**Critical syntax rules:**

1. `!` must be INSIDE quotes when combined with `|`: `"!A|B"` works, `!"A|B"` does NOT.
2. `.*` does NOT cross block boundaries.
3. `.*` is directional — forward only.
4. AND via space between quoted groups works BOTH across blocks AND within a single block.
5. `!X` is item-wide — excludes ENTIRE item if X found in ANY block.
6. Description/tooltip text is NOT indexed.
7. Item rarity label IS indexed — «редк» matches all rare items.
8. **`|` works ONLY at the TOP LEVEL of a single quoted group** (with or without `.*` in alternatives). Does NOT work: between two quoted groups, inside `()` with multi-word alternatives, after non-`.*` prefix inside quotes.
9. **Regex total length limit ≈ 250 chars** — single regex >250 chars не примется игрой.
10. **`(?!…)` is bidirectional via `^(?!…).*Z`** — anchor `^` + `.*` bridge covers the WHOLE block (before and after suffix position). Works in OR-context too (`^` applies only to first alternative, no leak). **Simulator models `(?!…)` as `lookaheadNeg` AST node (iter 48 — Known Issue #2 CLOSED)** — semantic regression tests in `tests/core/poe2-regex-matcher.test.ts` Section 11 (minion-block data). **iter 49 extends the compiler transform to multi-LITERAL case (`AND(LITERAL_ctx, LITERAL_regex, EXCLUDE(...))` → `^(?!…).*ctx.*Z`) — closes Pitfall 11 / Known Issue #4. Semantic regression tests in Section 12.**
11. **`AND(LITERAL_ctx, LITERAL_regex)` без EXCLUDE inside OR → `ctx.*regex` (iter 108)** — `regexPrefixContext` без `regexExclude` компилируется в same-block AND через `.*` bridge (NOT cross-block AND `"ctx" "regex"`). До iter 108 cross-block AND внутри внешнего OR-quote давал **вложенные кавычки** → PoE2 zero matches (rule B0). iter 108 фикс в `src/core/compiler.ts` `normalizeAst` OR-case.
    **Post-fix аудит (exhaustive, 4 сценария × 10 категорий):** 0 критических нарушений (B0/NESTED/EMPTY) по всем 1697 токенам + 543 opt-table entries. Аудит-скрипт: `/home/z/my-project/scripts/audit-corrected.ts`. LIMIT-overflow (>250 chars) — 20 случаев, обрабатываются runtime split (`splitOverLimitRegex`, iter 50). Regression tests в `tests/core/optimizer.test.ts` (`iter 108: AND(LITERAL...) WITHOUT EXCLUDE inside OR` section, 10 тестов включая full 7-affix Abyss tablet scenario).

---

## iter 108 Exhaustive Audit — Global Compliance Check

**Цель:** проверить, что фикс iter 108 globally effective — нет аналогичных багов в других категориях.

**Аудит-скрипт:** `/home/z/my-project/scripts/audit-corrected.ts`

**4 тестовых сценария на каждую категорию:**

| Test | Scenario | Цель |
|------|----------|------|
| T1 | Single-token в 2-element OR (минимальный case для iter 108 transform) | Базовая корректность каждого токена |
| T2 | All-tokens в OR (worst-case, вся категория) | Полная OR-компиляция |
| T3 | opt-table pre-compiled regexes | ETL-генерированные регексы в JSON |
| T4 | Family-AND (top-level AND mode, OR внутри family) | Cross-family AND mode |

**Правила проверки:**

| Rule | Pattern | Что означает |
|------|---------|--------------|
| B0 / NESTED | regex содержит `\|"` (pipe рядом с quote) | iter 108 bug signature — zero matches |
| EMPTY_REGEX | regex = `""` или пустой | Токен без regex.ru |
| LIMIT | regex.length > 250 | Превышение PoE2 лимита (handled at runtime) |

**Результаты (10 категорий, 1697 токенов, 543 opt-table entries):**

| Метрика | Значение |
|---------|----------|
| B0 / NESTED violations | **0** |
| EMPTY_REGEX | **0** |
| LIMIT (>250 chars) | 20 (inherent, runtime-split handled) |
| T1 single-token OR violations | **0** |

**Вывод:** iter 108 фикс **глобально эффективен** — 0 критических нарушений во всех категориях. LIMIT-overflow не является багом и обрабатывается runtime-сplit-логикой (iter 50, `splitOverLimitRegex` в `src/core/limits.ts`).

---

## FP Prevention Anchors — ALL VERIFIED ✅

| Anchor | Method | In-game test |
|--------|--------|-------------|
| `^` (anchorStart) | Template starts with `##` or `[+-]##` | ✅ A2, A5, A6 |
| `\+` (signPrefix '+') | Template has `+##` before number | ✅ A2, A4, A6, C1 |
| `-` (signPrefix '-') | Template has `-##` before number | ✅ A5, C2 |
| `%` suffix (anchorEnd) | Template has `##%` | ✅ A1, A4, A6 |
| `: ` colon | Reversed non-% mods with `: ##` | ✅ A7 |
| Prefix (middle-number) | Text before ## in types 3/9 | ✅ T2 |
| Threshold ≥N% | `([X-Y]\d|\d{3,})%.*suffix` | ✅ T2 |
| Enumeration | `(2[7-9]|30)%.*suffix` | ✅ C5 |

---

## 9 Pattern Types — ALL VERIFIED ✅

| # | Pattern | Regex form | Key feature |
|---|---------|-----------|-------------|
| 1 | `хх% бла бла` | `N%.*suffix` | anchorEnd=`%` |
| 2 | `+хх бла бла` | `^\+N.*suffix` | `^\+` anchoring |
| 3 | `бла бла хх бла бла` | `prefix N.*suffix` | prefix+`.*` |
| 4 | `бла бла +хх%` | `suffix.*\+N%` | reversed + `\+` + `%` |
| 5 | `-хх% бла бла` | `^-N%.*suffix` | `^-` signPrefix |
| 6 | `+хх% бла бла` | `^\+N%.*suffix` | double anchor |
| 7 | `бла бла х` | `suffix.*: N` | colonAnchor `: ` |
| 8 | `бла бла хх` | `suffix.*N` | reversed, no `%` |
| 9 | `бла бла хх% бла бла` | `prefix N%.*suffix` | prefix + `%` + suffix |

---

## Truncated Word Tails

**Принцип:** PoE2 = substring search. Truncation работает всегда, если укороченная форма не совпадает с другим значимым словом в контексте игровых предметов.

### Безопасные (применяются оптимизатором)

| Truncation | Морфема | Почему безопасно |
|------------|---------|------------------|
| `эффективн` | эффективность | Уникальная морфема |
| `бездн` | бездна/бездны | Уникальная морфема |
| `путев` | путевой/путевого | Уникальная морфема |
| `глубин` | глубина/глубины | Уникальная морфема |
| `приспешник` | приспешники/приспешника | Уникальная морфема |
| `оглушен` | оглушение/оглушения | Уникальная морфема |
| `флакон` | флакона/флаконы | Уникальная морфема |
| `хаос` | хаосу/хаосом | Уникальная морфема |
| `монстр` | монстры/монстров | Уникальная морфема |
| `оберег` | оберега/оберегом | verified |
| `компаньон` | компаньонов/компаньона | verified |
| `посох` | посохами/посоха | verified |
| `снаряд` | снарядов/снарядами | verified |

### Blacklisted (никогда не применяются)

| Truncation | Почему опасно |
|------------|---------------|
| `редкост` | FP на rarity label «редкий» |
| `редк` | FP на rarity label «редкий» |
| `провал` | Нетестировано + низкая ценность |

---

## Older iterations

iter 15-41: in-game verification of Path D (multi-word OR up to 9 alts), 8 deterministic principles, FP prevention anchors, Phase 9 number regex, colonAnchor, tablet/vendor patterns. All covered by current test suite (1144 tests). See git history for per-iter details.

---

## iter 184 — регексы для проверки в игре (RU-клиент)

> Изменения iter 184 (плитки/уровень/редкость ПК) проверены блочным симулятором (2536 тестов), но
> автоматические тесты не могут доказать, что живой парсер игры принимает каждую строку.
> Ниже — готовые строки для вставки в поисковое окно игры (тайник/торговец) и ожидаемый результат.
> Если что-то не совпадает — сообщить в Discord (woonderdad): каждый пункт помечен, ЧТО менять.

### T-TB — Плитки: «случайные свойства» (Issue A)

| # | Regex | Где проверять | Ожидание |
|---|-------|---------------|----------|
| T-TB1 | `"случайн"` | Тайник с плитками (любые) | Подсвечиваются ТОЛЬКО плитки с модом «Карта обладает N дополнительным(и) случайным(и) свойств(ом/ами)» — и с роллом 1 («…1 дополнительным случайным свойством»), и с роллом 2 («…2 дополнительными случайными свойствами»). Прежний регекс `"случайными свойствами"` ролл-1 пропускал. |
| T-TB2 | `"случайными свойствами"` | те же плитки | Подсвечиваются ТОЛЬКО плитки с роллом 2 (множественная форма). Плитки с «1 дополнительным случайным свойством» НЕ подсвечены — это и был баг. |
| T-TB3 | `"случайн"` рядом с другими модами | Плитка без этого мода (напр. «34% увеличение количества … путевых камней») | НЕ подсвечена (в категории плиток «случайн» есть только в этом моде). |

### T-TR — Путевые камни: уровень (Issue B)

Тир зашит в строку ТИПА предмета: «Путевой камень (Ур. 15)».

| # | Regex | Где проверять | Ожидание |
|---|-------|---------------|----------|
| T-TR1 | `"Ур\. 15"` | Тайник с ПК разных тиров | Подсвечены ТОЛЬКО T15. Проверить, что T1, T10–T14, T16 НЕ подсвечены (экранированная точка `Ур\.` не должна матчить «Уровень предмета: 81»). |
| T-TR2 | `"Ур\. 1[5-6]"` | ПК T14, T15, T16 | Подсвечены T15 и T16; T14 — нет. (Это вывод селекта «Ур. от 15».) |
| T-TR3 | `"Ур\. 1[0-6]"` | ПК T9, T10, T16 | Подсвечены T10–T16; T9 — нет. (Вывод «Ур. от 10».) |
| T-TR4 | `"Ур\..*[8-9]|Ур\..*1[0-2]" "!Ур\..*1[3-9]"` | ПК T8, T9, T12, T15 | Подсвечены T8, T9, T12; T15 — НЕТ (убран exclude'ом). (Вывод селектов «Ур. от 8 до 12».) Ключевой тест: `!` + `.*` + char-class в одном паттерне. |
| T-TR5 | `"Ур\. [1-4]" "!Ур\..*1[0-9]"` | ПК T3, T12 | Подсвечен T3; T12 — нет (без exclude T10–T14 ложно совпали бы по первой цифре). (Вывод «Ур. от 1 до 4».) |
| T-TR6 | `"оскверн" "Ур\. 1[5-6]"` | Осквернённый T15, обычный T15, осквернённый T14 | Подсвечен ТОЛЬКО осквернённый T15 — AND-композиция с существующими фильтрами. |

### T-RC — Путевые камни: редкость (Issue C)

⚠️ Фрагменты `ть: о/в/р` — из PoE1 (отчёт пользователя). Для PoE2 подтверждено только то, что строка
редкости индексируется («редк» находит редкие предметы — правило 7 выше). Если T-RC1 не сработает —
в целевом клиенте другой лейбл: менять ТОЛЬКО `WAYSTONE_RARITY_FRAGMENTS` в
`src/ui/pages/waystone/waystone-item-conditions.ts` (одно место).

| # | Regex | Где проверять | Ожидание |
|---|-------|---------------|----------|
| T-RC1 | `"ть: о"` | Тайник: обычный (белый) ПК, волшебный, редкий | Подсвечен ТОЛЬКО обычный (Редкость: Обычный). |
| T-RC2 | `"ть: в"` / `"ть: р"` | те же | `ть: в` — только волшебный; `ть: р` — только редкий. |
| T-RC3 | `"ть: [вр]"` | те же + обычный | Подсвечены волшебный И редкий; обычный — НЕТ. (Вывод чипов «Волшебный + Редкий».) Ключевой тест: кириллический char class. |
| T-RC4 | `"ть: р"` на ПК с модом «Дополнительных свойств у редких монстров: 1» | Обычный ПК с этим модом | НЕ подсвечен — фильтр редкости НЕ реагирует на «редких монстров» в модах. Если подсветился — сообщить (вернёмся к более длинным фрагментам). |

---

## iter 189 — блок «Предмет»: Ур. предмета / Треб. уровень (KI#189-1)

> Новый общий блок на вкладках кольца/амулеты/пояса/торговец (панель, группа «Предмет»).
> Строит реверсивные паттерны `текст.*число` — та же форма, что у чипов торговца с iter 185.
> Источник строк — перехват Ctrl+C из игры (upload/«Класс предмета Пояса.txt»):
> «Требуется: Уровень 56» и «Уровень предмета: 77».
>
> ✅ СТАТУС (2026-12-15): проверено пользователем в игре — T-IL1, T-IL3, T-IL4 ПРОШЛИ,
> оба блока («Уровень предмета: N» и «Требуется: Уровень N») индексируются игровым
> поиском. KI#189-1 закрыт — поля остаются в UI.
>
> Вывод по T-IL2: предметов с уровнем 100+ в игре НЕТ → альтернатива `\d{3,}`
> (100+) в порогах ≥N мёртвая. С iter 190 оба сборщика передают valueCap=99,
> и компилятор её отбрасывает: `"уровень предмета.*7[5-9]|уровень предмета.*[8-9][0-9]"`
> вместо трёх альтернатив (−26 символов на условие). Если будущий патч поднимет
> кап уровня — поднять GAME_LEVEL_CAP в item-level-conditions.ts.

### T-IL — Уровень предмета / требуемый уровень

| # | Regex | Где проверять | Ожидание | Итог |
|---|-------|---------------|----------|------|
| T-IL1 | `"уровень предмета.*[7-9][0-9]"` | Тайник/торговец: кольца с Ур. предмета 77, 60, 82 | Подсвечены предметы с Ур. предмета 70–99 (77 и 82 — да; 60 — НЕТ). Если НЕ подсвечено ничего — блок «Уровень предмета: N» не индексируется игрой → убрать поле «Ур. предмета» из блока (KI#189-1). | ✅ работает — блок индексируется |
| T-IL2 | `"уровень предмета.*\d{3,}"` | Предмет с Ур. предмета 100+ (если есть) | Подсвечен. (Третья альтернатива порога ≥75.) | ✅ N/A: предметов с уровнем 100+ в игре нет → мёртвая альтернатива удалена (valueCap=99, iter 190) |
| T-IL3 | `"требуется: уровень.*[6-9][0-9]"` | Кольцо «Требуется: Уровень 56», кольцо «Требуется: Уровень 30» | Подсвечено ТОЛЬКО кольцо 56 (60-й диапазон не матчит 30). Если НЕ подсвечено ничего — блок требований не индексируется → убрать поле «Треб. уровень» (KI#189-1). | ✅ сработало — блок индексируется |
| T-IL4 | `"уровень предмета.*[7-9][0-9]" "сопротивлени"` | Кольцо Ур. 77 с сопротивлениями + кольцо Ур. 30 с сопротивлениями | Подсвечено ТОЛЬКО Ур. 77 — AND-композиция блока с аффиксами. | ✅ сработало — AND-композиция работает |
