import { computed, inject, type Signal } from '@angular/core';
import { liveChannelShownName } from '../../live-section-titles.util';
import {
    groupLiveTwins,
    liveGuideIdOf,
    liveTwinKeyOf,
} from '../../live-twin-channels.util';
import {
    liveChannelKey,
    liveChannelRows,
    liveChannelVersions,
    liveGuideLender,
    liveLineCounts,
    liveLines,
    type LiveLineRow,
    liveVersionOptions,
    type LiveVersionOption,
    liveVersionQuality,
    sameLiveLines,
} from '../../live-version-lines.util';
import { XtreamLiveVersionsService } from '../../services/xtream-live-versions.service';
import { buildCountMap } from './with-selection-content.util';
import type { XtreamSelectionItem } from './with-selection.models';

/** What Direct's screens ask of its lines (idea 44). */
export interface XtreamLiveLines {
    /** Whether a channel has one line for all its versions (the setting). */
    readonly oneLine: Signal<boolean>;
    /**
     * `rows` as Direct shows them: a line per channel, or, the setting off, a
     * row per name (idea 3).
     */
    linesOf<T extends LiveLineRow>(
        rows: readonly T[],
        how?: XtreamLiveLinesHow
    ): readonly T[];
    /** The channel's versions, for its menu; none when it has only one. */
    optionsOf(row: LiveLineRow): readonly LiveVersionOption<LiveLineRow>[];
    /**
     * What `row` says of its picture, « FHD », '' when it says nothing; null
     * when its channel has no other version: nothing to choose, no button.
     */
    qualityOf(row: LiveLineRow): string | null;
    /**
     * The sister whose guide `row` shows: `row` has none of its own, the
     * setting joins their lines. Null otherwise.
     */
    guideLenderOf(row: LiveLineRow): LiveLineRow | null;
    /**
     * The row whose star the line shows and a click moves: `row` when it has
     * one or none has, else its sister with one. Favorites keeps the exact
     * version starred.
     */
    starredOf<T extends LiveLineRow>(row: T): T;
    /**
     * Every row of the channel, whatever its version, twins too; `row` alone
     * with the setting off.
     */
    rowsOf<T extends LiveLineRow>(row: T): readonly T[];
    /** The version the channel's line shows; `row` with the setting off. */
    lineOf<T extends LiveLineRow>(row: T): T;
    /**
     * For the version chosen in the menu, the one its line shows before any
     * choice: its category is the channel's, wherever the provider files the
     * version. Any other row is its own.
     */
    homeOf<T extends LiveLineRow>(row: T): T;
    /** A word typed over a list of Direct: its lines say what it finds. */
    searchFor(word: string): void;
}

export interface XtreamLiveLinesHow {
    /** The stream open, whose line shows it: the store's by default. */
    readonly open?: number | null;
    /**
     * `rows` are what a search found: no version it did not find shows, but
     * the one chosen since its word was typed.
     */
    readonly searched?: boolean;
}

interface LineStore {
    readonly selectedItem: Signal<XtreamSelectionItem | null>;
    readonly categorySearchTerm: Signal<string>;
    readonly selectedContentType: Signal<string>;
}

const NO_OPTIONS: readonly LiveVersionOption<LiveLineRow>[] = [];
const NO_ROWS: readonly LiveLineRow[] = [];

/**
 * Direct's lines for the store (an injection context). `account`: the
 * channels Direct shows, whatever the category — a category hidden, or
 * another language left out, lends no version. The very list « Tout » shows:
 * its channels are read once for both. `withHidden`: the same with the
 * channels he hid, read for one of them only — it plays on, or opens from the
 * Favorites, with its versions and its sister's guide (C704 A).
 */
export function injectLiveLines(
    store: LineStore,
    account: () => XtreamSelectionItem[],
    withHidden: () => XtreamSelectionItem[]
) {
    const versions = inject(XtreamLiveVersionsService);
    const { oneLine } = versions;
    const shownRows = computed(
        () => account() as unknown as readonly LiveLineRow[]
    );
    /** The list that has `channel`: he hides all its versions, or none. */
    const listOf = (channel: string): readonly LiveLineRow[] => {
        const rows = shownRows();
        return !channel || liveChannelRows(rows, channel).length > 0
            ? rows
            : (withHidden() as unknown as readonly LiveLineRow[]);
    };
    const chosen = computed(() => {
        const rows = new Map<string, LiveLineRow>();
        for (const [channel, name] of versions.chosen()) {
            const row = liveChannelVersions(listOf(channel), channel).find(
                (own) => liveTwinKeyOf(own) === name
            );
            if (row) rows.set(channel, row);
        }
        return rows as ReadonlyMap<string, LiveLineRow>;
    });
    // A film's number may be a channel's too: only Direct opens a channel.
    const openId = computed(() =>
        store.selectedContentType() === 'live'
            ? (store.selectedItem()?.xtream_id ?? null)
            : null
    );

    function lined<T extends LiveLineRow>(
        rows: readonly T[],
        open: number | null,
        searched: boolean
    ): readonly T[] {
        if (rows.length === 0) return rows;
        if (!oneLine()) return groupLiveTwins(rows);
        const wishes = {
            open,
            chosen: chosen() as ReadonlyMap<string, T>,
            starred: versions.starred(),
        };
        return liveLines(rows, wishes, searched ? versions.picked() : true);
    }

    function rowsOf<T extends LiveLineRow>(row: T): readonly T[] {
        if (!oneLine()) return [row];
        const channel = liveChannelKey(row);
        const own = liveChannelRows(listOf(channel), channel);
        return own.length > 0 ? (own as readonly T[]) : [row];
    }

    /** The channel's versions, one row per name; none with the setting off. */
    const versionsOf = (row: LiveLineRow): readonly LiveLineRow[] => {
        if (!oneLine()) return NO_ROWS;
        const channel = liveChannelKey(row);
        return liveChannelVersions(listOf(channel), channel);
    };

    const lines: XtreamLiveLines = {
        oneLine,
        linesOf: (rows, { open = openId(), searched = false } = {}) =>
            lined(rows, open, searched),
        optionsOf(row) {
            const own = versionsOf(row);
            return own.length > 1
                ? liveVersionOptions(own, liveChannelShownName)
                : NO_OPTIONS;
        },
        qualityOf: (row) =>
            versionsOf(row).length > 1 ? liveVersionQuality(row) : null,
        guideLenderOf(row) {
            if (!oneLine() || liveGuideIdOf(row)) return null;
            const channel = liveChannelKey(row);
            return liveGuideLender(listOf(channel), channel);
        },
        starredOf<T extends LiveLineRow>(row: T): T {
            const starred = versions.starred();
            if (!oneLine() || !starred.size || starred.has(row.xtream_id))
                return row;
            // Its twins too: the star may be on a channel's second copy.
            return (
                rowsOf(row).find(({ xtream_id }) => starred.has(xtream_id)) ??
                row
            );
        },
        rowsOf,
        lineOf: (row) => lined(rowsOf(row), openId(), false)[0],
        homeOf<T extends LiveLineRow>(row: T): T {
            const wanted = oneLine() && chosen().get(liveChannelKey(row));
            if (!wanted || wanted.xtream_id !== row.xtream_id) return row;
            // Not the star's: he puts it on the version he has just chosen.
            const anyone = {
                open: null,
                chosen: new Map<string, T>(),
                starred: new Set<number>(),
            };
            return liveLines(rowsOf(row), anyone, true)[0];
        },
        // A word typed in Films is none of Direct's.
        searchFor(word) {
            if (store.selectedContentType() === 'live')
                versions.searchFor(word);
        },
    };

    /**
     * A list's lines, kept while they stay the same rows: a channel opened or
     * a star put moves nothing else.
     */
    const shown = (
        rows: () => XtreamSelectionItem[],
        searched: () => boolean = () => false
    ) =>
        computed(
            () =>
                lined(
                    rows() as unknown as readonly LiveLineRow[],
                    openId(),
                    searched()
                ) as unknown as XtreamSelectionItem[],
            { equal: sameLiveLines }
        );

    return {
        lines,
        shown,
        /**
         * The titles a category files. In Direct, with the version chosen of
         * a channel beside its own when another category files that one: its
         * line shows it, a word typed over the category finds it.
         */
        filedIn(
            rows: XtreamSelectionItem[],
            categoryId: number
        ): XtreamSelectionItem[] {
            const own = rows.filter(
                (item) => Number(item.category_id) === categoryId
            );
            if (store.selectedContentType() !== 'live' || !oneLine())
                return own;
            const channels = own as unknown as readonly LiveLineRow[];
            const lent = new Map<LiveLineRow, LiveLineRow>();
            for (const [channel, version] of chosen()) {
                const here = liveChannelRows(channels, channel);
                const name = liveTwinKeyOf(version);
                // Its name filed here too: this category's own row says it.
                const said = here.some((row) => liveTwinKeyOf(row) === name);
                if (here.length > 0 && !said) lent.set(here[0], version);
            }
            if (lent.size === 0) return own;
            const filed: LiveLineRow[] = [];
            for (const row of channels) {
                filed.push(row);
                const version = lent.get(row);
                if (version) filed.push(version);
            }
            return filed as unknown as XtreamSelectionItem[];
        },
        /** The open page's titles: Direct's by lines, the others as they are. */
        contentOf(kept: Signal<XtreamSelectionItem[]>) {
            const channels = shown(
                kept,
                () => !!store.categorySearchTerm().trim()
            );
            return () =>
                store.selectedContentType() === 'live' ? channels() : kept();
        },
        /** How many lines each category shows. */
        counts: (rows: XtreamSelectionItem[]): Map<number, number> =>
            oneLine()
                ? liveLineCounts(rows as unknown as readonly LiveLineRow[])
                : buildCountMap(
                      groupLiveTwins(rows, (item) =>
                          String(Number(item.category_id))
                      ) as XtreamSelectionItem[]
                  ),
    };
}
