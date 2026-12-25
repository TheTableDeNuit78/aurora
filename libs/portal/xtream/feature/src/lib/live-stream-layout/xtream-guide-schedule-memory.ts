import { inject, Injectable, Injector } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { EpgSourceSettingsService } from '@iptvnator/services';
import type { EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import { merge } from 'rxjs';
import { XtreamGuideScheduleCache } from './xtream-guide-schedule-cache';

export type XtreamGuideSchedule = {
    items: EpgItem[];
    programs: EpgProgram[];
    /** Read on this PC for these hours alone; a provider answers for all. */
    hours?: { readonly fromMs: number; readonly toMs: number };
};
/** What schedules are read from: the account, its catalogue, the guides here. */
export type XtreamGuideOrigin = readonly unknown[];

/**
 * The schedules kept while Direct is closed: several screens of the guide.
 * 160 KB each on Hugo's guides (256 channels, 40 MB; 24 Dec 2026).
 */
const KEPT_AWAY = 64;

/** Stands for a part of the origin without holding it: a catalogue is heavy. */
const MARKS = new WeakMap<object, object>();
function markOf(part: unknown): unknown {
    if (typeof part !== 'object' || part === null) return part;
    let mark = MARKS.get(part);
    if (!mark) MARKS.set(part, (mark = {}));
    return mark;
}

/**
 * 5-GUIDE-REVENU-AU-DIRECT-REMPLI-F4 — what the guide read outlives Direct:
 * back on it, the guide opens on that, as when it is closed and opened again,
 * and reads again behind what is old. It was lost with the screen, and the
 * rows filled one after the other.
 */
@Injectable({ providedIn: 'root' })
export class XtreamGuideScheduleMemory {
    private readonly injector = inject(Injector);
    private origin: XtreamGuideOrigin = [];
    /** The guides on this PC changed: all is read anew at the next opening. */
    private outdated = false;
    // A channel left empty weighs nothing: it stays known beyond the schedules
    // kept. The guide opened next shows it empty, and asks it again.
    readonly cache = new XtreamGuideScheduleCache<XtreamGuideSchedule>(
        (sessionId) =>
            void this.injector.get(XtreamApiService).cancelSession(sessionId),
        ({ programs }) => programs.length > 0
    );

    constructor() {
        // THROWAWAY, never on master: every gesture starts knowing nothing.
        Object.assign(globalThis, {
            __f5vider: () => {
                // Not its clear(): it stops what is being read, whose rows fail.
                const { cached, foreseen } = this.cache as unknown as Record<
                    'cached' | 'foreseen',
                    Map<string, unknown>
                >;
                cached.clear();
                foreseen.clear();
            },
        });
        const { imported$, edited$ } = inject(EpgSourceSettingsService);
        merge(imported$, edited$)
            .pipe(takeUntilDestroyed())
            .subscribe(() => (this.outdated = true));
    }

    /** Whether what it holds was read from there. */
    isFrom(origin: XtreamGuideOrigin): boolean {
        return (
            origin.length === this.origin.length &&
            origin.every((part, index) => markOf(part) === this.origin[index])
        );
    }

    /** Before a reading: what came from anywhere else is forgotten. */
    readFrom(origin: XtreamGuideOrigin): void {
        if (this.isFrom(origin)) return;
        this.cache.clear();
        this.origin = origin.map(markOf);
    }

    /** The guide opens. */
    open(): void {
        if (this.outdated) this.cache.clear();
        this.outdated = false;
    }

    /** Direct is closed. */
    leave(): void {
        this.cache.keepLast(KEPT_AWAY);
    }
}
