import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';

/** One day of the history, as the old Aurora titled it (`historique.md` § 0, point 6). */
export interface HistoryDay {
    /** The calendar day (`YYYY-M-D`, local time), or `undated`. */
    readonly key: string;
    /** « Aujourd’hui » and « Hier » are translated; `null` for the others. */
    readonly titleKey: string | null;
    /** The date in full words for the older days; `null` otherwise. */
    readonly title: string | null;
    readonly items: readonly UnifiedCollectionItem[];
}

export const HISTORY_TODAY_KEY = 'WORKSPACE.HISTORY.TODAY';
export const HISTORY_YESTERDAY_KEY = 'WORKSPACE.HISTORY.YESTERDAY';

const dayFormats = new Map<string, Intl.DateTimeFormat>();
const dayYearFormats = new Map<string, Intl.DateTimeFormat>();
const timeFormats = new Map<string, Intl.DateTimeFormat>();
const timeYearFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * Formatters are kept, one per language: building one per row costs about
 * fifty times more (the old app measured 41.6 ms against 0.8 ms for 1,000
 * rows, `historique-spec.ts`, D1220).
 */
function kept(
    cache: Map<string, Intl.DateTimeFormat>,
    language: string,
    options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
    let format = cache.get(language);
    if (!format) {
        format = new Intl.DateTimeFormat(language, options);
        cache.set(language, format);
    }
    return format;
}

function readDate(value: string | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date: Date): string {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * A date of another year says its year, one of this year does not (Hugo,
 * 8 Dec 2026 at 02:31: « ajoute l'année seulement quand ce n'est pas l'année
 * en cours »): « samedi 28 novembre » would otherwise name two days a year
 * apart alike.
 */
function otherYear(date: Date, now: Date): boolean {
    return date.getFullYear() !== now.getFullYear();
}

/**
 * « 5 nov., 19:26 » — « 14 déc. 2025, 20:41 » in another year: when the row
 * was opened, never how long it was watched.
 */
export function historyRowTime(
    viewedAt: string | undefined,
    language: string,
    now: Date = new Date()
): string {
    const date = readDate(viewedAt);
    if (!date) return '';
    return otherYear(date, now)
        ? kept(timeYearFormats, language, {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
          }).format(date)
        : kept(timeFormats, language, {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
          }).format(date);
}

/** « mardi 17 novembre » — « dimanche 14 décembre 2025 » in another year. */
function dayTitle(date: Date, language: string, now: Date): string {
    return otherYear(date, now)
        ? kept(dayYearFormats, language, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
          }).format(date)
        : kept(dayFormats, language, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
          }).format(date);
}

/**
 * The rows, day by day, in the order they come (the newest first, as
 * IPTVnator sorts its history). « Hier » is the day before on the calendar,
 * not 24 hours earlier (the old app's D879: after the change to summer time
 * the two differ for an hour).
 */
export function groupHistoryByDay(
    items: readonly UnifiedCollectionItem[],
    language: string,
    now: Date = new Date()
): HistoryDay[] {
    const today = dayKey(now);
    const yesterday = dayKey(
        new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    );
    const days = new Map<
        string,
        { date: Date | null; items: UnifiedCollectionItem[] }
    >();
    for (const item of items) {
        const date = readDate(item.viewedAt);
        const key = date ? dayKey(date) : 'undated';
        const day = days.get(key);
        if (day) {
            day.items.push(item);
        } else {
            days.set(key, { date, items: [item] });
        }
    }
    return [...days].map(([key, { date, items: rows }]) => ({
        key,
        titleKey:
            key === today
                ? HISTORY_TODAY_KEY
                : key === yesterday
                  ? HISTORY_YESTERDAY_KEY
                  : null,
        title:
            date && key !== today && key !== yesterday
                ? dayTitle(date, language, now)
                : null,
        items: rows,
    }));
}
