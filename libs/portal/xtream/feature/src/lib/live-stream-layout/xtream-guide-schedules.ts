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
    epgProviderClockMs,
    searchTextForms,
} from '@iptvnator/shared/interfaces';
import {
    buildGuideDayAxis,
    type EpgGuideSearchHit,
    type EpgGuideWindow,
    getTodayEpgDateKey,
} from '@iptvnator/ui/epg';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import {
    sameXtreamChannelCopy,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';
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
/** Read before the guide opens: more rows than a window shows, … */
const AHEAD_ROWS = 40;
/** … those of them above the channel that plays. */
const AHEAD_ABOVE = 10;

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
            item: XtreamLiveChannelItem | undefined,
            isRow = false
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
                signal,
                isRow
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
            read: async (
                item: XtreamLiveChannelItem | undefined,
                isRow = false
            ) => (await readSchedule(item, isRow)).programs,
            checkCurrent,
        };
    }

    const expiresAt = (item: XtreamLiveChannelItem | undefined) =>
        item ? cache.expiresAt(scheduleKey(item)) : 0;
    /**
     * What is known of a row at these hours. An old answer with nothing then
     * is not shown, unless the channel had no programme at all.
     */
    const known = (
        item: XtreamLiveChannelItem,
        window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): EpgProgram[] | undefined => {
        const { programs: last, hours } = cache.last(scheduleKey(item)) ?? {};
        // Read for another day, it has of this one what is on at midnight: a
        // row all but empty, and taken for known.
        if (hours && (hours.fromMs > window.fromMs || hours.toMs < window.toMs))
            return undefined;
        const shown = last?.filter((program) =>
            programmeOverlapsGuideWindow(program, window)
        );
        return shown?.length || !last?.length || expiresAt(item) > Date.now()
            ? shown
            : undefined;
    };
    /**
     * What this PC has of these rows then, in one reading, the provider never
     * asked: `known` gives it until each has its own answer. `onTop` of
     * what was read of the others.
     */
    const readHere = async (
        rows: readonly XtreamLiveChannelItem[],
        window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>,
        onTop = false
    ): Promise<void> => {
        const { playlist, origin } = revision();
        const playlistId = playlist?.id;
        if (!playlistId) return;
        memory.readFrom(origin);
        const unread = rows.filter((row) => !known(row, window));
        if (!unread.length) return;
        const here = await injector.get(XtreamFullEpgService).schedulesHere(
            unread.map((row) => ({
                streamId: row.xtream_id,
                epgChannelId: guideIdOf(row),
                playlistId,
            })),
            window
        );
        // Another account, another catalogue meanwhile.
        if (!memory.isFrom(origin)) return;
        const read = new Map<string, XtreamGuideSchedule>();
        for (const row of unread) {
            const items = here.get(row.xtream_id);
            if (!items) continue;
            const programs = items.map(toSharedEpgProgram);
            read.set(scheduleKey(row), { items, programs, hours: window });
        }
        cache.foresee(rows.map(scheduleKey), read, onTop);
    };
    return {
        reader,
        /**
         * 5-GUIDE-EMISSIONS-LUES-AU-SURVOL-F5 — before the guide opens: what
         * this PC has of today around the channel that plays, in one reading,
         * the provider never asked. Its first opening draws that at once, where
         * its rows stood empty until the provider had answered, two channels at
         * a time. Each is asked all the same.
         */
        async readAhead(
            rows: readonly XtreamLiveChannelItem[],
            playing: XtreamLiveChannelItem,
            offsetMinutes: number
        ): Promise<void> {
            const place = rows.findIndex((row) =>
                sameXtreamChannelCopy(row, playing)
            );
            const from = Math.max(0, place - AHEAD_ABOVE);
            const day = buildGuideDayAxis(getTodayEpgDateKey());
            memory.open();
            await readHere(rows.slice(from, from + AHEAD_ROWS), {
                fromMs: epgProviderClockMs(day.startMs, offsetMinutes),
                toMs: epgProviderClockMs(day.endMs, offsetMinutes),
            });
        },
        /** The same of the rows asked for, the guide open. */
        async readKnown(
            channels: EpgGuideWindow['channels'],
            window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
        ): Promise<void> {
            const rows = scopedRows();
            const listed = channels.map(({ id }) => rows.get(id));
            await readHere(
                listed.filter((row) => row !== undefined),
                window,
                true
            );
        },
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
                            (await read(rows.get(id), true)).filter((program) =>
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
        /** Those asked for by `loadWindow` and not read yet. */
        orderRows(ids: readonly string[]): void {
            const rows = scopedRows();
            const listed = ids.map((id) => rows.get(id));
            cache.orderRows(
                listed.filter((row) => row !== undefined).map(scheduleKey)
            );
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
         * whether it is asked again.
         */
        knownWindow(
            id: string,
            window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
        ): EpgProgram[] | undefined {
            const item = scopedRows().get(id);
            if (!item || !session() || !memory.isFrom(revision().origin))
                return undefined;
            return known(item, window);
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
