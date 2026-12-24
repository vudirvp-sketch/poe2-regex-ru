# Worklog

> Только последняя итерация подробно. Старые — одной строкой. Полная история — в git.

**iter 195:** Юзер-репорт WQHD/Zen: двухстрочные подписи вкладок («слово над словом», 1200–2099px → later 2200), порядок jewel → time-lost → timeless, иконка time-lost-jewel.png (SpecialRubyJewel), карточка вневременных на главной (10 категорий), чистка корня (README-ITER180/ITER181/fixes_iter193.patch/MANIFEST), SEO-фиксы (плитки/10 категорий), TopNav 8→11, nav-twoline-check.mjs.

---

Task ID: iter-195-fix-contacts
Agent: main
Task: Юзер-репорт сразу за iter 195: «куда пропали мои контакты дискорд? где указатель куда обращаться с багами и предложениями?» — регрессия iter 195: фидбек-блок шапки спрятан до ≥2400px ради двухстрочных вкладок, на 1024–2399px указатель исчез полностью.

Work Log:
- 0: **Диагноз.** Блок «Баги и идеи → Discord: woonderdad · GitHub» был в коде, но display:none до 2400px (CSS iter 195). На типичном десктопе (1024–2399px) контактов не было нигде: README/GitHub — не в приложении.
- 1: **Шапка — компакт-блок от 1700px.** Префикс «Баги и идеи → » вынесен в span.topnav-feedback-hint-prefix (скрыт 1700–2399px, показан ≥2400px) → компакт ~150px «Discord: woonderdad · GitHub ↗». Бюджет: ряд 1130 + бренд 135 + блок 150 + паддинги 32 ≈ 1450px < 1700px — вкладки не страдают (DOM-чек: 12 инлайн 1700–2560).
- 2: **SiteFooter (NEW src/ui/components/SiteFooter.tsx).** Строка «Данные с poe2db.tw · Не связано с Grinding Gear Games · Баги и идеи → Discord: woonderdad · GitHub ↗» под <main> в Layout — на каждой странице, все ширины, flex-none (~30px), роль contentinfo. CSS .site-footer (muted, border-top, wrap на мобильных).
- 3: **Контакты в «Ещё».** .topnav-more-contacts внизу дропдауна: «Баги и идеи → Discord: woonderdad» + GitHub-ссылка (external, _blank + noopener). Для <1700px, где шапка без блока (футер при этом постоянно прижат к низу вьюпорта — Layout flex-колонка с h-screen; строка в меню — для мгновенного доступа из шапки).
- 4: **Порог однострочности 2100 → 2200px.** С компакт-фидбеком на 2100px первый замер (до Noto-swap) съедал 12-ю вкладку (11 tabs @2100, гистерезис) — на 2200px запас ~130px, всё инлайн. Карта режимов: ≥2400 полный фидбек; ≥2200 одна строка + компакт; 1200–2199 две строки (фидбек от 1700); 1024–1199 иконки; <1024 плотный ряд + «Ещё». SiteFooter — всегда.
- 5: **Тесты.** TopNav.test.tsx 11→13 (+префикс-спан рендерится с «Баги и идеи», +контакты в «Ещё»: woonderdad + href/target GitHub). NEW tests/ui/SiteFooter.test.tsx (2). nav-twoline-check.mjs: фидбек-пороги (1700 компакт / 2400 полный), one-line ≥2200, границы 1699/1700/2199/2200, «фидбек не крадёт вкладки» в двухстрочном режиме. Счётчик тестов в проверках: 2760 → 2764.
- 6: **Валидация.** tsc -b 0; eslint 0; vitest **2764 passed | 5 skipped**; build + prerender 12 маршрутов; nav-twoline-check ALL PASSED (17 ширин); nav-verify ALL CHECKS PASSED; живой DOM: футер на /waystone (1440: h30, 375: h55), контакты в «Ещё» на 375px.

Stage Summary:
- **iter 195-fix завершён.** Указатель «куда обращаться с багами и идеями» снова виден: шапка (компакт ≥1700px, полный ≥2400px) + футер каждой страницы + меню «Ещё». Однострочные подписи сдвинуты на ≥2200px (гистерезис с фидбеком на борту). CI зелёный: tsc 0, eslint 0, 2764|5, 12 маршрутов.
- **Изменённые файлы:** MOD src/ui/layout/TopNav.tsx (префикс-спан + контакты в «Ещё»), src/ui/layout/Layout.tsx (+SiteFooter), src/index.css (компакт-фидбек 1700/2400, .site-footer, .topnav-more-contacts, one-line 2200), scripts/nav-twoline-check.mjs, tests/ui/TopNav.test.tsx, STATUS.md, worklog.md, updates.ts, AGENT_NAVIGATION.md; NEW src/ui/components/SiteFooter.tsx, tests/ui/SiteFooter.test.tsx.
- **Next:** по выбору юзера — cross-tab persistence /timeless-jewel (KI#184-1), уникальные плитки, либо реакция на in-game проверки.
