import { inject, Injector, type Signal } from '@angular/core';
import {
    type LiveLineRow,
    XtreamApiService,
    XtreamFullEpgService,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';
import {
    createFoldedTextFilter,
    type EpgItem,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';
import type { EpgGuideSearchHit, EpgGuideWindow } from '@iptvnator/ui/epg';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import { XtreamGuideScheduleCache } from './xtream-guide-schedule-cache';

export type XtreamGuideSchedule = { items: EpgItem[]; programs: EpgProgram[] };
type ScheduleRevision = {
    playlist?: (XtreamCredentials & { id?: string }) | null;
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

/**
 * 5-GUIDE-CHERCHER-REPLIE-TOUT-F6 — the programmes whose title or description
 * holds the term, through `foldSearchText` on both sides, each schedule folded
 * once: every pause in the typing searches again from the first channel, and
 * the schedules read so far come back from the cache in one go, the page held
 * meanwhile. A schedule's index goes with it (the array the cache keeps).
 */
export const searchGuideProgrammes = createFoldedTextFilter<EpgProgram>(
    ({ title, desc }) => `${title} ${desc ?? ''}`
);

/** Whether a programme found is not already among the hits, from a copy. */
export function isNewGuideSearchMatch(
    channelId: string,
    program: EpgProgram,
    hits: readonly EpgGuideSearchHit[]
): boolean {
    return !hits.some(
        ({ channelId: id, program: previous }) =>
            id === channelId &&
            previous.title === program.title &&
            (previous.startTimestamp ?? previous.start) ===
                (program.startTimestamp ?? program.start) &&
            (previous.stopTimestamp ?? previous.stop) ===
                (program.stopTimestamp ?? program.stop)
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
    let api: XtreamApiService | undefined;
    let cachedRevision: ScheduleRevision | undefined;
    // A channel left empty weighs nothing: it stays known beyond the schedules
    // kept, and is asked again when the guide opens next.
    const cache = new XtreamGuideScheduleCache<XtreamGuideSchedule>(
        (sessionId) => void api?.cancelSession(sessionId),
        ({ programs }) => programs.length > 0
    );

    function reader(signal?: AbortSignal) {
        const current = revision();
        const owner = session()?.signal;
        if (!owner) throw new DOMException('EPG guide closed', 'AbortError');
        const fullEpg = injector.get(XtreamFullEpgService);
        api ??= injector.get(XtreamApiService);
        if (cachedRevision !== current) {
            cachedRevision = current;
            cache.clear();
        }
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
        clear: () => cache.clear(),
        stop: () => cache.stop(),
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
                cachedRevision === revision() && cache.peek(scheduleKey(item));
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
