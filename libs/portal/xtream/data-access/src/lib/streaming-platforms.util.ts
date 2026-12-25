import { signal } from '@angular/core';
import { isLiveSectionTitle } from './live-section-titles.util';
import { liveChannelKey, type LiveLineRow } from './live-version-lines.util';

/**
 * Direct's streaming-platform categories go to the bottom (C84 A, Hugo,
 * 19 Nov 2026 at 17:41: « tout les trucs avec netflix ou il y en a 20 disney
 * ect vont tout en bas » ; 17:50: « C84 A »).
 *
 * A category is a platform's when its name says Netflix, Disney+, Amazon Prime
 * or Prime Video, Max or HBO, Hulu, Peacock, Paramount+, Starz, Discovery+ or
 * Apple TV. Only the category's name counts: a TV channel called « HBO » or
 * « Cinemax » in a country's category stays where it is. Checked on Hugo's
 * account: 21 of its 365 live categories, 725 channels, none taken wrongly
 * (`notes/mesures-hooks/c84-regle.cjs`, same expression).
 *
 * Then the 4K and the multiplied channels (1-m, Hugo, 27 Nov 2026 at 02:38:
 * « tous les chaînes où vous multipliez genre Disney, où il y a 40 chaînes,
 * tous les trucs 4K, tous les trucs multipliés […] vont tout en bas » ; 02:39:
 * « Disney, c'était qu'un exemple »): no list of names, two rules measured on
 * a copy of his account (`notes/fenetre-1-26nov/1-m/`) — the first 80
 * channels of « Tout » were all 4K.
 */
const STREAMING_PLATFORM =
    /netflix|disney\s*(?:\+|plus)|amazon\s*prime|prime\s*video|\bhbo\b|\bmax\b|\bhulu\b|\bpeacock\b|paramount\s*(?:\+|plus)|\bstarz|discovery\s*(?:\+|plus)|apple\s*tv/i;

/** 4K, 8K or UHD as a word of its own (« 4K UHD », « TF1 UHD/4K », « ᵁᴴᴰ »). */
const ULTRA_HD = /(?<![\p{L}\p{N}])(?:4k|8k|uhd)(?![\p{L}\p{N}])|ᵁᴴᴰ|⁴ᴷ|⁸ᴷ/iu;

/**
 * The fewest numbers a run of channels needs to count as multiplied
 * (« DISNEY+ 1 » … « DISNEY+ 66 », « SKY SPORT+ 1 » … « 40 »). On Hugo's
 * account 10 takes 99 runs and leaves the TV families (« France 2 » to
 * « France 5 », « RMC Sport 1 » to « 4 », « beIN SPORTS 1 » to « 9 »,
 * « L'ÉQUIPE LIVE 1 » to « 9 ») — `notes/fenetre-1-26nov/1-m/banc.mjs`.
 */
export const MULTIPLIED_CHANNEL_RUN = 10;

export function isStreamingPlatformCategoryName(
    name: string | null | undefined
): boolean {
    return !!name && STREAMING_PLATFORM.test(name);
}

/** A name that says 4K, 8K or UHD. */
export function isUltraHdName(name: string | null | undefined): boolean {
    return !!name && ULTRA_HD.test(name);
}

/** A live category that goes down in Direct: a platform's, or a 4K one. */
export function isSunkLiveCategoryName(
    name: string | null | undefined
): boolean {
    return isStreamingPlatformCategoryName(name) || isUltraHdName(name);
}

/**
 * The same items, those `isPlatform` picks after all the others; each side
 * keeps its order. The same array when nothing moves.
 */
export function sinkStreamingPlatforms<T>(
    items: readonly T[],
    isPlatform: (item: T) => boolean
): readonly T[] {
    const others: T[] = [];
    const platforms: T[] = [];
    for (const item of items) {
        (isPlatform(item) ? platforms : others).push(item);
    }
    return platforms.length === 0 || others.length === 0
        ? items
        : [...others, ...platforms];
}

// The country tag in front (« FR| », capitals only), then in one pass the
// bracketed notes and the quality words.
const COUNTRY_PREFIX = /^\s*[A-Z]{2,4}\s*[|:]\s*/u;
const NOT_OF_THE_RUN =
    /[[(][^\])]*[\])]|(?<![\p{L}\p{N}])(?:fhd|hd|sd|uhd|4k|8k|hevc|h\.?265|50\s*fps|60\s*fps|raw|vip|backup)(?![\p{L}\p{N}])|ᴴᴰ|ᶠᴴᴰ|ᵁᴴᴰ|⁴ᴷ|⁸ᴷ/giu;
const SPACES = /\s+/gu;
const HAS_DIGIT = /\d/;
// What a quality word leaves in front: « 8K - BEIN SPORTS 1 » and « |4K| SKY
// PRIMAFILA 1 » are runs of « bein sports » and « sky primafila ».
const LEADING_MARKS = /^[^\p{L}\p{N}]+/u;
// 1 to 3 digits, leading zeros included (« EVENTS | 01 », « FOX SPORTS 501 »):
// a year (« 2021 ») or a counter (« 000001 ») is no channel's number.
const TRAILING_NUMBER = /^(.*?\D)\s*(\d{1,3})$/u;

// The last words that can follow a run's number: « … 12 FHD », « … 1 (D) »,
// « … 3 50 FPS ». Any other last word leaves the name without one.
const TAIL_WORDS = new Set([
    'fhd',
    'hd',
    'sd',
    'uhd',
    '4k',
    '8k',
    'hevc',
    'h265',
    'h.265',
    'fps',
    '50fps',
    '60fps',
    'raw',
    'vip',
    'backup',
]);
const TAIL_MARKS = /ᴴᴰ|ᶠᴴᴰ|ᵁᴴᴰ|⁴ᴷ|⁸ᴷ/u;

/** The spaces `\s` and `String.prototype.trim` know. */
function isSpace(code: number): boolean {
    return (
        code === 32 ||
        (code >= 9 && code <= 13) ||
        code === 160 ||
        code === 0x1680 ||
        (code >= 0x2000 && code <= 0x200a) ||
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x202f ||
        code === 0x205f ||
        code === 0x3000 ||
        code === 0xfeff
    );
}

/**
 * Where a text ends once its last spaces are cut: `trimEnd()` without it,
 * which the app's build does not know (its `lib` stops at ES2018).
 */
function endWithoutSpaces(text: string): number {
    let end = text.length;
    while (end > 0 && isSpace(text.charCodeAt(end - 1))) end--;
    return end;
}

/**
 * Whether a name can end with a run's number, read from its end without an
 * expression: a digit, a bracket, or a quality word last. Most names end
 * otherwise (« FR - TF1 HEVC » does not: « HEVC » can follow a number).
 */
function mayEndWithNumber(name: string): boolean {
    const end = endWithoutSpaces(name);
    if (end === 0) return false;
    const last = name.charCodeAt(end - 1);
    if ((last >= 48 && last <= 57) || last === 41 || last === 93) return true;
    let start = end;
    while (start > 0 && !isSpace(name.charCodeAt(start - 1))) start--;
    const word = name.slice(start, end);
    return TAIL_WORDS.has(word.toLowerCase()) || TAIL_MARKS.test(word);
}

/**
 * A channel's run and number: its name without the country tag (« FR| »),
 * the bracketed notes and the quality words, then split before its last
 * number — « FR| DISNEY+ 12 FHD » is number 12 of « disney+ ». Null without
 * a number of 1 to 3 digits at the end.
 */
export function multipliedChannelKey(
    name: string
): { readonly run: string; readonly number: number } | null {
    // Half the names of Hugo's account have no digit at all, and most of the
    // others end with a word no number comes before: no run to read.
    if (!HAS_DIGIT.test(name) || !mayEndWithNumber(name)) return null;
    const cut = name.replace(COUNTRY_PREFIX, '').replace(NOT_OF_THE_RUN, ' ');
    const bare = cut.slice(0, endWithoutSpaces(cut));
    const match = TRAILING_NUMBER.exec(bare);
    if (!match) return null;
    // The spaces are tidied in the run alone, once its number is found.
    const run = match[1]
        .replace(SPACES, ' ')
        .replace(LEADING_MARKS, '')
        .trim()
        .toLowerCase();
    return run ? { run, number: Number(match[2]) } : null;
}

/**
 * A run, shared by all its names: the distinct numbers one call has seen of
 * it (`stamp` names the call), counted without a map — most runs have one
 * number, and the others get 1 024 bits, kept from call to call.
 */
interface RunRecord {
    stamp: number;
    count: number;
    first: number;
    marks: Uint32Array | null;
}

/** What a channel's name says, read once: 4K or not, its run and number. */
interface NameVerdict {
    readonly ultraHd: boolean;
    readonly run: RunRecord | null;
    readonly number: number;
}

// The same names come back at each call (the grid, the list, the zapping and
// the Guide sort the same channels): each name is read once. Emptied, with
// the runs, past a size no account reaches, so it never grows without end.
const VERDICTS = new Map<string, NameVerdict>();
const RUNS = new Map<string, RunRecord>();
const VERDICTS_LIMIT = 200_000;
let callStamp = 0;
// Most names have neither: one verdict for all of them, not one object each.
const PLAIN: NameVerdict = { ultraHd: false, run: null, number: 0 };
const ULTRA_HD_ONLY: NameVerdict = { ultraHd: true, run: null, number: 0 };
// Without a digit and without « UHD », a name is neither 4K nor numbered:
// half the names of Hugo's account, known without the cache.
const MAY_SAY_SOMETHING = /[0-9⁴⁸ᵁ]|uhd/i;

function verdictOf(name: string): NameVerdict {
    if (!MAY_SAY_SOMETHING.test(name)) return PLAIN;
    let verdict = VERDICTS.get(name);
    if (verdict === undefined) {
        const ultraHd = isUltraHdName(name);
        const key = multipliedChannelKey(name);
        if (!key) {
            verdict = ultraHd ? ULTRA_HD_ONLY : PLAIN;
        } else {
            let run = RUNS.get(key.run);
            if (!run) {
                run = { stamp: 0, count: 0, first: 0, marks: null };
                RUNS.set(key.run, run);
            }
            verdict = { ultraHd, run, number: key.number };
        }
        VERDICTS.set(name, verdict);
    }
    return verdict;
}

function countNumber(run: RunRecord, number: number, stamp: number): void {
    if (run.stamp !== stamp) {
        run.stamp = stamp;
        run.count = 1;
        run.first = number;
        return;
    }
    if (run.count === 1) {
        if (number === run.first) return;
        const marks = (run.marks ??= new Uint32Array(32));
        marks.fill(0);
        marks[run.first >>> 5] |= 1 << (run.first & 31);
        marks[number >>> 5] |= 1 << (number & 31);
        run.count = 2;
        return;
    }
    const marks = run.marks as Uint32Array;
    const bit = 1 << (number & 31);
    if ((marks[number >>> 5] & bit) === 0) {
        marks[number >>> 5] |= bit;
        run.count++;
    }
}

type ChannelLike = {
    readonly category_id?: unknown;
    readonly title?: unknown;
    readonly name?: unknown;
};

/**
 * The live channels of « Tout » with those of the platforms' and the 4K
 * categories last, then the 4K channels and the multiplied ones (each side in
 * the order of the sort the user chose). Inside one category nothing moves.
 */
export function sinkStreamingPlatformChannels<T extends ChannelLike>(
    channels: readonly T[],
    categories: readonly {
        readonly category_name?: string;
        readonly name?: string;
        readonly category_id?: string | number;
        readonly id?: string | number;
    }[]
): readonly T[] {
    const sunkIds = new Set(
        categories
            .filter((category) =>
                isSunkLiveCategoryName(category.category_name ?? category.name)
            )
            .map((category) => Number(category.category_id ?? category.id))
    );
    if (!spansCategories(channels)) {
        // One category: all of it goes down or none of it, so nothing moves.
        return channels;
    }

    const verdicts = countedVerdicts(channels);

    const others: T[] = [];
    const sunk: T[] = [];
    for (let index = 0; index < channels.length; index++) {
        const channel = channels[index];
        const down =
            nameGoesDown(verdicts[index]) ||
            sunkIds.has(Number(channel.category_id));
        (down ? sunk : others).push(channel);
    }
    return sunk.length === 0 || others.length === 0
        ? channels
        : [...others, ...sunk];
}

/**
 * Each channel's verdict, its run's distinct numbers counted over all of
 * `channels` under a new stamp: read them before the next call counts.
 */
function countedVerdicts(channels: readonly ChannelLike[]): NameVerdict[] {
    if (VERDICTS.size >= VERDICTS_LIMIT) {
        // Before the call, never inside it: a run then has one record.
        VERDICTS.clear();
        RUNS.clear();
    }
    const stamp = ++callStamp;
    const verdicts = new Array<NameVerdict>(channels.length);
    for (let index = 0; index < channels.length; index++) {
        const channel = channels[index];
        const verdict = verdictOf(String(channel.title || channel.name || ''));
        verdicts[index] = verdict;
        if (verdict.run !== null)
            countNumber(verdict.run, verdict.number, stamp);
    }
    return verdicts;
}

/** What its name alone sends down: 4K, or one of a multiplied run. */
function nameGoesDown(verdict: NameVerdict): boolean {
    return (
        verdict.ultraHd ||
        (verdict.run !== null && verdict.run.count >= MULTIPLIED_CHANNEL_RUN)
    );
}

/**
 * The share of a category's channels going down in « Tout » from which the
 * category goes down in Direct's column too, with the 4K ones (C155 b2, Hugo,
 * 27 Nov 2026 at 12:45: « Le choix 155 10 etb2 »). On a copy of his account:
 * 44 categories, the pay-per-view ones of DAZN and Viaplay among them
 * (`notes/fenetre-1-26nov/1-m/categories-descendues.txt`).
 */
export const MOSTLY_SUNK_SHARE = 0.8;

const NO_CATEGORY: ReadonlySet<number> = new Set<number>();
const MOSTLY_SUNK = new WeakMap<object, ReadonlySet<number>>();

/**
 * The live categories at least `MOSTLY_SUNK_SHARE` of whose channels go down
 * in « Tout » by their name (4K, or a multiplied run counted over all of
 * `channels`, as « Tout » counts it). Worked out once per channel list: the
 * names' reading ahead does it in an idle moment (`readChannelNamesAhead`).
 */
export function mostlySunkLiveCategoryIds(
    channels: readonly ChannelLike[]
): ReadonlySet<number> {
    if (channels.length === 0) return NO_CATEGORY;
    let ids = MOSTLY_SUNK.get(channels);
    if (ids === undefined) {
        ids = countMostlySunk(channels);
        MOSTLY_SUNK.set(channels, ids);
    }
    return ids;
}

function countMostlySunk(
    channels: readonly ChannelLike[]
): ReadonlySet<number> {
    const verdicts = countedVerdicts(channels);
    const totals = new Map<number, number>();
    const downs = new Map<number, number>();
    for (let index = 0; index < channels.length; index++) {
        const id = Number(channels[index].category_id);
        if (Number.isNaN(id)) continue;
        totals.set(id, (totals.get(id) ?? 0) + 1);
        if (nameGoesDown(verdicts[index]))
            downs.set(id, (downs.get(id) ?? 0) + 1);
    }
    const ids = new Set<number>();
    for (const [id, total] of totals) {
        if ((downs.get(id) ?? 0) >= total * MOSTLY_SUNK_SHARE) ids.add(id);
    }
    return ids.size === 0 ? NO_CATEGORY : ids;
}

interface IdleTime {
    timeRemaining(): number;
}
type RequestIdle = (run: (idle: IdleTime) => void) => number;

/** The idle moment being spent (measure only). */
let f6Moment: IdleTime | null = null;

/** The browser's idle moments; without them (Safari, jest) a short slice. */
export function whenIdle(run: (idle: IdleTime) => void): void {
    const requestIdle = (globalThis as { requestIdleCallback?: RequestIdle })
        .requestIdleCallback;
    if (requestIdle) {
        const host = globalThis as {
            localStorage?: Storage;
            scheduler?: {
                postTask?(
                    task: () => void,
                    options: { priority: 'background' }
                ): Promise<unknown>;
            };
            __f6tri?: { debut(): void; fin(since: number): void };
        };
        const [most, relay] = (
            host.localStorage?.getItem('f6-tranche') ?? ''
        ).split(' ');
        const slice = (idle: IdleTime): void => {
            const start = performance.now();
            const end = most ? start + Number(most) : Infinity;
            f6Moment = relay ? idle : null;
            host.__f6tri?.debut();
            try {
                run({
                    timeRemaining: () =>
                        Math.min(idle.timeRemaining(), end - performance.now()),
                });
            } finally {
                f6Moment = null;
                host.__f6tri?.fin(start);
            }
        };
        const spent = f6Moment;
        if (spent && spent.timeRemaining() > 2 && host.scheduler?.postTask) {
            void host.scheduler.postTask(() => slice(spent), {
                priority: 'background',
            });
        } else {
            requestIdle(slice);
        }
        return;
    }
    setTimeout(() => {
        const end = performance.now() + 4;
        run({ timeRemaining: () => end - performance.now() });
    }, 0);
}

// Small enough that a slice never runs long past its idle moment.
const AHEAD_SLICE = 250;
let aheadList = 0;
/** The lists read to their end, and the signal that one more is. */
const READ_AHEAD = new WeakSet<object>();
const readAheadLists = signal(0);

/** Whether every name of `channels` was read in the idle moments (a signal). */
export function channelNamesAreRead(channels: readonly ChannelLike[]): boolean {
    readAheadLists();
    return READ_AHEAD.has(channels);
}

/**
 * Reads the channels' names before « Tout » needs them, 250 at a time in the
 * idle moments, so its first sort only counts (1-m: 24-29 ms for Hugo's
 * 21 735 channels read then, 7 ms read ahead). A newer list stops an older
 * one's reading; nothing changes but when the reading happens.
 */
export function readChannelNamesAhead(channels: readonly ChannelLike[]): void {
    const list = ++aheadList;
    let index = 0;
    const slice = (idle: IdleTime): void => {
        if (list !== aheadList) return;
        if (VERDICTS.size >= VERDICTS_LIMIT) {
            VERDICTS.clear();
            RUNS.clear();
        }
        do {
            const end = Math.min(index + AHEAD_SLICE, channels.length);
            for (; index < end; index++) {
                const channel = channels[index];
                verdictOf(String(channel.title || channel.name || ''));
                // What each category counts (5-DIRECT-F5), and « Tout » with
                // a channel's versions on one line (idea 44): without reading
                // 21 000 names on the click.
                const row = channel as LiveLineRow;
                if (!isLiveSectionTitle(row)) liveChannelKey(row);
            }
        } while (index < channels.length && idle.timeRemaining() > 2);
        if (index < channels.length) whenIdle(slice);
        // All read: Direct's column then finds its mostly sunk categories
        // counted (C155 b2), in an idle moment of their own.
        else
            whenIdle(() => {
                if (list !== aheadList) return;
                mostlySunkLiveCategoryIds(channels);
                READ_AHEAD.add(channels);
                readAheadLists.update((lists) => lists + 1);
            });
    };
    if (channels.length > 0) whenIdle(slice);
}

/** How many names are read and kept: the lock of « Tout »'s speed (1-m). */
export function channelNamesRead(): number {
    return VERDICTS.size;
}

function spansCategories(channels: readonly ChannelLike[]): boolean {
    if (channels.length < 2) return false;
    const first = Number(channels[0].category_id);
    for (const channel of channels) {
        const id = Number(channel.category_id);
        if (id !== first && !(Number.isNaN(id) && Number.isNaN(first))) {
            return true;
        }
    }
    return false;
}
