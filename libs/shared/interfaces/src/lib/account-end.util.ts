const SECONDS_PER_DAY = 86_400;

/**
 * Aurora warns this many days before an account's subscription ends: the mark
 * on the Comptes page's timeline, and the strip on the home page — one number,
 * so that the page never promises a warning the app does not give.
 */
export const ACCOUNT_WARNING_DAYS = 7;

/** Days left, a started day counting whole; 0 or less: the subscription is over. */
export function accountDaysLeft(
    expiresAtSeconds: number,
    nowMs: number
): number {
    return Math.ceil((expiresAtSeconds - nowMs / 1000) / SECONDS_PER_DAY);
}

/**
 * « 1er février 2027 » in French (the first of the month is « 1er »),
 * « February 1, 2027 » in English; `withYear` false: « 2 novembre ».
 */
export function accountDate(
    date: Date,
    language: string,
    withYear = true
): string {
    const text = new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'long',
        ...(withYear ? { year: 'numeric' } : {}),
    }).format(date);
    return language.startsWith('fr') ? text.replace(/^1 /u, '1er ') : text;
}
