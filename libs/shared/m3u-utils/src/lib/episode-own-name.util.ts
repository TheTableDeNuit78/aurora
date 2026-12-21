import { splitCountryPrefix } from './strip-country-prefix.util';

/** What may follow the series' name inside an episode's title. */
const AFTER_SERIES_NAME = /^\s*[-–—:|·.]\s*/;
/**
 * A space alone after the series' name, when an episode code follows it: the
 * providers' commonest form, « Breaking Bad S01E02 ». Never before a word:
 * « Lost » must not bite « Lost in Space ».
 */
const SPACE_BEFORE_EPISODE_CODE =
    /^\s+(?=(?:S\d{1,3} ?)?E\d{1,4}(?=$|[\s\-–—:|.·]))/i;
/** « (2016) », « [US] » at the end of a series' name. */
const TRAILING_PRECISION = /\s*[([][^)\]]*[)\]]\s*$/;
/** An episode code at the head of a name — « S01E02 », « S1 E2 », « E02 » — and what follows it. */
const LEADING_EPISODE_CODE =
    /^(?:S(\d{1,3}) ?)?E(\d{1,4})(?=$|[\s\-–—:|.·])(?:\s*[-–—:|.·]\s*|\s*)/i;

/**
 * An episode's own name, as written beside its number: without the series'
 * name at its head, nor the code that only repeats that number — « NF - Lost
 * in Space - S01E02 - Diamonds » → « Diamonds »; '' when nothing is left
 * (the caller then writes « Épisode 2 »). The old Aurora's D821, after
 * Apple's video style guide: « Don't include the series name or season name
 * in an episode title ». A code naming another episode stays; a title that
 * is only the series' name keeps it, for want of anything else.
 */
export function episodeOwnName(
    title: string | null | undefined,
    seriesTitle: string | null | undefined,
    seasonNumber: number | string | null | undefined,
    episodeNumber: number | string | null | undefined
): string {
    const rest = withoutSeriesName(
        collapse(title ?? ''),
        collapse(seriesTitle ?? '')
    );
    const code = LEADING_EPISODE_CODE.exec(rest);
    const sameEpisode =
        !!code &&
        (code[1] === undefined || Number(code[1]) === asNumber(seasonNumber)) &&
        Number(code[2]) === asNumber(episodeNumber);
    return sameEpisode ? rest.slice(code[0].length).trim() : rest;
}

/** A missing number matches no code: `Number(null)` would read 0, « S00 ». */
function asNumber(value: number | string | null | undefined): number {
    return value === null || value === undefined || value === ''
        ? Number.NaN
        : Number(value);
}

/**
 * The episode's title without the series' name at its head, under each of
 * its forms (as written, without the provider's « FR - », without « (2016) »),
 * the longest first; a title that is only the name keeps it.
 */
function withoutSeriesName(episode: string, series: string): string {
    if (!series) {
        return episode;
    }
    // No `flatMap`: the web app compiles against the ES2018 library.
    const named = splitCountryPrefix(series).name;
    const forms = [
        ...new Set<string>([
            series,
            series.replace(TRAILING_PRECISION, '').trim(),
            named,
            named.replace(TRAILING_PRECISION, '').trim(),
        ]),
    ]
        .filter((form) => form.length > 0)
        .sort((a, b) => b.length - a.length);
    for (const head of new Set([episode, splitCountryPrefix(episode).name])) {
        for (const form of forms) {
            if (!sameText(head.slice(0, form.length), form)) continue;
            const after = head.slice(form.length);
            const separator =
                AFTER_SERIES_NAME.exec(after) ??
                SPACE_BEFORE_EPISODE_CODE.exec(after);
            const rest = separator
                ? after.slice(separator[0].length).trim()
                : '';
            if (rest) return rest;
        }
    }
    return episode;
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function sameText(a: string, b: string): boolean {
    return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
