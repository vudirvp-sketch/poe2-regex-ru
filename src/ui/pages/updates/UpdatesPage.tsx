/**
 * UpdatesPage — public changelog (iter 184 — brief §6).
 *
 * Simple static page (no data fetching, no CategoryLayout — it is not a
 * category). Lists UPDATES entries newest-first with date, type badge and a
 * user-facing description. Content source: src/data/updates.ts (user-facing
 * summaries only — internal worklog/STATUS stay out).
 *
 * Route integrations (all updated in the same iteration):
 * - src/App.tsx — /updates route (lazy chunk).
 * - src/ui/layout/nav-items.ts — shared nav (desktop + mobile via TopNav).
 * - scripts/prerender.ts + scripts/prerender-full.ts — route lists.
 * - public/sitemap.xml + .github/workflows/deploy.yml (IndexNow urlList).
 */
import { t } from '@shared/i18n';
import { UPDATES } from '@data/updates';
import type { UpdateType } from '@data/updates';

const TYPE_BADGE_STYLES: Record<UpdateType, string> = {
  fix: 'bg-raised border-accent-emerald text-accent-emerald',
  feature: 'bg-raised border-accent-blue text-accent-blue',
  data: 'bg-raised border-accent-amber text-accent-amber',
};

const TYPE_LABEL_KEYS: Record<UpdateType, string> = {
  fix: 'updates.type_fix',
  feature: 'updates.type_feature',
  data: 'updates.type_data',
};

/** ISO YYYY-MM-DD → «03.12.2026» (Russian day.month.year). */
function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}

export function UpdatesPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-center gap-3">
        <img
          src={`${import.meta.env.BASE_URL}icons/updates.png`}
          alt=""
          width={32}
          height={32}
          className="object-contain"
        />
        <div>
          <h1 className="poe-panel-header--inline text-2xl font-bold" style={{ color: 'var(--poe-gold)' }}>
            {t('updates.title')}
          </h1>
          <p className="text-sm text-muted">{t('updates.subtitle')}</p>
        </div>
      </div>

      <ol className="flex flex-col gap-3" aria-label={t('updates.list_aria')}>
        {UPDATES.map(entry => (
          <li
            key={`${entry.date}-${entry.title}`}
            className="rounded-lg border border-edge-panel bg-surface p-4"
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <time dateTime={entry.date} className="text-xs text-dim">
                {formatDate(entry.date)}
              </time>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${TYPE_BADGE_STYLES[entry.type]}`}
              >
                {t(TYPE_LABEL_KEYS[entry.type])}
              </span>
            </div>
            <h2 className="mb-1 text-base font-semibold text-bright">{entry.title}</h2>
            <p className="text-sm leading-relaxed text-muted">{entry.description}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
