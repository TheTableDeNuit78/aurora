import {
    channelNameWithoutFrames,
    foldSearchText,
} from '@iptvnator/shared/interfaces';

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
