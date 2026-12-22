import {
    channelNameWithoutFrames,
    classifyTitleLanguage,
    foldSearchText,
} from '@iptvnator/shared/interfaces';
import { isLiveSectionTitle } from './live-section-titles.util';

/**
 * Idea 3 (Hugo, 22 Nov 2026 at 14:56, « jaccepte tout ca sauf la 28 »;
 * `CHOISIES.md:14-17`; the old Direct's D303): a provider sends some channels
 * twice or more under the same name, its backup streams for one channel —
 * 608 names, 1 263 rows, 655 of them too many, on Hugo's account (measured
 * on 22 Nov 2026, `doublons-direct.cjs`), never twice the same stream id.
 * Direct shows each such channel once, and its stream that stops hands over
 * to a twin.
 *
 * The key is the name itself, case-folded, spaces closed up: the only sure
 * sign of one channel. Not `duplicateTitleKey`, which drops the year, the
 * quality and the language: it would join « CANAL+ HD » and « CANAL+ 4K »,
 * two channels. Accents stay (`foldSearchText` keeps them), as the provider
 * writes a channel's backup the same way. The name is read without its
 * frames, as the tile writes it (idea 7): « CAFR - LCN HD ◉ » and « CAFR - LCN
 * HD » are one channel — 8 such pairs on Hugo's account.
 */
export function liveTwinKey(name: string | null | undefined): string {
    return foldSearchText(channelNameWithoutFrames(String(name ?? '')))
        .replace(/\s+/gu, ' ')
        .trim();
}

/** A Direct row, as the store and the layout carry it. */
export interface LiveTwinRow {
    readonly title?: string | null;
    readonly name?: string | null;
}

/** Each row's key, read once: the store keeps its row objects. */
const keys = new WeakMap<object, string>();

function keyOf(row: LiveTwinRow): string {
    let key = keys.get(row);
    if (key === undefined) {
        key = liveTwinKey(row.title ?? row.name);
        keys.set(row, key);
    }
    return key;
}

/** The names seen in `scope`, a set made on its first row. */
function seenIn(byScope: Map<string, Set<string>>, scope: string): Set<string> {
    let seen = byScope.get(scope);
    if (!seen) byScope.set(scope, (seen = new Set()));
    return seen;
}

/**
 * Each channel once: its first row in the list's order is kept — the sort
 * shown decides which stream plays first —, its twins leave the list. A row
 * without a name stays: nothing tells two nameless rows are one channel.
 * `scopeOf` groups within each scope only (a category, for its count), one
 * set of names per scope: joining scope and name into one key made a new
 * string per row, 11 ms against 3.6 on Hugo's 21 735 channels (the whole
 * list: 1.7 ms; `notes/fenetre-4-travail/jumelles/mesure-cle.mjs`).
 * Nothing grouped: the same array back.
 */
export function groupLiveTwins<T extends LiveTwinRow>(
    rows: readonly T[],
    scopeOf?: (row: T) => string
): readonly T[] {
    const all = new Set<string>();
    const byScope = new Map<string, Set<string>>();
    let kept: T[] | null = null;
    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const name = keyOf(row);
        const seen = !name
            ? null
            : scopeOf
              ? seenIn(byScope, scopeOf(row))
              : all;
        if (seen?.has(name)) {
            kept ??= rows.slice(0, index);
            continue;
        }
        seen?.add(name);
        kept?.push(row);
    }
    return kept ?? rows;
}

/** A Direct row as its versions read it: its name, its stream, its guide. */
export interface LiveVersionRow extends LiveTwinRow {
    readonly xtream_id: number;
    readonly epg_channel_id?: string | null;
    readonly tv_archive?: unknown;
}

/** A channel's name brought back to the channel itself. */
export interface LiveVersionName {
    /** Its country prefix, folded (« fr », « be », « cafr »); '' without one. */
    readonly country: string;
    /** Its name without the country nor the quality; '' for no name. */
    readonly channel: string;
}

// « |4K| TF1 HDR/UHD/4K »: a quality written before the name, in bars.
const LEADING_QUALITY = /^\|\s*(?:4k|8k|uhd|fhd|hd|sd|hdr|hevc)\s*\|\s*/u;
// « FR - », « |FR| », « CAFR: », « LUX| »: letters only, so « TF1 - » is none.
// The separator class starts with the bar: Tailwind reads this file (its
// content globs take every .ts of libs/) and took the class that started with
// the dash and the colon for an arbitrary property, written « -: | » into the
// built CSS (« Expected identifier but found "-" », 3R-BUILD-CSS-TIRET-779).
const COUNTRY = /^\|?\s*(\p{L}{2,4})\s*\|?\s*[|:-]\s*/u;
// What the end of a name says of the picture, not of the channel; « +1 »
// (another hour) is a channel of its own and stays.
const QUALITY =
    /(?:\s|\/)+(?:hd|fhd|uhd|sd|4k|8k|hevc|h\.?265|hdr|raw|lq|hq|50fps|60fps)\+?$/u;
const HEVC = /(?:^|[\s/|])(?:hevc|h\.?265)(?=$|[\s/|+])/u;

const versionNames = new WeakMap<object, LiveVersionName>();

/**
 * C235 b (Hugo, 30 Nov 2026 at 17:59 and 18:07): the versions of one channel
 * are its rows under one name once the country before it and the quality
 * after it are left out — « FR - FRANCE 2 FHD ◉ », « FR - FRANCE 2 HEVC »
 * and « BE - FRANCE 2 HD » are France 2. On Hugo's account (30 Nov 2026, a
 * copy of his base read only): 2 177 names with two versions or more, his
 * 1 389 « FR » channels 935 once brought back. The country is kept apart:
 * one name is not always one channel (« LUX - RTL » and « DE - RTL »).
 */
export function liveVersionName(
    name: string | null | undefined
): LiveVersionName {
    let text = liveTwinKey(name);
    text = text.replace(LEADING_QUALITY, '');
    const country = COUNTRY.exec(text);
    if (country) text = text.slice(country[0].length);
    text = text.replace(LEADING_QUALITY, '');
    let before: string;
    do {
        before = text;
        text = text.replace(QUALITY, '').trim();
    } while (text !== before);
    return { country: country?.[1] ?? '', channel: text };
}

function versionNameOf(row: LiveVersionRow): LiveVersionName {
    let name = versionNames.get(row);
    if (!name) {
        name = liveVersionName(row.title ?? row.name);
        versionNames.set(row, name);
    }
    return name;
}

/** Whether a name says its stream is HEVC (H.265), which not every player decodes. */
export function isHevcName(name: string | null | undefined): boolean {
    return HEVC.test(liveTwinKey(name));
}

/**
 * A list's channels read once, for every question after: each channel's rows
 * by its name brought back (`liveVersionName`), each row by its stream id as
 * text (the tiles' ids; its first row), France's rows by their guide (C330
 * b). Section titles (idea 7) are none.
 */
export interface LiveVersionIndex<T extends LiveVersionRow> {
    readonly byChannel: ReadonlyMap<string, readonly T[]>;
    readonly byId: ReadonlyMap<string, T>;
    readonly frenchByGuide: ReadonlyMap<string, readonly T[]>;
}

const FRANCE = 'fr';

const guideOf = (row: LiveVersionRow) =>
    String(row.epg_channel_id ?? '')
        .trim()
        .toLowerCase();

/** Pushes `row` on the list `map` keeps for `key`. */
function file<K, T>(map: Map<K, T[]>, key: K, row: T): void {
    const rows = map.get(key);
    if (rows) rows.push(row);
    else map.set(key, [row]);
}

/**
 * One pass over the list, each row's name read once (kept by row). Build it
 * when the list changes, not at each verdict.
 */
export function indexLiveVersions<T extends LiveVersionRow>(
    rows: readonly T[]
): LiveVersionIndex<T> {
    const byChannel = new Map<string, T[]>();
    const byId = new Map<string, T>();
    const frenchByGuide = new Map<string, T[]>();
    for (const row of rows) {
        if (isLiveSectionTitle(row)) continue;
        const id = String(row.xtream_id);
        if (!byId.has(id)) byId.set(id, row);
        const { channel, country } = versionNameOf(row);
        if (!channel) continue;
        file(byChannel, channel, row);
        const guide = country === FRANCE ? guideOf(row) : '';
        if (guide) file(frenchByGuide, guide, row);
    }
    return { byChannel, byId, frenchByGuide };
}

/** A channel's other versions, each stream once, never its own. */
export interface LiveVersions<T> {
    /** Same name, same country: the same channel — they stand in silently. */
    readonly sameCountry: readonly T[];
    /**
     * C330 b: for a channel of a French-speaking country other than France,
     * France's rows on its own guide — the same channel too: they stand in
     * silently, after its own country's. Empty for any other channel.
     */
    readonly frenchOnGuide: readonly T[];
    /**
     * Same name, another country: maybe another channel (C236 a: offered,
     * never played in its place). Those on the channel's own guide — the
     * same programmes — come first.
     */
    readonly otherCountries: readonly T[];
}

// « +1 », « + 2 » at the end of a name brought back: another hour.
const HOUR_SHIFT = /\+\s*\d+$/u;
const hourShiftOf = (name: LiveVersionName) =>
    (HOUR_SHIFT.exec(name.channel)?.[0] ?? '').replace(/\s+/gu, '');
// « CINÉ+ CLUB » and « CINE+ CLUB », as the provider writes either.
const withoutAccents = (text: string) =>
    text.normalize('NFD').replace(/\p{M}/gu, '');

/**
 * C330 b (Hugo, 3 Dec 2026 at 20:06: « B »): a channel of a French-speaking
 * country other than France — as the app reads its name's country (« BE - »,
 * « CAFR - »; « CA - » is English) — and France's rows on its own guide are
 * one channel: the same programmes, in French. Under any name, as the
 * provider renames (« BE - CINE+ CLUB HD » is on the guide of « FR - CINE+
 * FESTIVAL »), its own name first; never another hour (« FR - TÉLÉTOON +1
 * HEVC » is on the guide of « BE - TELETOON+ HD »). On Hugo's account (a
 * copy of his base, 3 Dec 2026): 33 guides, 34 channels, that one +1. Never
 * the other way: France's channel keeps C236 a. `seen` gets the rows taken.
 */
function frenchOnGuideOf<T extends LiveVersionRow>(
    channel: T,
    name: LiveVersionName,
    index: LiveVersionIndex<T>,
    seen: Set<number>
): T[] {
    const guide = guideOf(channel);
    if (
        !guide ||
        !name.country ||
        name.country === FRANCE ||
        classifyTitleLanguage(channel.title ?? channel.name) !== 'french-tagged'
    )
        return [];
    const hour = hourShiftOf(name);
    const own = withoutAccents(name.channel);
    const sameName: T[] = [];
    const renamed: T[] = [];
    for (const row of index.frenchByGuide.get(guide) ?? []) {
        const rowName = versionNameOf(row);
        if (seen.has(row.xtream_id) || hourShiftOf(rowName) !== hour) continue;
        seen.add(row.xtream_id);
        if (withoutAccents(rowName.channel) === own) sameName.push(row);
        else renamed.push(row);
    }
    return [...sameName, ...renamed];
}

export function liveVersionsOf<T extends LiveVersionRow>(
    channel: T,
    index: LiveVersionIndex<T>
): LiveVersions<T> {
    const name = versionNameOf(channel);
    const isChannel = !!name.channel && !isLiveSectionTitle(channel);
    const rows = isChannel ? (index.byChannel.get(name.channel) ?? []) : [];
    const seen = new Set<number>([channel.xtream_id]);
    const frenchOnGuide = isChannel
        ? frenchOnGuideOf(channel, name, index, seen)
        : [];
    const sameCountry: T[] = [];
    const sameGuide: T[] = [];
    const elsewhere: T[] = [];
    const guide = guideOf(channel);
    for (const row of rows) {
        if (seen.has(row.xtream_id)) continue;
        seen.add(row.xtream_id);
        if (versionNameOf(row).country === name.country) sameCountry.push(row);
        else if (guide && guideOf(row) === guide) sameGuide.push(row);
        else elsewhere.push(row);
    }
    return {
        sameCountry,
        frenchOnGuide,
        otherCountries: [...sameGuide, ...elsewhere],
    };
}

/**
 * C236 a (Hugo, 30 Nov 2026 at 18:12): the version of the same channel, in
 * the same country, that plays — the first in the list's order —, then (C330
 * b) France's on its guide for a French-speaking country's channel; or null.
 * `works` says which rows play (not muted, and answered of late).
 */
export function liveWorkingVersion<T extends LiveVersionRow>(
    channel: T,
    index: LiveVersionIndex<T>,
    works: (row: T) => boolean
): T | null {
    const { sameCountry, frenchOnGuide } = liveVersionsOf(channel, index);
    return sameCountry.find(works) ?? frenchOnGuide.find(works) ?? null;
}

/**
 * C236 a: the muted channels that keep their ⚠ — the others have a version
 * in their own country that plays, which a click starts in their place.
 * `muted` holds stream ids as text, as the tiles read them; only they are
 * looked at, so it can run at each verdict. Nothing left out: the same set
 * back.
 */
export function liveMutedStillShown<T extends LiveVersionRow>(
    muted: ReadonlySet<string> | null,
    index: LiveVersionIndex<T>,
    works: (row: T) => boolean
): ReadonlySet<string> | null {
    if (!muted || muted.size === 0) return muted;
    let shown: Set<string> | null = null;
    for (const id of muted) {
        const row = index.byId.get(id);
        if (row && liveWorkingVersion(row, index, works)) {
            shown ??= new Set(muted);
            shown.delete(id);
        }
    }
    return shown ?? muted;
}

/** A tile's key, as `groupLiveTwins` reads it: its name, else its own stream. */
function tileKeyOf(row: LiveVersionRow): string | number {
    return keyOf(row) || row.xtream_id;
}

/**
 * Each tile of `tiles` (« Tout », one per name as `groupLiveTwins` makes
 * it), by its name, to the stream id it shows: its first row.
 */
export function liveTileFaces(
    tiles: readonly LiveVersionRow[]
): ReadonlyMap<string | number, string> {
    const faces = new Map<string | number, string>();
    for (const row of tiles) {
        const key = tileKeyOf(row);
        if (!faces.has(key)) faces.set(key, String(row.xtream_id));
    }
    return faces;
}

/** Each stream id's first place in `rows`, as text. */
export function liveListOrder(
    rows: readonly LiveVersionRow[]
): ReadonlyMap<string, number> {
    const order = new Map<string, number>();
    rows.forEach((row, index) => {
        const id = String(row.xtream_id);
        if (!order.has(id)) order.set(id, index);
    });
    return order;
}

/** The id `order` puts first among `face` and `versions`. */
function firstIn(
    order: ReadonlyMap<string, number>,
    face: string | undefined,
    versions: readonly string[]
): string | undefined {
    let first = face;
    let at = face === undefined ? Infinity : (order.get(face) ?? Infinity);
    for (const id of versions) {
        const place = order.get(id) ?? Infinity;
        if (place < at) {
            first = id;
            at = place;
        }
    }
    return first;
}

/** The tiles drawn with a ⚠ and their muted versions. */
export interface LiveMutedTiles {
    /** How many tiles show a ⚠: the switch's (N). */
    readonly count: number;
    /** Every muted version of those tiles, by stream id: what it hides. */
    readonly ids: ReadonlySet<number>;
}

/**
 * C336 a (Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les ⚠ vus »;
 * 3R-MASQUER-N-EXE): the tiles the grid draws with a ⚠ — read, as it
 * reads it, on the version each tile shows (`faces`, « Tout »'s) — and all
 * their muted versions, so the switch hides such a tile whole. A muted
 * version its tile does not show (its twin shows, without ⚠) is neither
 * counted nor hidden. `shown`: the ⚠ (`liveMutedStillShown`); `muted`:
 * every muted stream; `account`: the account's channels by id, where each
 * muted one is found — before they are read, each ⚠ counts as its own
 * tile. `order`: while the switch hides, the account's order
 * (`liveListOrder`), as « Tout » no longer holds the versions it hid: a
 * tile shows the first of its own, the sort keeping the provider's order
 * between the versions of one name; null while it is off.
 */
export function liveMutedTiles<T extends LiveVersionRow>(
    shown: ReadonlySet<string> | null,
    muted: ReadonlySet<string> | null,
    account: ReadonlyMap<string, T>,
    faces: ReadonlyMap<string | number, string>,
    order: ReadonlyMap<string, number> | null
): LiveMutedTiles {
    const ids = new Set<number>();
    if (!shown || shown.size === 0 || !muted) return { count: 0, ids };
    if (account.size === 0) {
        for (const id of shown) ids.add(Number(id));
        return { count: ids.size, ids };
    }
    const byTile = new Map<string | number, string[]>();
    for (const id of muted) {
        const row = account.get(id);
        if (row) file(byTile, tileKeyOf(row), id);
    }
    let count = 0;
    for (const [key, versions] of byTile) {
        const face = order
            ? firstIn(order, faces.get(key), versions)
            : faces.get(key);
        if (face === undefined || !shown.has(face)) continue;
        count++;
        for (const id of versions) ids.add(Number(id));
    }
    return { count, ids };
}

/**
 * The channel's other streams, in `rows`' order: its rows under the same
 * name with another stream id. The same stream filed in two categories is
 * no twin.
 */
export function liveTwinsOf<
    T extends LiveTwinRow & { readonly xtream_id: number },
>(channel: T, rows: readonly T[]): T[] {
    const key = keyOf(channel);
    if (!key) return [];
    const seen = new Set<number>([channel.xtream_id]);
    const twins: T[] = [];
    for (const row of rows) {
        if (seen.has(row.xtream_id) || keyOf(row) !== key) continue;
        seen.add(row.xtream_id);
        twins.push(row);
    }
    return twins;
}
