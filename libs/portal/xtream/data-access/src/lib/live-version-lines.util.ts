import { isLiveSectionTitle } from './live-section-titles.util';
import {
    liveGuideIdOf,
    liveTwinKeyOf,
    liveVersionMarksOf,
    liveVersionNameOf,
    type LiveVersionRow,
} from './live-twin-channels.util';

/**
 * Idea 44 (Hugo, 23 Dec 2026 at 00:13: « les 62 idees »; IDEES-DEC-2026.md:
 * « CANAL+ » once, not a line each for HD, FHD, 4K and HEVC): Direct shows one
 * line per channel and per country, and a small menu on it changes the
 * version. On Hugo's account (a copy of his base, 23 Dec 2026): 1 325 « FR »
 * lines become 930, 20 716 in all become 19 036.
 *
 * Two rows are one channel when their names are, the country before and the
 * quality after left out (`liveVersionName`), in the same country. A name
 * without a country goes by its category instead: two « RTL » of two countries
 * never join. The hour stays: « TF1 +1 » is another channel. Rows of one very
 * same name join as they did (idea 3), wherever they are.
 */
export interface LiveLineRow extends LiveVersionRow {
    readonly category_id?: string | number | null;
}

const channelKeys = new WeakMap<object, string>();
/**
 * One string per channel, its hash worked out as it is read ahead
 * (`readChannelNamesAhead`): « Tout » paid 5 ms for it on the click.
 */
const knownKeys = new Map<string, string>();

/** What the versions of one channel share; '' for a section title, no name. */
export function liveChannelKey(row: LiveLineRow): string {
    let key = channelKeys.get(row);
    if (key === undefined) {
        const { country, channel } = liveVersionNameOf(row);
        key =
            !channel || isLiveSectionTitle(row)
                ? ''
                : `${country || `#${row.category_id ?? ''}`}|${channel}`;
        const known = knownKeys.get(key);
        if (known === undefined) knownKeys.set(key, key);
        else key = known;
        channelKeys.set(row, key);
    }
    return key;
}

/** A list's channels, in its order: what `liveLines` picks each line from. */
interface LiveChannels<T> {
    /** Each channel's first row. */
    readonly firsts: readonly T[];
    /** The channels with several rows, by their place in `firsts`. */
    readonly several: ReadonlyMap<number, readonly T[]>;
    /** Each channel's place, by `liveChannelKey`. */
    readonly places: ReadonlyMap<string, number>;
    /** The rows whose name says no country, by key, read when asked. */
    readonly loose: () => ReadonlyMap<string, readonly T[]>;
}

/** Each list's channels, read once: « Tout » and the header share theirs. */
const channelsOfList = new WeakMap<object, LiveChannels<LiveLineRow>>();

function byChannelKey<T extends LiveLineRow>(
    rows: readonly T[]
): Map<string, T[]> {
    const channels = new Map<string, T[]>();
    for (const row of rows) {
        const key = liveChannelKey(row);
        const own = channels.get(key);
        if (own) own.push(row);
        else if (key) channels.set(key, [row]);
    }
    return channels;
}

function liveChannels<T extends LiveLineRow>(
    rows: readonly T[]
): LiveChannels<T> {
    const known = channelsOfList.get(rows);
    if (known) return known as LiveChannels<T>;
    const firsts: T[] = [];
    const several = new Map<number, T[]>();
    const places = new Map<string, number>();
    // A name with a country is in its key: only the others are looked up by
    // name too (one very same name joins wherever it is filed).
    const placesByName = new Map<string, number>();
    const loose: T[] = [];
    for (const row of rows) {
        const key = liveChannelKey(row);
        const isLoose = !key || key.startsWith('#');
        const name = isLoose ? liveTwinKeyOf(row) : '';
        if (isLoose) loose.push(row);
        let place =
            (name ? placesByName.get(name) : undefined) ??
            (key ? places.get(key) : undefined);
        if (place === undefined) {
            place = firsts.push(row) - 1;
        } else {
            const own = several.get(place);
            if (own) own.push(row);
            else several.set(place, [firsts[place], row]);
        }
        if (name) placesByName.set(name, place);
        if (key && !places.has(key)) places.set(key, place);
    }
    let looseByKey: Map<string, T[]> | undefined;
    const channels = {
        firsts,
        several,
        places,
        loose: () => (looseByKey ??= byChannelKey(loose)),
    };
    channelsOfList.set(rows, channels);
    return channels;
}

/** What decides which version of a channel its line shows. */
export interface LiveLineWishes<T> {
    /** The stream open in Direct. */
    readonly open: number | null;
    /** The version chosen in the menu, by `liveChannelKey`. */
    readonly chosen: ReadonlyMap<string, T>;
    /** The streams with a star. */
    readonly starred: ReadonlySet<number>;
}

const isHevc = (marks: readonly string[]) => marks.includes('HEVC');
const has = (marks: readonly string[], ...some: string[]) =>
    some.some((mark) => marks.includes(mark));

/**
 * The version shown before any choice: FHD, HD, no quality said, 4K, HEVC,
 * SD. Never simply the provider's first: it is often the HEVC one (84 « FR »
 * channels), which not every player decodes.
 */
function defaultRank(row: LiveLineRow): number {
    const marks = liveVersionMarksOf(row);
    if (isHevc(marks)) return 4;
    if (has(marks, '4K', '8K', 'UHD', 'HDR', 'RAW')) return 3;
    if (has(marks, 'SD', 'LQ')) return 5;
    if (has(marks, 'FHD')) return 0;
    return has(marks, 'HD') ? 1 : 2;
}

/** `rows`: a channel's, in the list. */
function shownVersion<T extends LiveLineRow>(
    rows: readonly T[],
    { open, chosen, starred }: LiveLineWishes<T>,
    elsewhere: boolean
): T {
    const playing =
        open === null ? undefined : rows.find((row) => row.xtream_id === open);
    if (playing) return playing;
    const wanted = chosen.size
        ? chosen.get(liveChannelKey(rows[0]))
        : undefined;
    if (wanted) {
        // It plays, filed in another category, maybe under a name this list
        // has too: its line stays the one that plays.
        if (elsewhere && wanted.xtream_id === open) return wanted;
        const name = liveTwinKeyOf(wanted);
        const here = rows.find((row) => liveTwinKeyOf(row) === name);
        if (here || elsewhere) return here ?? wanted;
    }
    const star = starred.size
        ? rows.find((row) => starred.has(row.xtream_id))
        : undefined;
    if (star) return star;
    return rows.reduce((best, row) =>
        defaultRank(row) < defaultRank(best) ? row : best
    );
}

/**
 * One line per channel, at the place of its first row: the version open, the
 * one chosen, the one with a star, or `defaultRank`'s. `elsewhere`: the
 * version chosen shows even when the list lacks it (it is filed in another
 * category) — under a search, which shows what it found, for these channels
 * only (`liveChannelKey`). Nothing to join: the same array back.
 */
export function liveLines<T extends LiveLineRow>(
    rows: readonly T[],
    wishes: LiveLineWishes<T>,
    elsewhere: true | ReadonlySet<string>
): readonly T[] {
    const { firsts, several, places } = liveChannels(rows);
    const lines = [...firsts];
    for (const [place, versions] of several) {
        lines[place] = shownVersion(
            versions,
            wishes,
            elsewhere === true || elsewhere.has(liveChannelKey(versions[0]))
        );
    }
    // The list has a single version of it, another may have been chosen.
    for (const key of elsewhere === true ? wishes.chosen.keys() : elsewhere) {
        const place = places.get(key);
        if (place !== undefined && !several.has(place))
            lines[place] = shownVersion([firsts[place]], wishes, true);
    }
    return sameLiveLines(rows, lines) ? rows : lines;
}

/** The very same rows, in the same order: nothing on screen has to move. */
export function sameLiveLines<T>(
    left: readonly T[],
    right: readonly T[]
): boolean {
    return (
        left === right ||
        (left.length === right.length &&
            left.every((row, index) => row === right[index]))
    );
}

/** How many lines each category shows, a channel once. */
export function liveLineCounts(
    rows: readonly LiveLineRow[]
): Map<number, number> {
    const seen = new Map<number, Set<string>>();
    const counts = new Map<number, number>();
    for (const row of rows) {
        const category = Number(row.category_id);
        if (Number.isNaN(category)) continue;
        const key = liveChannelKey(row) || ` ${liveTwinKeyOf(row)}`;
        if (key !== ' ') {
            let keys = seen.get(category);
            if (!keys) seen.set(category, (keys = new Set()));
            if (keys.has(key)) continue;
            keys.add(key);
        }
        counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return counts;
}

/**
 * The rows of one channel (`liveChannelKey`), in the list's order. Read from
 * what `liveLines` worked out for the same list, a channel at a time: a tile
 * asks for its own only, a table of them all cost « Tout » 8 ms on Hugo's.
 */
export function liveChannelRows<T extends LiveLineRow>(
    rows: readonly T[],
    key: string
): readonly T[] {
    const { firsts, several, places, loose } = liveChannels(rows);
    // One same name joins two categories: these are told apart by their key.
    if (key.startsWith('#')) return loose().get(key) ?? [];
    const place = places.get(key);
    if (place === undefined) return [];
    return several.get(place) ?? [firsts[place]];
}

/** The versions of one channel: its rows, one per name. */
export function liveChannelVersions<T extends LiveLineRow>(
    rows: readonly T[],
    key: string
): readonly T[] {
    const own = liveChannelRows(rows, key);
    return own.length < 2
        ? own
        : own.filter(
              (row, index) =>
                  own.findIndex(
                      (other) => liveTwinKeyOf(other) === liveTwinKeyOf(row)
                  ) === index
          );
}

/** One line of the menu. */
export interface LiveVersionOption<T> {
    readonly row: T;
    /** « FHD », « 4K HDR »; '' when the provider says no quality. */
    readonly quality: string;
    /** The provider's name, when two versions say the same quality. */
    readonly name: string | null;
}

/** The best picture first; at the same picture, HEVC after. */
function menuRank(marks: readonly string[]): number {
    const picture = has(marks, '8K')
        ? 0
        : has(marks, '4K', 'UHD')
          ? 1
          : has(marks, 'FHD')
            ? 2
            : has(marks, 'HD')
              ? 3
              : has(marks, 'SD', 'LQ')
                ? 5
                : 4;
    return picture + (isHevc(marks) ? 0.5 : 0);
}

/** « FHD » for a channel's name; '' when it says no quality. */
export function liveVersionQuality(row: LiveLineRow): string {
    return liveVersionMarksOf(row).join(' ');
}

/** The menu of a channel: its versions, the best picture first. */
export function liveVersionOptions<T extends LiveLineRow>(
    versions: readonly T[],
    shownName: (row: T) => string
): readonly LiveVersionOption<T>[] {
    const rows = versions
        .map((row) => ({ row, marks: liveVersionMarksOf(row) }))
        .sort((a, b) => menuRank(a.marks) - menuRank(b.marks));
    const times = new Map<string, number>();
    for (const { marks } of rows) {
        const quality = marks.join(' ');
        times.set(quality, (times.get(quality) ?? 0) + 1);
    }
    return rows.map(({ row, marks }) => {
        const quality = marks.join(' ');
        const alone = times.get(quality) === 1;
        return { row, quality, name: alone ? null : shownName(row) };
    });
}

/**
 * The row whose guide a channel lends its versions: its first with one. For
 * 53 « FR » channels of Hugo's, the FHD version has no guide while a sister
 * has (175 in all): one line would have lost its programme.
 */
export const liveGuideLender = <T extends LiveLineRow>(
    rows: readonly T[],
    key: string
): T | null => liveChannelRows(rows, key).find(liveGuideIdOf) ?? null;
