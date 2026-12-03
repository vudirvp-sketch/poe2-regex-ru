# PoE2 Regex RU — Статус проекта

> **Репозиторий:** https://github.com/vudirvp-sketch/poe2-regex-ru
> **Онлайн:** https://vudirvp-sketch.github.io/poe2-regex-ru/
> **Текущая итерация:** 184 (agent brief: исправление плиток + фильтры путевых камней + ETL + страница «Обновления»).

---

## Текущее состояние (iter 184 — DONE)

**iter 184: пять задач из agent-brief (2026-12-03).** Все правки точечные, движок регексов не переписывался.

1. **Issue A — склонение плиток.** Игра склоняет мод «Карта обладает N дополнительными … свойств(ом/ами)» по брошенному значению (скриншот из игры: единственное число при N=1; poe2db хранит только множественную форму). Override в `i18n-overrides.json` (rawText→единственное число по скриншоту, явный regex `случайн` — основа, общая для обеих форм, уникальная в категории) + патч `tablet.json` (manualOverride=true) + 14 регрессионных тестов.
2. **Issue B — фильтр уровня путевых камней.** Селекты «Ур. от … до …» (T1–T16; max подтверждён по базовым предметам poe2db 2026-12-03). Уровень ищется в блоке ТИПА предмета «Путевой камень (Ур. 15)» (перехваченный текст из игры — `регис/…новый.md`). Паттерны — только проверенные в игре формы: `Ур\. 1[5-6]`, Path D `Ур\..*[8-9]|Ур\..*1[0-2]`, item-wide exclude `!Ур\..*1[3-9]` против FP по префиксу цифр. НЕ использует GameToken.level и sortMode (по запрету брифа). Новый модуль `src/ui/pages/waystone/waystone-item-conditions.ts` + 38 тестов (полная проверка всех интервалов 1–16 на блочном матчере).
3. **Issue C — фильтр редкости путевых камней.** Чипы Обычный/Волшебный/Редкий. Фрагменты из отчёта пользователя (`ть: о` / `ть: в` / `ть: р` — строка «Редкость: X», PoE1-проверенные, ждут проверки в PoE2). Комбинация Волшебный+Редкий → `ть: [вр]` (кириллический char-class, та же форма что ёфикация `[её]`) — НЕ скобки `(в|р)`: `prefix (A|B)` — проверенно сломанная форма. Отличие от планшетных стемов («редк»): моды путевых камней упоминают «редких монстров» — стемы дали бы FP.
4. **ETL source-hash (бриф §5).** Хеш считается ПОСЛЕ всех загрузок (Step 11) и штампуется в файлы: раньше считался ДО fetch (с `--fresh`/на чистом CI давал 'no-cache') и передавался не в тот параметр assembleCategoryData (в JSON вообще не попадал). checkStale теперь сравнивает: [current]/[changed]/[untracked]. 19 тестов + ETL_GUIDE актуализирован.
5. **Страница «Обновления» (/updates).** Публичный changelog (`src/data/updates.ts`, только пользовательские формулировки): маршрут, общая навигация (иконка updates.png), prerender (11 маршрутов), sitemap, IndexNow. 10 тестов.

**Бонус-фиксы, найденные при работе:**
- **Краш ETL (Step 7/10)** — `applyI18nOverrides`/`repairCrossFamilyFP`/`iterative-optimizer` падали на `timeless-jewel.json` (нет `tokens`) с iter 176 → еженедельное CI-обновление данных вообще не работало. Добавлены guard'ы `Array.isArray(data.tokens)`. Проверено полным прогоном ETL в песочнице: «ETL Pipeline Complete», 10 файлов со штампом хеша, check-stale показывает [current].
- **Симулятор: char-class не был case-insensitive** (`text.charCodeAt` вместо lowercase) — «Редкость: Редкий» не матчился с `[вр]`. Исправлено (`lower.charCodeAt`) — теперь соответствует проверенному в игре поведению.
- **URL-персистентность item-level фильтров** — syncToUrl в useCategoryPage не срабатывал, если менялся ТОЛЬКО оскверн./делириум (нет в deps) — теперь WaystonePage сам вызывает syncToUrl после записи extraState (чек DOM: state выживает после reload).

**iter 183 (предыдущая):** state-features для `/timeless-jewel` (URL-sync #tj=, ProfilePanel, AtlasSelectedBasket).

Подробности — в `worklog.md` (Task ID: iter-184-agent-brief).

---

## Roadmap

| iter | Задача | Статус |
|------|--------|--------|
| 180–183 | SEO + UI fixes + timeless-jewel state-features | ✅ DONE |
| 184 | Agent brief: плитки + фильтры ПК (уровень/редкость) + ETL hash + /updates | ✅ DONE |
| 185 | Полное обновление данных (`pnpm etl` — ETL починен, можно гнать полный рефреш с валидацией) | ⏳ NEXT |
| 185+ | Cross-tab persistence для `/timeless-jewel` (KI#184-1, бывш. iter 184 план) | ⏳ |

---

## Known Issues

### Активные

**KI#45 — `^`-anchor на 2+ ALT в OR ломает матч.**
Mitigation: `MIXED_OR` с `anchorFirstAltOnly: true` в компиляторе. Builder `buildMixedAstFromSelections` включает эту опцию по умолчанию.

**KI#46 — Лимит 250 chars в combined-режиме.**
Mitigation: `truncateMixedOrLiterals(ast, maxLen=12)` автоматически вызывается в `useRegexBuilder` когда compiled regex > 240 chars.

**KI#47 — Cross-suppression excludes в MIXED-режиме (low priority).**

**KI#43 — Transient `actions/deploy-pages` failures.** Mitigation: `Wandalen/wretry.action@v3`.

**KI#184-1 — Фрагменты редкости ждут проверки в игре.** `ть: о/в/р` — PoE1-проверенные, для PoE2 подтверждено только то, что строка «Редкость:» индексируется (docs/IN_GAME_TESTS.md, правило 7). Тесты для проверки — docs/IN_GAME_TESTS.md §iter 184 (T-RC1..T-RC4). Если в целевом клиенте лейбл отличается — менять только WAYSTONE_RARITY_FRAGMENTS (одно место).

**KI#184-2 — Максимальный Ур. = 16 захардкожен** (WAYSTONE_MAX_TIER в waystone-item-conditions.ts, подтверждён poe2db на 2026-12-03). При патче с T17+ поднять константу; паттерны покрывают тиры до 19.

**KI#185 — Деплой падает: ubuntu-latest мигрировал на Ubuntu 26.04, а playwright 1.60.0 её не знает.** Run 47120671890 (job 144303513156), шаг «Install Playwright Chromium» — exit 1 за ~1с, ДО скачивания браузера: `Cannot install dependencies for ubuntu26.04-x64 with Playwright 1.60.0!` / `ERROR: Playwright does not support chromium on ubuntu26.04-x64` (таблица deps в playwright 1.60 кончается на ubuntu24.04; поддержка 26.04 — с playwright 1.61). Воспроизведено в песочнице через `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu26.04-x64` — построчное совпадение. ✅ FIXED (iter 184-fix): все джобы запинены на `ubuntu-24.04` + fallback-ретрай шага установки с `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64`. Снять пин — при апгрейде playwright до ≥1.61 (отдельная итерация, трогает lockfile). Важно: живой сайт на GitHub Pages — iter 180 (последний зелёный деплой 2026-07-12); iter 181–184 не публиковались, после фикса уедут одним пушем.

### Закрытые

- **iter 184**: ETL-краш на timeless-jewel.json (закрыт guard'ами — еженедельный рефреш данных снова работает).
- **iter 184**: charClass в симуляторе не учитывал регистр (закрыт — соответствует игровому behavior).
- **iter 184**: URL-хэш не обновлялся при изменении только item-level фильтров ПК (закрыт syncToUrl в WaystonePage).
- **KI#57** — закрыт iter 182 (single-OPT regex выглядит как AND — добавлен info-бейдж).
- **KI#55, KI#56** — закрыты iter 181 (toggle + MIXED hotkeys).
- **KI#54** — `/timeless-jewel` отсутствовал в `prerender-full.ts` и IndexNow urlList. ✅ FIXED (iter 180).
- **KI#53** — Pre-existing data regression. ✅ FIXED (iter 177).
- **KI#48–52** — закрыты в iter 163–174.

### Фоновые (low-priority)

1. APCA Lc<75 для small text weight 400 — WCAG AA PASS, APCA FAIL.
2. MobileRegexBar chunk 168.37 KB (gzip 39.42 KB) — отдельный chunk для mobile-only.
3. 7 relic overrides в `i18n-overrides.json` сейчас no-ops — можно удалить.

---

## FAQ (частые вопросы)

**Q: В MIXED-режиме добавил 1 OPT через Ctrl+клик, но регекс выглядит как AND — баг?**
A: Не баг. При единственном OPT токене MIXED_OR деградирует в AND (T1 в `docs/MIXED_MODE_UI_TESTS.md`). Семантически `"MUST" "OPT"` = оба должны быть на предмете. Чтобы убедиться, что OPT учтён, смотрите info-бейдж в RegexOutput. С 2+ OPT они объединяются через `|` (`"OPT1|OPT2"`).

**Q: Почему в регексе появился `"!100%"` (или другой `"!..."` токен)? Это баг?**
A: Не баг. Это намереренная защита от ложных срабатываний (FP) через поле `regexExclude` в ETL-данных.

**Q: Почему `/timeless-jewel` — отдельный раздел, а не внутри `/jewel`?**
A: Atlas-семантика regex отличается от item-семантики. Подробности — `docs/ATLAS_JEWEL_PLAN.md` §1–2.

**Q: Я вижу старую фиолетовую иконку на `/timeless-jewel` — это баг?**
A: Нет, это кэш браузера. Hard refresh (`Ctrl+Shift+R`) или режим инкогнито.

**Q: Можно ли поделиться выбором нод на `/timeless-jewel` через ссылку?**
A: Да, с iter 183. Выбор сохраняется в URL hash (`#tj=...`). Скопируйте URL из адресной строки — opening it у другого пользователя восстановит тот же jewel + набор нод. Также работают профили (ProfilePanel в правом aside).

**Q: Фильтр «Ур.» на путевых камнях ищет модификатор?**
A: Нет — уровень предмета зашит в НАЗВАНИЕ типа («Путевой камень (Ур. 15)»). Фильтр матчит именно строку типа, поэтому не конфликтует с модами и уровнем предмета (Уровень предмета: 81 не матчится — в паттерне экранированная точка `Ур\.`).

**Q: Чем фильтр редкости на путевых камнях отличается от планшетного?**
A: Планшетный ищет стемы («редк» — матчит и «редких монстров» в модах). Путевые камни ищут фрагмент строки «Редкость: X» (`ть: в` и т.п.) — не реагирует на моды про редкость монстров.

---

## Подтверждённые ограничения PoE2 (кратко)

### Item-семантика (поиск предметов)

| Синтаксис | Работает? | Примечание |
|-----------|-----------|------------|
| `\|` между одиночными словами | ✅ | `"Бездн\|Делир"` |
| `\|` top-level + `.*` мосты (Path D) | ✅ | до 9 альтернатив |
| **`\|` между multi-word фразами** | ❌ | `"А Б\|В Г"` = 0 matches |
| Пробел = AND | ✅ | cross-block + same-block |
| `!` item-wide | ✅ | iter 157 T7 in-game verified |
| `^` start-of-block anchor | ⚠️ | **только на первой ALT в OR** (KI#45) |
| Char class `[5-9]`, кириллический `[вр]` | ✅ | `[её]`-ёфикация в проде; `[вр]` — iter 184 (ждёт in-game) |
| Regex char limit ≈ 250 chars | ✅ | жёсткий в combined-режиме (KI#46) |

### Atlas-семантика (поиск по древу атласа) — iter 175 VERIFIED IN-GAME

| Синтаксис | Работает? | Примечание |
|-----------|-----------|------------|
| Substring `Сырая` | ✅ | Находит «Сырая мана» |
| Quoted phrase `"Сырая мана"` | ✅ | Точная фраза |
| OR single words `"А\|Б\|В"` | ✅ | Любое из слов |
| **OR multi-word `"А Б\|В Г"`** | ✅ ⭐ | **ГЛАВНОЕ ОТЛИЧИЕ от item-семантики!** |
| `.*` bridge `"А.*Б"` | ✅ | Между словами в одной quoted-группе |
| AND `"А" "Б"` | ❌ | 0 matches |
| `!` NOT `"!А\|Б"` | ❌ | Подсвечивает ВСЕ ноды |
| Case sensitivity | ✅ | case-insensitive |

**Ключевое ограничение Atlas:** единственная рабочая логика — OR. AND/NOT не работают.

---

## Next iteration (iter 184 → iter 185)

**iter 184 завершён.** Agent brief выполнен полностью: планшетное склонение (override + патч данных + тесты), фильтры уровня/редкости путевых камней (модуль + UI + персистентность + 38 тестов), ETL source-hash (Step 11 + checkStale-сравнение + 19 тестов + доки), страница /updates (маршрут + SEO-реестры + 10 тестов), плюс три бонус-фикса (ETL-краш, char-class регистр, URL-персистентность). CI зелёный: tsc 0, eslint 0, vitest 2536 passed | 5 skipped (+81), build OK (11 prerendered маршрутов), prerender-full OK (11/11). DOM-проверка собранного билда — 12/12 PASS.

**iter 185 — полное обновление данных:** ETL починен (краш устранён, хеш отслеживается) — можно запускать полный рефреш `pnpm etl` + `--validate-item` и проверять дифф токенов перед пушем. Сверить изменения с текущими данными (свежий poe2db даёт tablet 95 токенов против 89 — новые моды), обновить фиксстуры тестов при необходимости.

**Ожидают in-game проверки пользователя** (docs/IN_GAME_TESTS.md §iter 184): T-RC1..T-RC4 (фрагменты редкости), T-TR1..T-TR6 (паттерны уровня), T-TB1..T-TB3 (плитки — обе формы склонения).

**Активные KI:** KI#45, KI#46, KI#47, KI#43, KI#184-1, KI#184-2.

**Правило:** если найден новый баг — сначала документируй в STATUS.md как Known Issue, потом фиксись.

---

Контакты: Discord **woonderdad** · GitHub: https://github.com/vudirvp-sketch/poe2-regex-ru
