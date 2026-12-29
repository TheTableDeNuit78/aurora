const DAY_MS = 24 * 60 * 60 * 1000;

/** How the day of an announced episode is said. */
export type NextEpisodeDay =
    { kind: 'today' } | { kind: 'tomorrow' } | { kind: 'on'; date: string };

/**
 * « aujourd'hui », « demain », « jeudi 26 nov. » within the week, « 21 déc. »
 * further on, with its year when it is not this one (the old Aurora's
 * `jourLisible`, `tes-series.ts:14-34`).
 */
export function nextEpisodeDay(
    date: string,
    today: string,
    locale: string
): NextEpisodeDay {
    const day = parseDay(date);
    const now = parseDay(today);
    const ahead = Math.round((day.getTime() - now.getTime()) / DAY_MS);
    if (ahead <= 0) return { kind: 'today' };
    if (ahead === 1) return { kind: 'tomorrow' };
    const options: Intl.DateTimeFormatOptions =
        ahead < 7
            ? { weekday: 'long', day: 'numeric', month: 'short' }
            : {
                  day: 'numeric',
                  month: 'short',
                  ...(day.getFullYear() !== now.getFullYear()
                      ? { year: 'numeric' as const }
                      : {}),
              };
    return {
        kind: 'on',
        date: new Intl.DateTimeFormat(locale, options).format(day),
    };
}

function parseDay(value: string): Date {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
}
