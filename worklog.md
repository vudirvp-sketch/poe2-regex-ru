# Worklog

> Только последняя итерация подробно. Старые — одной строкой. Полная история — в git.

---

## iter 158–194 — одной строкой

**iter 178:** Полировка /timeless-jewel — rename «Вневременные самоцветы», dedicated-иконка, MobileRegexBar, prerender/sitemap, self-host 15 atlas-иконок.
**iter 178-fix:** ретрай деплоя (KI#43 wretry) + фикс prерender-full.ts.
**iter 179:** README + docs cleanup (iter 178 polish).
**iter 180:** SEO technical fixes — KI#54 (/timeless-jewel в prerender-full + IndexNow), title/keywords.
**iter 181:** UI fixes — KI#55 (toggle показа выбранных), KI#56 (MIXED hotkeys), rename «Плитки предтеч».
**iter 182:** UX density — KI#57 (info-бейдж single-OPT), компактность панелей.
**iter 183:** /timeless-jewel state-features — URL-sync #tj=, ProfilePanel, AtlasSelectedBasket.
**iter 184:** Agent brief — склонение плиток, фильтры ПК (Ур./редкость), ETL sourceHash, страница /updates, KI#185 (pin ubuntu-24.04).
**iter 188:** Фикс AND/OR для ranged-выборок (familyKey в ключе группы) + контраст подсветки чипов.
**iter 189:** 3-цветовая система состояний чипов + группы панели + блок «Предмет» (Ур. предмета + Треб. уровень).
**iter 190:** Игровая валидация блока «Предмет» (KI#189-1 закрыт) + valueCap-обрезка мёртвой \d{3,}.
**iter 191:** Блок «Цена» (нота ~b/o N валют + ≤N) на 7 вкладках + poe2db refresh.
**iter 192:** Плитки — полный набор 8 типов (Разлом, Экспедиция, Делириум, Смотритель) + фикс терминологии Разлом/Бездна.
**iter 193:** Актуализация аффиксов 1.0 — 11 категорий (+311 токенов), Time-Lost самоцветы (/time-lost-jewel), новые origins, кнопка «Алмаз».
**iter 194:** Аудит iter 193 (eslint 0) + KI#58 (/time-lost-jewel в 4 местах) + KI#59 (адаптивное меню: overflow «Ещё», measure-row, pin-current; полные подписи ≥2440px, иконки 1080–2439px) + TopNav.test (8) + nav-скрипты.


Task ID: iter-195-nav-followup
Agent: main
Task: Юзер-репорт (2026-12-24) по итогам iter 194: (a) «на моем whd мониторе 27 дюймов при 100% масштаба в zen браузере вкладки без слов, просто иконки => так и задумано? это какие же мониторы смогут видеть их полностью? быть может проще просто длинные названия вкладок сделать слово над словом»; (b) передвинуть вкладку «Утерянные самоцветы» влево — сразу за «Самоцветами», до «Вневременных»; (c) подготовить присланную иконку (SpecialRubyJewel.webp) под вкладку; (d) почистить и актуализировать документацию; итог — правленный архив + git-команды.

Work Log:
- 0: **Клон + аудит iter 194.** tsc -b 0; eslint 0; vitest 2757 passed | 5 skipped; build + prerender 12 маршрутов; nav-verify ALL PASSED — заявленное в iter 194 подтверждено. Жалоба юзера воспроизведена концептуально: Mode B (иконки без подписей) покрывал 1080–2439 CSS px; WQHD 2560 минус сайдбар Zen ≈ 2100–2400 CSS px → подписи не видел практически никто (полные подписи требовали ≥2440px).
- 1: **Двухстрочные вкладки (KI#59-followup).** Реализовано предложение юзера «слово над словом»: `.topnav-tab--stack` (TopNav.tsx класс + index.css media): ≥2100px — однострочные подписи; 1200–2099px — иконка 16px сверху + подпись 12px max-width 13ch в 2 строки (перенос по словам; «Путевые камни» → «Путевые/камни»); 1024–1199px — иконки; <1024px — плотный ряд + «Ещё» (iter 194 без изменений). Измерено: двухстрочный ряд 1130px; 12 вкладок с подписями инлайн от 1440px.
- 2: **Три итерации порогов по измерениям.** (a) max-width 7.5ch резал одиночные слова («Вневременные» 12ch) без переноса → 13ch (cap = самое длинное слово). (b) Чип 61.6px вылезал из бара 56px (иконка 22 + текст 27.6 + паддинги 8) → иконка 16px + паддинги 2px = 51.6px; класс бьёт inline style только через !important (задокументировано в CSS). (c) Фидбек-блок ≥2400px (не lg=1024): на 1280–2399 его ~330px отжимали вкладки — 2000px → 9 вкладок, 2300px → 11, 2400px → 12 (монотонно). (d) Гистерезис на границе 2000px (первый замер до Noto-swap шире → 12-я вкладка прилипала в «Ещё») → порог однострочности 2100px. (e) Двухстрочность опущена 1280 → 1200px (замер: 1130px ряд + 135px бренд).
- 3: **Порядок вкладок.** nav-items.ts + prerender.ts navLinks: jewel → time-lost-jewel → timeless-jewel (было jewel → timeless → time-lost). Иконка `/time-lost-jewel`: 'jewel' → 'time-lost-jewel'.
- 4: **Иконка (вложение SpecialRubyJewel.webp 108×108).** Обрезка прозрачной рамки (bbox 95×98) → LANCZOS → 128×128 RGBA PNG 21 KB → public/icons/time-lost-jewel.png. Подключена: nav-items.ts, TIME_LOST_JEWEL_PAGE_CONFIG.icon (заголовок страницы), карточка главной.
- 5: **Упущения аудита.** (a) Карточка «Вневременные самоцветы» отсутствовала на главной (вкладка с iter 176, сетка категорий не обновлялась) — добавлена: 75 нод (сумма jewels[].nodes, loadAtlasJewelData). (b) Бейдж «8 категорий» → «10 категорий» (i18n home.category_count). (c) Ключ counts в HomePage: jsonId → path (у timeless-карточки нет jsonId; jsonId остался опциональным полем).
- 6: **Чистка репо.** Удалены артефакты поставок (прецедент iter 171): README-ITER180.md, ITER181-PATCH-README.md, fixes_iter193.patch (957 KB), MANIFEST.txt.
- 7: **Тесты и скрипты.** TopNav.test.tsx 8 → 11 (+порядок jewel→time-lost→timeless, +dedicated-иконка в href-вкладке, +класс --stack на чипах). NEW scripts/nav-twoline-check.mjs (15 ширин 1024–2560: двухстрочность/одна строка/иконки/фидбек/обрезки/высота) и scripts/nav-probe.mjs (замер требований режимов). nav-verify/nav-behavior-check/nav-screenshots — зелёные без правок.
- 8: **Документация.** STATUS.md (iter 195 rerоит, roadmap, KI#59-followup закрыт, Next iteration 196). README.md (категории 10, порядок, чистка пунктов про удалённые файлы). AGENT_NAVIGATION.md (TopNav-строка: новая карта режимов; icons/+time-lost-jewel.png; удалённые файлы). updates.ts (+1 запись для /updates). worklog.md (этот блок; iter 194 свёрнут в одну строку).
- 9: **Валидация.** tsc -b 0; eslint 0; vitest **2760 passed | 5 skipped** (76 файлов; +3 TopNav); build + prerender 12 маршрутов; nav-twoline-check ALL PASSED; nav-verify ALL CHECKS PASSED; скриншоты 360–2560.

Stage Summary:
- **iter 195 завершён.** Подписи на вкладках видны от 1200px (было ≥2440), полные — от 2100px; порядок самоцветов jewel → утерянные → вневременные; dedicated-иконка «Утерянных» из вложения юзера; карточка «Вневременных» на главной; счётчик категорий 10; репо почищено от артефактов поставок. CI: tsc 0, eslint 0, vitest 2760 passed | 5 skipped, build + prerender OK.
- **Изменённые файлы (iter 195):** MOD src/ui/layout/nav-items.ts (порядок + иконка), src/ui/layout/TopNav.tsx (класс --stack, фидбек-комментарий), src/index.css (двухстрочные режимы + фидбек ≥2400 + высота чипа), src/ui/pages/home/HomePage.tsx (+timeless карточка, counts по path, atlas-подсчёт), src/ui/pages/jewel/JewelPage.tsx (icon config), src/shared/i18n.ts (10 категорий), scripts/prerender.ts (navLinks порядок), tests/ui/TopNav.test.tsx (11), STATUS.md, README.md, AGENT_NAVIGATION.md, src/data/updates.ts, worklog.md; NEW public/icons/time-lost-jewel.png, scripts/nav-twoline-check.mjs, scripts/nav-probe.mjs; DEL README-ITER180.md, ITER181-PATCH-README.md, fixes_iter193.patch, MANIFEST.txt.
- **Stopping point:** iter 195 завершён, готов к пушу. Двухстрочные подписи — по предложению юзера; пороги выверены Playwright-замерами (монотонная лестница 6/9-11/12 вкладок, фидбек без кражи вкладок). При zoom ≠ 100% пороги сдвигаются плавно (measure-row берёт реальные ширины в рантайме), ломки нет.
- **Next iteration (iter 196):** по выбору юзера — cross-tab persistence /timeless-jewel (KI#184-1), уникальные плитки, либо реакция на in-game проверки.
