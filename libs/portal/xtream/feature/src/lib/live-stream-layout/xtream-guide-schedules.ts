import { inject, Injector, type Signal } from '@angular/core';
import {
    type LiveLineRow,
    XtreamFullEpgService,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';
import {
    createFoldedTextFilter,
    type EpgItem,
    type EpgProgram,
    searchTextForms,
} from '@iptvnator/shared/interfaces';
import type { EpgGuideSearchHit, EpgGuideWindow } from '@iptvnator/ui/epg';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import {
    XtreamGuideScheduleMemory,
    type XtreamGuideOrigin,
    type XtreamGuideSchedule,
} from './xtream-guide-schedule-memory';

type ScheduleRevision = {
    playlist?: (XtreamCredentials & { id?: string }) | null;
    /** The same: what was read still serves. */
    origin: XtreamGuideOrigin;
};
const EMPTY: XtreamGuideSchedule = { items: [], programs: [] };

/** `rows`, the channels this PC answers for ahead of those the provider is asked for. */
function thisPcFirst<T>(
    rows: readonly T[],
    guideIdOf: (row: T) => string | null | undefined,
    here: ReadonlySet<string> | null
): readonly T[] {
    if (!here?.size) return rows;
    const isHere = (row: T) => here.has(guideIdOf(row)?.trim() ?? '');
    return [...rows.filter(isHere), ...rows.filter((row) => !isHere(row))];
}

export function scheduleKey(item: XtreamLiveChannelItem): string {
    return `${item.xtream_id}:${item.epg_channel_id ?? ''}`;
}

const programmeText = ({ title, desc }: EpgProgram): string =>
    `${title} ${desc ?? ''}`;

/**
 * 5-GUIDE-CHERCHER-REPLIE-TOUT-F6 — the programmes whose title or description
 * holds the term, through `foldSearchText` on both sides, each schedule folded
 * once: every pause in the typing searches again from the first channel, and
 * the schedules read so far come back from the cache in one go, the page held
 * meanwhile. A schedule's index goes with it (the array the cache keeps).
 */
const searchGlued = createFoldedTextFilter<EpgProgram>(programmeText);
/** The same, a hyphen or an apostrophe read as a space, not taken out. */
const searchSpaced = createFoldedTextFilter<EpgProgram>(
    (program) => searchTextForms(programmeText(program)).spaced
);

/**
 * Idea 57: « koh lanta » finds « Koh-Lanta », which the first form alone reads
 * « kohlanta ». Both are looked in, as for a title of the catalogue
 * (`createSearchTitleMatcher`). A word alone is in the first whenever it is
 * in the second, which is then never folded.
 */
export function searchGuideProgrammes(
    programs: readonly EpgProgram[],
    query: string
): readonly EpgProgram[] {
    const glued = searchGlued(programs, query);
    const { spaced } = searchTextForms(query);
    if (!spaced.includes(' ')) return glued;
    const found = new Set([...glued, ...searchSpaced(programs, spaced)]);
    return programs.filter((program) => found.has(program));
}

/** One title at the same hours, whatever the channel. */
export function isSameAiring(one: EpgProgram, other: EpgProgram): boolean {
    return (
        one.title === other.title &&
        (one.startTimestamp ?? one.start) ===
            (other.startTimestamp ?? other.start) &&
        (one.stopTimestamp ?? one.stop) === (other.stopTimestamp ?? other.stop)
    );
}

/** Whether a programme found is not already among the hits, from a copy. */
export function isNewGuideSearchMatch(
    channelId: string,
    program: EpgProgram,
    hits: readonly EpgGuideSearchHit[]
): boolean {
    return !hits.some(
        ({ channelId: id, program: previous }) =>
            id === channelId && isSameAiring(previous, program)
    );
}

export function programmeOverlapsGuideWindow(
    program: EpgProgram,
    window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
): boolean {
    const start = program.startTimestamp
        ? program.startTimestamp * 1000
        : Date.parse(program.start);
    const stop = program.stopTimestamp
        ? program.stopTimestamp * 1000
        : Date.parse(program.stop);
    return stop > start && start < window.toMs && stop > window.fromMs;
}

export function injectXtreamGuideSchedules(
    revision: Signal<ScheduleRevision>,
    session: Signal<AbortController | null>,
    scopedRows: Signal<ReadonlyMap<string, XtreamLiveChannelItem>>,
    publish: (
        key: string,
        revision: unknown,
        schedule: XtreamGuideSchedule
    ) => void,
    /** The version whose guide a row without one shows (idea 44). */
    lenderOf: (item: XtreamLiveChannelItem) => LiveLineRow | null
) {
    const injector = inject(Injector);
    const guideIdOf = (item: XtreamLiveChannelItem | undefined) =>
        item && (lenderOf(item) ?? item).epg_channel_id;
    const memory = inject(XtreamGuideScheduleMemory);
    const { cache } = memory;

    function reader(signal?: AbortSignal) {
        const current = revision();
        const owner = session()?.signal;
        if (!owner) throw new DOMException('EPG guide closed', 'AbortError');
        const fullEpg = injector.get(XtreamFullEpgService);
        memory.readFrom(current.origin);
        const checkCurrent = () => {
            signal?.throwIfAborted();
            owner.throwIfAborted();
            if (current !== revision())
                throw new DOMException('EPG source changed', 'AbortError');
        };
        const readSchedule = async (
            item: XtreamLiveChannelItem | undefined
        ) => {
            const playlist = current.playlist;
            if (!playlist || !item) return EMPTY;
            const key = scheduleKey(item);
            const schedule = await cache.load(
                key,
                checkCurrent,
                async (options) => {
                    const lender = lenderOf(item);
                    const items = await fullEpg.load(
                        playlist,
                        item.xtream_id,
                        (lender ?? item).epg_channel_id ?? null,
                        lender
                            ? { ...options, guideStreamId: lender.xtream_id }
                            : options
                    );
                    return { items, programs: items.map(toSharedEpgProgram) };
                },
                signal
            );
            checkCurrent();
            publish(key, current, schedule);
            return schedule;
        };
        /**
         * The order a whole list is read in: what this PC knows is there at
         * once, the provider answers for one channel at a time.
         */
        const inReadingOrder = async <T>(
            rows: readonly T[],
            itemOf: (row: T) => XtreamLiveChannelItem | undefined,
            asked: Promise<ReadonlySet<string>>
        ) => {
            const here = await asked;
            checkCurrent();
            return thisPcFirst(rows, (row) => guideIdOf(itemOf(row)), here);
        };
        return {
            /** `null`: the rows are read as they come, the provider first. */
            order<T>(
                rows: readonly T[],
                itemOf: (row: T) => XtreamLiveChannelItem | undefined
            ): Promise<readonly T[]> | null {
                const asked = fullEpg.answeredHere(
                    rows.map((row) => guideIdOf(itemOf(row)))
                );
                return asked && inReadingOrder(rows, itemOf, asked);
            },
            readSchedule,
            read: async (item: XtreamLiveChannelItem | undefined) =>
                (await readSchedule(item)).programs,
            checkCurrent,
        };
    }

    const expiresAt = (item: XtreamLiveChannelItem | undefined) =>
        item ? cache.expiresAt(scheduleKey(item)) : 0;
    return {
        reader,
        async loadWindow(
            window: EpgGuideWindow
        ): Promise<Map<string, EpgProgram[]>> {
            const { read } = reader(window.signal);
            const rows = scopedRows();
            const results = await Promise.all(
                window.channels.map(async ({ id }) => {
                    try {
                        return [
                            id,
                            (await read(rows.get(id))).filter((program) =>
                                programmeOverlapsGuideWindow(program, window)
                            ),
                        ] as const;
                    } catch {
                        return null;
                    }
                })
            );
            return new Map(results.filter((result) => result !== null));
        },
        async loadCoverage(
            window: EpgGuideWindow,
            reportPrograms?: (
                channelId: string,
                programs: EpgProgram[] | null
            ) => void
        ): Promise<Set<string>> {
            const { order, read, checkCurrent } = reader(window.signal);
            const rows = scopedRows();
            const covered = new Set<string>();
            const ordered = order(window.channels, ({ id }) => rows.get(id));
            for (const { id } of ordered ? await ordered : window.channels) {
                const programs = await read(rows.get(id)).catch(() => {
                    checkCurrent();
                    return null;
                });
                const matches = programs?.filter((item) =>
                    programmeOverlapsGuideWindow(item, window)
                );
                if (!matches || matches.length) covered.add(id);
                reportPrograms?.(id, matches ?? null);
            }
            return covered;
        },
        /**
         * What was already read of a row, there at once; `rowExpiresAt` says
         * whether it is asked again. An old answer with nothing at these hours
         * is not shown, unless the channel had no programme at all.
         */
        knownWindow(
            id: string,
            window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
        ): EpgProgram[] | undefined {
            const item = scopedRows().get(id);
            if (!item || !session() || !memory.isFrom(revision().origin))
                return undefined;
            const last = cache.last(scheduleKey(item))?.programs;
            const shown = last?.filter((program) =>
                programmeOverlapsGuideWindow(program, window)
            );
            return shown?.length ||
                !last?.length ||
                expiresAt(item) > Date.now()
                ? shown
                : undefined;
        },
        open: () => memory.open(),
        stop: () => cache.stop(),
        leave: () => memory.leave(),
        expiresAt,
        rowExpiresAt: (id: string) => expiresAt(scopedRows().get(id)),
        async forPlayback(
            item: XtreamLiveChannelItem,
            signal?: AbortSignal
        ): Promise<EpgItem[] | null> {
            signal?.throwIfAborted();
            const owner = session();
            if (!owner) return null;
            const cached =
                memory.isFrom(revision().origin) &&
                cache.peek(scheduleKey(item));
            if (cached) return cached.items;
            try {
                return (await reader(signal).readSchedule(item)).items;
            } catch (error) {
                signal?.throwIfAborted();
                if (owner.signal.aborted && !session()) return null;
                throw error;
            }
        },
    };
}
