/**
 * Vendor property definitions with Russian regex strings.
 *
 * Extracted from VendorPage for shared access:
 * - VendorPage uses the array for chip rendering and regex compilation
 * - HomePage uses the count for the category card display
 *
 * iter 185: all patterns re-verified against a poe2db.tw corpus (25 item-class
 * pages, 6426 distinct RU modifier strings, fetched 2026-12-05) plus the
 * intercepted in-game item texts in регис/. 13 patterns were dead (zero matches
 * against real game text — invented word forms from an early draft) and are
 * fixed here; see the per-section comments for the exact game-line evidence.
 *
 * iter 186 (in-game feedback, 2026-12-05): two iter-185 regressions fixed.
 * 1. ITEM CLASS LINE IS NOT INDEXED by the in-game search (user-verified:
 *    «^посохи» and «^посох» both match nothing; «^30%…» works, so the anchor
 *    itself is fine — it is the CLASS text that is not searchable). What IS
 *    indexed is the BASE ITEM NAME block («Студёный посох», «Грубые поножи»).
 *    → class chips rebuilt from poe2db base-item names (singular word forms,
 *      multi-stem OR groups, 100% coverage of all 1060+ bases, checked
 *      2026-12-05). See the per-class comments for coverage notes.
 * 2. «+Ур. всех камней умений» + regexExclude ['чар', …] (the amulet-tab
 *    pattern) broke the UMBRELLA intent of the vendor chip: a +4 spells
 *    amulet («+4 к уровню всех камней умений чар») contains «чар» in its own
 *    mod line, so the item-wide "!чар" group excluded exactly the items the
 *    user wanted. The amulet tab uses excludes to separate sibling mod
 *    families; the vendor chip means "any +level-to-skills mod" — excludes
 *    removed, the chip now matches every «+N к уровню всех камней умений …».
 *
 * Regex style notes (mirrors the ETL-generated category tabs):
 * - Skill-level mods read «+N к уровню всех камней умений …» — dative «уровню»,
 *   subtype AFTER «умений» («умений чар», NOT «чар … умений»).
 * - Elemental spell levels read «умений чар огня/холода/молнии/хаоса» and
 *   «умений физических чар» — reverse word order vs the old invented forms.
 * - Class chips match BASE NAMES («жезл», «щит», «поножи»…), NOT class names.
 */

export interface VendorProperty {
  id: string;
  label: string;
  /** The regex string that matches this property in the RU game client */
  regex: string;
  /** Which group this property belongs to (for grouping in the UI) */
  group: string;
  /** Optional: requires a numeric input for threshold filtering */
  hasNumericInput?: boolean;
  /** Optional: for numeric inputs, the suffix to append after number regex */
  numericSuffix?: string;
  /** Optional: cross-family FP-prevention exclusion patterns (same semantics
   *  as GameToken.regexExclude — compiled to item-wide "!A|B" group in AND mode
   *  or "^(?!.*A)(?!.*B).*regex" in OR mode via the iter 49 compiler transform). */
  regexExclude?: string[];
}

export const VENDOR_PROPERTIES: VendorProperty[] = [
  // ─── Item property ───
  { id: 'atr-quality', label: 'Качество', regex: 'качеств', group: 'Свойства предмета' },
  { id: 'atr-sockets', label: 'Гнёзда', regex: 'гнёзд', group: 'Свойства предмета' },

  // ─── Speed ───
  // Real property line is «Скорость атаки: 1.60» / minion mods use instrumental
  // «скорости атаки» — substring covers both; 0 FP in the 6426-string corpus.
  { id: 'mod-attack-speed', label: 'Скорость атаки', regex: 'скорость атаки', group: 'Скорость' },
  // «сотворени» stem matches «скорости сотворения чар» mods AND the
  // «Скорость сотворения чар: 1.20» property. Known minion FP («Приспешники
  // имеют … атаки и сотворения чар») — same behavior as the amulet tab.
  { id: 'mod-cast-speed', label: 'Скорость сотворения', regex: 'сотворени', group: 'Скорость' },

  // ─── Movement speed (boot implicit thresholds) ───
  // Boot implicit is «30% повышение скорости передвижения» (no parens — the old
  // PoE1-style «30)%.*» matched nothing). ^-anchor pins to block start: minion
  // mods «Приспешники имеют 10%…» and range notation «(20—30)%…» do NOT match.
  // In-game verified by the user (2026-12-05): the ^-anchored form highlights.
  { id: '30ms', label: 'МС 30%', regex: '^30%.*передвижени', group: 'Скорость передвижения' },
  { id: '25ms', label: 'МС 25%', regex: '^25%.*передвижени', group: 'Скорость передвижения' },
  { id: '20ms', label: 'МС 20%', regex: '^20%.*передвижени', group: 'Скорость передвижения' },
  { id: '15ms', label: 'МС 15%', regex: '^15%.*передвижени', group: 'Скорость передвижения' },
  { id: '10ms', label: 'МС 10%', regex: '^10%.*передвижени', group: 'Скорость передвижения' },

  // ─── Resistances ───
  { id: 'res-fire', label: 'Сопр. огню', regex: 'огню', group: 'Сопротивления' },
  { id: 'res-cold', label: 'Сопр. холоду', regex: 'холоду', group: 'Сопротивления' },
  { id: 'res-lightning', label: 'Сопр. молниям', regex: 'молни', group: 'Сопротивления' },
  { id: 'res-chaos', label: 'Сопр. хаосу', regex: 'хаосу', group: 'Сопротивления' },

  // ─── Item modifiers ───
  // Elemental damage appears as the weapon property «Урон от огня: 15-25»
  // (nominative) AND as mods «…увеличение уронА от огня» / «Добавляет от X до Y
  // уронА от огня» (genitive). The bare dative tails («от огня» etc.) are unique
  // to damage context in the 6426-string corpus (0 FP) and cover BOTH forms —
  // a `.`-bridged «урон. от огня» would miss the nominative property (the dot
  // eats the space). Chaos uses the instrumental «хаосом» (≠ dative «хаосу»).
  { id: 'mod-physical', label: 'Физ. урон', regex: 'физическ', group: 'Модификаторы' },
  { id: 'mod-spellDamage', label: 'Урон от чар', regex: 'от чар', group: 'Модификаторы' },
  { id: 'mod-elemental', label: 'Стихийный урон', regex: 'стихийн', group: 'Модификаторы' },
  { id: 'mod-cold', label: 'Урон от холода', regex: 'от холода', group: 'Модификаторы' },
  { id: 'mod-fire', label: 'Урон от огня', regex: 'от огня', group: 'Модификаторы' },
  { id: 'mod-lightning', label: 'Урон от молний', regex: 'от молни', group: 'Модификаторы' },
  { id: 'mod-chaos', label: 'Урон хаосом', regex: 'хаосом', group: 'Модификаторы' },
  { id: 'mod-spirit', label: '+Дух', regex: 'дух', group: 'Модификаторы' },
  { id: 'mod-rarity', label: 'Редкость предм.', regex: 'редкость', group: 'Модификаторы' },
  { id: 'mod-max-life', label: 'Макс. здоровье', regex: 'максимум. здоровья', group: 'Модификаторы' },
  { id: 'mod-max-mana', label: 'Макс. мана', regex: 'максимум. маны', group: 'Модификаторы' },

  // ─── Item modifiers (skill) ───
  // The game text is «+N к уровню всех камней умений …» (dative «уровню», NOT
  // nominative «уровень»; «чар» comes AFTER «умений», not before). Verified
  // against the poe2db corpus (25 categories, 6426 strings): 0 FP.
  //
  // iter 186: NO regexExclude on the umbrella chip. The iter-185 exclude tails
  // (copied from the amulet tab) excluded items whose own mod line contains
  // «чар»/«Приспеш»/… — e.g. a +4 spells amulet was NOT highlighted (user
  // report). The vendor chip means "any +level-to-skills mod", so it matches
  // every «+N к уровню всех камней умений …» including all subtypes.
  { id: 'mod-skill', label: '+Ур. всех камней умений (любых)', regex: 'к уровню всех камней умений', group: 'Умения' },
  { id: 'mod-skill-minion', label: '+Ур. умений приспеш.', regex: 'умений приспешников', group: 'Умения' },
  { id: 'mod-skill-melee', label: '+Ур. умений ближ. боя', regex: 'умений ближнего боя', group: 'Умения' },
  // 'к уровню.*' bridge keeps this a spell-LEVEL pattern (plain «умений чар»
  // would also match «увеличение области действия умений чар»).
  { id: 'mod-skill-spell', label: '+Ур. умений чар', regex: 'к уровню.*умений чар', group: 'Умения' },
  // Elemental spell levels: the game says «умений чар огня» (NOT «огненных чар»).
  { id: 'mod-skill-fire', label: '+Ур. чар огня', regex: 'умений чар огня', group: 'Умения' },
  { id: 'mod-skill-cold', label: '+Ур. чар холода', regex: 'умений чар холода', group: 'Умения' },
  { id: 'mod-skill-lightning', label: '+Ур. чар молнии', regex: 'умений чар молнии', group: 'Умения' },
  { id: 'mod-skill-chaos', label: '+Ур. чар хаоса', regex: 'умений чар хаоса', group: 'Умения' },
  { id: 'mod-skill-physical', label: '+Ур. физ. чар', regex: 'умений физических чар', group: 'Умения' },
  { id: 'mod-skill-projectile', label: '+Ур. умений снарядов', regex: 'умений снарядов', group: 'Умения' },

  // ─── Item modifiers (attributes) ───
  // 'к силе' matches only «+N к силе» attribute mods (and compound «к силе
  // и/или…» — strength is present, which is correct). Bare 'силе' matched
  // «усиление эффекта…» (29 corpus FPs).
  { id: 'mod-str', label: 'Сила', regex: 'к силе', group: 'Характеристики' },
  { id: 'mod-int', label: 'Интеллект', regex: 'к интеллекту', group: 'Характеристики' },
  { id: 'mod-dex', label: 'Ловкость', regex: 'к ловкости', group: 'Характеристики' },

  // ─── Item level ───
  // iter 189: the two numeric chips «Ур. предмета ≥N» / «Треб. уровень ≥N»
  // were REMOVED and replaced by the shared item-level «Предмет» block in the
  // control panel (ItemParamsControl + useItemLevelFilters — see
  // src/ui/components/item-level-conditions.ts). Reasons:
  //  1. «Треб. уровень» was a DEAD pattern — it matched «требуемый уровень»,
  //     a phrase the RU client never renders; the actual game line is
  //     «Требуется: Уровень N» (user's Ctrl+C capture, upload/«Класс предмета
  //     Пояса.txt»). The new block uses the correct suffix.
  //  2. Two same-purpose UIs (chips in the flow + nothing in the panel) vs one
  //     standardized panel block on every jewellery tab — the block is easier
  //     to spot and supports a max bound (chips were min-only).
  // The 'Уровень' GROUP_ORDER entry is kept — groupFamiliesByGroup only emits
  // groups that exist, so it silently disappears from the chip flow.

  // ─── Item rarity ───
  { id: 'itemtype-rare', label: 'Редкий', regex: 'редк', group: 'Редкость предмета' },
  { id: 'itemtype-magic', label: 'Волшебный', regex: 'волшебн', group: 'Редкость предмета' },
  { id: 'itemtype-normal', label: 'Обычный', regex: 'обычн', group: 'Редкость предмета' },

  // ═══════════════════════════════════════════════════════════════════════
  // ITEM CLASS CHIPS (iter 186 rebuild)
  //
  // IN-GAME VERIFIED (user, 2026-12-05): the CLASS line («Посохи») is NOT
  // indexed by the game search — only the BASE NAME block is («Студёный
  // посох», «Грубые поножи»). All chips below are multi-stem OR groups over
  // poe2db base-item names (fetched 2026-12-05), 100% coverage of every base
  // of the class (incl. runed «Руннокованый…» variants — same word stems).
  // Known acceptable cross-hits are documented per chip.
  // ═══════════════════════════════════════════════════════════════════════

  // ─── Item class — Jewellery ───
  // Амулеты: 22 bases «…амулет» + «Цепочка истины» (0 FP, 0 cross-hits).
  { id: 'type-amulet', label: 'Амулеты', regex: 'амулет|цепочка', group: 'Класс — Украшения' },
  // Кольца: 27 bases. Cross-hits (accepted): «Обруч с чётками» (шлем),
  // «Доспех/Покров с кольцами», «Кистень/Баклер с кольцами».
  { id: 'type-rings', label: 'Кольца', regex: 'кольц|печатка|обруч', group: 'Класс — Украшения' },
  // Пояса: 16 bases «…пояс / …ремень» (0 FP, 0 cross-hits).
  { id: 'type-belts', label: 'Пояса', regex: 'пояс|ремень', group: 'Класс — Украшения' },

  // ─── Item class — 1H weapons ───
  // Жезлы: 15 bases «…жезл» + «Руническая вилка» (0 FP).
  { id: 'type-wands', label: 'Жезлы', regex: 'жезл|вилка', group: 'Класс — Оружие 1H' },
  // Кинжалы: 14 bases. 'нож' also hits boots «…поножи» (18 bases) — accepted
  // substring limit (no \b in PoE2); exact dagger bases are fully covered.
  { id: 'type-daggers', label: 'Кинжалы',
    regex: 'кинжал|нож|кортик|дага|чинкуэд|крис|стекл|пробиватель|бесплотный клинок',
    group: 'Класс — Оружие 1H' },
  // 1H Мечи: 15 bases. Cross-hit: «Бесплотный клинок» is a dagger base (also
  // covered by the dagger chip — PoE2 shares «клинок» naming across classes).
  { id: 'type-1h-swords', label: '1H Мечи',
    regex: 'короткий меч|широкий меч|меч командира|скимитар|хопеш|фальшион|мессер|сабля|клинок',
    group: 'Класс — Оружие 1H' },
  // 1H Топоры: 13 bases. 'топор' also hits 2H axe bases and vice versa —
  // 1H/2H axes share the word; specific stems (тесак/секач/чекан… ) separate.
  { id: 'type-1h-axes', label: '1H Топоры',
    regex: 'топор|секач|тесак|чекан|древотёс|рассекатель', group: 'Класс — Оружие 1H' },
  // 1H Булавы: 27 bases. 'молот'/'булав'/'палиц' shared with 2H maces —
  // specific stems (дубинк/молоток/шестопёр/клевец/кирк…) are 1H-only.
  { id: 'type-1h-maces', label: '1H Булавы',
    regex: 'булав|дубинк|молот|палиц|шестопёр|клевец|кирк|молоток|моргенштерн',
    group: 'Класс — Оружие 1H' },
  // Скипетры: 14 bases «…скипетр» (0 FP, 0 cross-hits).
  { id: 'type-sceptres', label: 'Скипетры', regex: 'скипетр', group: 'Класс — Оружие 1H' },
  // Кистени: 13 bases (0 FP; «молотило» also in 2H maces chip — same word).
  { id: 'type-flails', label: 'Кистени', regex: 'кистень|гасило|молотило', group: 'Класс — Оружие 1H' },

  // ─── Item class — 2H weapons ───
  // Луки: 27 bases «…лук». FP: «урон умениями лука» mods (9) — thematic, accepted.
  { id: 'type-bows', label: 'Луки', regex: 'лук', group: 'Класс — Оружие 2H' },
  // Посохи: 17 bases «…посох». regexExclude «боевой посох» keeps the sibling
  // class disjoint (item-wide exclude is correct here: the excluded text can
  // only appear in the base-name block of ANOTHER item class).
  { id: 'type-staves', label: 'Посохи', regex: 'посох',
    regexExclude: ['боевой посох', 'боевые посохи'], group: 'Класс — Оружие 2H' },
  // 2H Мечи: 14 bases («Клинок энергии» is a shared name with 1H — poe2db lists
  // it in both classes).
  { id: 'type-2h-swords', label: '2H Мечи',
    regex: 'длинный меч|большой меч|тяжёлый меч|клеймор|фламберг|эспадон|клинок энергии',
    group: 'Класс — Оружие 2H' },
  // 2H Топоры: 13 bases. 'топор' shared with 1H axes (see above).
  { id: 'type-2h-axes', label: '2H Топоры',
    regex: 'топор|алебард|глеви|бердыш|секир|рубило', group: 'Класс — Оружие 2H' },
  // 2H Булавы: 27 bases. Shared stems with 1H maces (see above); 2H-specific:
  // дубин/кувалд/чекан.
  { id: 'type-2h-maces', label: '2H Булавы',
    regex: 'булав|дубин|молот|палиц|кувалд|чекан', group: 'Класс — Оружие 2H' },
  // Боевые посохи: 27 bases «…боевой посох» (0 FP, 0 cross-hits).
  { id: 'type-q-staves', label: 'Боевые посохи', regex: 'боевой посох|боевые посохи', group: 'Класс — Оружие 2H' },
  // Копья: 28 bases «…копьё» (0 FP; 'копь' never occurs in mod text).
  { id: 'type-spears', label: 'Копья', regex: 'копь', group: 'Класс — Оружие 2H' },
  // Самострелы: 28 bases. FP: «перезарядка самострела» mods (2) — thematic.
  { id: 'type-crossbow', label: 'Самострелы', regex: 'самострел|пушка|руна подрыва', group: 'Класс — Оружие 2H' },
  // Талисманы: 25 bases «…талисман» (0 FP, 0 cross-hits).
  { id: 'type-talisman', label: 'Талисманы', regex: 'талисман', group: 'Класс — Оружие 2H' },

  // ─── Item class — equipment ───
  // Шлемы: 116 bases — шлем/капюшон/шляпа/корона/маска/венок/венец/обруч/
  // тиара/треуголка/голова/лик. Cross-hits: «Золотой обруч» (кольцо) — accepted.
  { id: 'type-helm', label: 'Шлемы',
    regex: 'шлем|капюшон|шляп|корон|маск|венок|венец|обруч|тиара|треуголк|голова|золотой лик|великолепный лик',
    group: 'Класс — Экипировка' },
  // Перчатки: 93 bases — рукавицы/наручи/перчатки/манжеты/обмотки/браслеты.
  // Cross-hit: «Сандалии с обмотками» (сапоги) — accepted.
  { id: 'type-gloves', label: 'Перчатки',
    regex: 'рукавиц|наруч|перчатк|манжет|обмотк|браслет|кулак|катл|колр', group: 'Класс — Экипировка' },
  // Сапоги: 91 base — поножи/сапоги/сандалии/тапочки/сабатоны/ботинки/ботфорты/
  // калиги/набедренники (0 cross-hits after the dagger-'нож' note above).
  { id: 'type-boots', label: 'Сапоги',
    regex: 'понож|сапог|сандали|тапочк|сабатон|ботинк|ботфорт|калиги|набедренник',
    group: 'Класс — Экипировка' },
  // Нательные доспехи: 153 bases. '^наряд' is anchored — a bare 'наряд' would
  // hit «…скорости сНАРЯДов» mods (33 FP); all «Наряд …» bases start the block.
  // FP: 5 thematic mods («…брони от надетого нательного доспеха») — accepted.
  { id: 'type-body', label: 'Нательные доспехи',
    regex: 'доспех|жилет|платье|облачени|куртк|одеяни|одежд|плащ|накидк|кожанк|нагрудник|безрукавк|кирас|кольчуг|броня|мант|туник|рубах|ряс|дублет|латы|^наряд|костюм|покров|байдан|камзол|узор',
    group: 'Класс — Экипировка' },

  // ─── Item class — offhand ───
  // Колчаны: 11 bases «…колчан». FP: «бонусов от надетого колчана» mod (1).
  { id: 'type-quiver', label: 'Колчаны', regex: 'колчан', group: 'Класс — Оффхэнд' },
  // Фокусы: 24 bases «…фокус» + «Ядро душ …» (0 FP).
  { id: 'type-foci', label: 'Фокусы', regex: 'фокус|ядро душ', group: 'Класс — Оффхэнд' },
  // Щиты: 70 bases. NOT 'щит' — it hits «энергетического щита» mods (75 FP!).
  // Real shield bases are ростовой щит/гербовый щит/тарджет + a few uniques.
  // Cross-hits: «Копьё/Лук защитника» (защитник stem) — accepted.
  { id: 'type-shields', label: 'Щиты',
    regex: 'тарджет|ростовой|гербовый|^золотой щит|пламя|крепость|защитник|озорство',
    group: 'Класс — Оффхэнд' },
  // Баклеры: 22 bases «…баклер» (0 FP, 0 cross-hits).
  { id: 'type-bucklers', label: 'Баклеры', regex: 'баклер', group: 'Класс — Оффхэнд' },
];
