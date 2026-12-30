import { effect, inject, Signal, signal, untracked } from '@angular/core';
import {
    KeptLiveProgramsService,
    StreamResolverService,
} from '@iptvnator/portal/shared/data-access';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { EpgPreferencesService } from '@iptvnator/services';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';
import { EPG_GAP_RETRY_MS, UnifiedLiveEpgMap } from './unified-live-epg-map';

/**
 * `createUnifiedLiveEpgMap` for the phone app, whose data are counted (4.60):
 * the provider is asked for the rows on screen alone, each once, and again as
 * its programme ends. What was heard last still fills every row at once, and
 * is not asked for while it is on. Must run in an injection context.
 */
export function createOnScreenLiveEpgMap(options: {
    /** The rows on screen, once the page is still. */
    onScreen: Signal<readonly UnifiedCollectionItem[]>;
    /** EPG display offset; the map answers "what is on at that clock". */
    offsetMinutes: Signal<number>;
}): UnifiedLiveEpgMap {
    const { onScreen, offsetMinutes } = options;
    const streamResolver = inject(StreamResolverService);
    const keptPrograms = inject(KeptLiveProgramsService);
    const preferences = inject(EpgPreferencesService);
    const programs = signal<Map<string, EpgProgram | null>>(new Map());

    /** When each row was asked for, at the provider's clock. */
    let askedAt = new Map<string, number>();
    /** Rows whose programme ended with nothing after it. */
    let emptied = new Set<string>();
    /** Raised when what was asked for no longer counts. */
    let round = 0;
    /** The round whose question is under way. */
    let asking: number | null = null;

    const isOn = () => untracked(preferences.enabled);
    const clockNow = () =>
        epgProviderClockMs(Date.now(), untracked(offsetMinutes));
    const add = (known: ReadonlyMap<string, EpgProgram | null>): void =>
        programs.update((shown) => new Map([...shown, ...known]));

    /**
     * Nothing known of it yet, or its programme has ended: asked for as it
     * ends, then now and then while nothing follows. One still on is not,
     * even heard on another page.
     */
    const isWanted = (key: string, clockMs: number): boolean => {
        const at = askedAt.get(key);
        const program = untracked(programs).get(key);
        if (!program) {
            return (
                at === undefined ||
                (emptied.has(key) && clockMs - at >= EPG_GAP_RETRY_MS)
            );
        }
        const stop = Date.parse(program.stop);
        // Another display offset can put the clock before its start.
        const isEarly = clockMs < Date.parse(program.start);
        if (!isEarly && !(stop <= clockMs)) return false;
        return (
            at === undefined ||
            (!isEarly && at < stop) ||
            clockMs - at >= EPG_GAP_RETRY_MS
        );
    };

    /**
     * One question at a time: the rows a scroll brings meanwhile wait for its
     * answer, and those gone from the screen by then are not asked for.
     */
    const ask = (): void => {
        if (!isOn() || asking === round) return;
        const clockMs = clockNow();
        const wanted = new Map<string, UnifiedCollectionItem>();
        for (const item of untracked(onScreen)) {
            const key = collectionEpgKey(item);
            if (key && isWanted(key, clockMs)) wanted.set(key, item);
        }
        if (wanted.size === 0) return;

        const mine = round;
        const isCurrent = () => isOn() && mine === round;
        const shown = untracked(programs);
        const again = [...wanted.keys()].filter(
            (key) => shown.get(key) || emptied.has(key)
        );
        for (const key of wanted.keys()) askedAt.set(key, clockMs);
        asking = mine;
        void streamResolver
            .loadEpgForItems([...wanted.values()], (known) => {
                if (isCurrent()) add(known);
            })
            .then((answers) => {
                if (!isCurrent()) return;
                add(answers);
                for (const key of again) {
                    if (answers.get(key)) emptied.delete(key);
                    else emptied.add(key);
                }
            })
            .finally(() => {
                if (asking !== mine) return;
                asking = null;
                ask();
            });
    };
    const forget = (): void => {
        round += 1;
        askedAt = new Map();
        emptied = new Set();
    };

    effect(() => {
        onScreen();
        untracked(ask);
    });

    // Another display offset asks again for the rows on screen, those shown
    // left as they are meanwhile; the guides turned off empty them all.
    let applied: number | null = null;
    effect(() => {
        const offset = preferences.enabled() ? offsetMinutes() : null;
        if (offset === applied) return;
        const isInitial = applied === null;
        applied = offset;
        untracked(() => {
            if (offset === null) {
                forget();
                programs.set(new Map());
            } else if (!isInitial) {
                forget();
                ask();
            }
        });
    });

    return {
        programs: programs.asReadonly(),
        load(items): void {
            if (!isOn()) return;
            const kept = keptPrograms.onAir(items, clockNow());
            if (kept.size > 0) {
                programs.update((shown) => new Map([...kept, ...shown]));
            }
            ask();
        },
        refreshEnded: ask,
        clear(): void {
            forget();
            programs.set(new Map());
        },
    };
}
