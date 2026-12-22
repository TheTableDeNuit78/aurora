import { normalizeDateLocale } from './date-format.util';

const countFormats = new Map<string, Intl.NumberFormat>();

function countFormat(locale: string): Intl.NumberFormat {
    let format = countFormats.get(locale);
    if (!format) {
        try {
            format = new Intl.NumberFormat(locale);
        } catch {
            // A language code Intl does not take: the grouping of English
            // rather than a dialog that throws.
            format = new Intl.NumberFormat('en');
        }
        countFormats.set(locale, format);
    }
    return format;
}

/**
 * A count in the app's language, its thousands grouped: « 106 174 films »,
 * « 26 704 jours », « 40,000 » in English.
 * Intl's French group separator is U+202F: 1.9 px at a 24 px value with
 * -0.48 px letter-spacing, so « 106 174 » read « 106174 » (seen in the exe,
 * 20 Nov 2026). A no-break space has the mock-up's gap and still never
 * splits the number.
 */
export function formatCount(
    count: number,
    language: string | null | undefined
): string {
    return countFormat(normalizeDateLocale(language))
        .format(count)
        .replace(/\u202f/gu, '\u00a0');
}
