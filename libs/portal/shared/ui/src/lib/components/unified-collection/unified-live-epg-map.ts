import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { effect, inject, Signal, signal, untracked } from '@angular/core';
import {
    KeptLiveProgramsService,
    StreamResolverService,
} from '@iptvnator/portal/shared/data-access';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';

/** How often a row whose programme ended with nothing after it is asked again. */
export const EPG_GAP_RETRY_MS = 2 * 60_000;

export interface UnifiedLiveEpgMap {
    /** What is on now, per collection row, for the channel rail. */
    readonly programs: Signal<Map<string, EpgProgram | null>>;
    load(items: UnifiedCollectionItem[]): void;
    /**
     * 5-FAVORIS-EMISSION-FINIE-RESTE-F8: called on each tick of the screen's
     * clock, it asks for what follows the programmes that have ended, for
     * those rows alone. Nothing did: an ended programme stayed on its row
     * until the page was left.
     */
    refreshEnded(): void;
    clear(): void;
}

/**
 * The "now playing" programme of every row in the live rail. Must run in an
 * injection context (the hosting component's field initializer).
 */
export function createUnifiedLiveEpgMap(options: {
    supportsEpg: boolean;
    items: Signal<UnifiedCollectionItem[]>;
    /** EPG display offset; the map answers "what is on at that clock". */
    offsetMinutes: Signal<number>;
}): UnifiedLiveEpgMap {
    const streamResolver = inject(StreamResolverService);
    const keptPrograms = inject(KeptLiveProgramsService);
    const preferences = inject(EpgPreferencesService);
    const programs = signal<Map<string, EpgProgram | null>>(new Map());
    let requestId = 0;

    const load = (items: UnifiedCollectionItem[]): void => {
        // Only the latest load may install its map: an older one — started
        // under a previous display offset or item set — must not overwrite
        // the refreshed result when it completes last.
        const currentRequestId = ++requestId;
        if (!preferences.enabled()) {
            programs.set(new Map());
            return;
        }
        const isCurrent = () =>
            preferences.enabled() && currentRequestId === requestId;
        // What was heard last and is still on fills the rows in their first
        // picture (5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4).
        const kept = keptPrograms.onAir(
            items,
            epgProviderClockMs(Date.now(), untracked(options.offsetMinutes))
        );
        if (kept.size > 0) {
            programs.update((shown) => new Map([...kept, ...shown]));
        }
        void streamResolver
            .loadEpgForItems(items, (known) => {
                if (!isCurrent()) return;
                // Added to what is shown: no other row goes blank meanwhile.
                programs.update((shown) => new Map([...shown, ...known]));
            })
            .then((epgMap) => {
                if (isCurrent()) programs.set(epgMap);
            });
    };

    // A changed display offset reloads the map; the request id above drops
    // the older load. The first run only records the initial value.
    let appliedOffsetMinutes: number | null = null;
    effect(() => {
        const enabled = preferences.enabled();
        if (!enabled) {
            requestId++;
            programs.set(new Map());
            appliedOffsetMinutes = null;
            return;
        }
        const offsetMinutes = options.offsetMinutes();
        if (appliedOffsetMinutes === offsetMinutes) {
            return;
        }
        const isInitial = appliedOffsetMinutes === null;
        appliedOffsetMinutes = offsetMinutes;
        if (isInitial || !options.supportsEpg) {
            return;
        }
        load(untracked(() => options.items()));
    });

    // Rows that had nothing on when their programme ended, and when asked.
    const gaps = new Map<string, number>();
    let refreshing = false;
    const refreshEnded = (): void => {
        if (refreshing) return;
        const nowMs = Date.now();
        const clockMs = epgProviderClockMs(nowMs, options.offsetMinutes());
        const due = new Map<string, UnifiedCollectionItem>();
        for (const item of options.items()) {
            const key = collectionEpgKey(item);
            if (!key) continue;
            const program = programs().get(key);
            const isDue = program
                ? Date.parse(program.stop) <= clockMs
                : nowMs - (gaps.get(key) ?? nowMs) >= EPG_GAP_RETRY_MS;
            if (isDue) due.set(key, item);
        }
        if (due.size === 0) return;

        // A whole load started meanwhile knows better.
        const currentRequestId = requestId;
        const isCurrent = () => currentRequestId === requestId;
        refreshing = true;
        void streamResolver
            .loadEpgForItems([...due.values()], (known) => {
                if (!isCurrent()) return;
                programs.update((shown) => new Map([...shown, ...known]));
            })
            .then((answers) => {
                if (!isCurrent()) return;
                const next = new Map(programs());
                for (const key of due.keys()) {
                    const program = answers.get(key) ?? null;
                    next.set(key, program);
                    if (!program) gaps.set(key, nowMs);
                }
                programs.set(next);
            })
            .finally(() => {
                refreshing = false;
            });
    };

    return {
        programs: programs.asReadonly(),
        load,
        refreshEnded,
        clear(): void {
            requestId += 1;
            programs.set(new Map());
        },
    };
}

/** Live surfaces use effective guides; settings still expose raw capabilities. */
export function createUnifiedLiveEpgVisibility() {
    const preferences = inject(EpgPreferencesService);
    const runtime = inject(RuntimeCapabilitiesService);
    return {
        get xmltv(): boolean {
            return preferences.enabled() && runtime.supportsEpg;
        },
        get provider(): boolean {
            return preferences.enabled() && runtime.supportsProviderEpg;
        },
        get any(): boolean {
            return this.xmltv || this.provider;
        },
    };
}
