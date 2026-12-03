/**
 * Public changelog entries for the /updates page (iter 184 — brief §6).
 *
 * USER-FACING CHANGELOG ONLY:
 * - Every entry describes a change that is actually SHIPPED in this build.
 * - No internal development notes (worklog.md / STATUS.md stay internal).
 * - Newest first (UpdatesPage renders the array as-is).
 * - Russian, concise, no PoE jargon beyond what users already see in the UI.
 *
 * When adding an entry: prepend it to UPDATES with today's date.
 */

export type UpdateType = 'fix' | 'feature' | 'data';

export interface UpdateEntry {
  /** ISO date (YYYY-MM-DD) of the release. */
  date: string;
  /** Change category — drives the badge color + label. */
  type: UpdateType;
  /** Short user-facing title (Russian). */
  title: string;
  /** User-facing description (Russian, 1–3 sentences). */
  description: string;
}

export const UPDATES: UpdateEntry[] = [
  {
    date: '2026-12-03',
    type: 'feature',
    title: 'Фильтр уровня путевых камней',
    description:
      'На странице «Путевые камни» появились селекты «Ур. от … до …» (T1–T16). Уровень ищется по названию предмета — «Путевой камень (Ур. 15)» — и сочетается с аффиксами, осквернением и делириумом. Выбор сохраняется в ссылке и профилях, как у остальных фильтров.',
  },
  {
    date: '2026-12-03',
    type: 'feature',
    title: 'Фильтр редкости путевых камней',
    description:
      'Переключатели «Обычный / Волшебный / Редкий» на странице путевых камней. Можно отметить несколько сразу — например, «Волшебный + Редкий» одним условием. Фильтр срабатывает только по строке «Редкость: …» предмета и не реагирует на моды про редких монстров.',
  },
  {
    date: '2026-12-03',
    type: 'fix',
    title: 'Плитки: «дополнительное случайное свойство»',
    description:
      'Игра склоняет этот мод по числу: «1 дополнительным случайным свойством» или «2 дополнительными случайными свойствами». Раньше регекс соответствовал только множественной форме и пропускал плитки с одним свойством. Теперь строка «случайн» находит обе формы.',
  },
  {
    date: '2026-12-03',
    type: 'fix',
    title: 'Восстановлено автообновление данных',
    description:
      'Еженедельное обновление данных с poe2db.tw аварийно завершалось с момента добавления страницы вневременных самоцветов — данные не обновлялись. Краш исправлен, расписание заработало снова.',
  },
  {
    date: '2026-12-03',
    type: 'data',
    title: 'Контроль свежести данных',
    description:
      'Каждый файл данных теперь помечается хешем страниц poe2db, из которых он собран. Команда etl:check-stale честно показывает для каждой категории: «актуально», «источник изменился» или «требуется пересборка».',
  },
];
