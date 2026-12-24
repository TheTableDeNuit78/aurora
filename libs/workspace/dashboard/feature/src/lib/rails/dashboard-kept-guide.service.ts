import { inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { merge } from 'rxjs';
import { EpgSourceSettingsService } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { isLiveEpgProgramOnAir } from './dashboard-live-epg.utils';

type Answers = ReadonlyMap<string, EpgProgram | null>;

/**
 * What this PC's guide said last of the Accueil's channels: the page, opened
 * again, shows it in its first picture and asks again
 * (5-ACCUEIL-M3U-EN-COURS-DES-LA-1RE-IMAGE-F4). It holds the last answer
 * alone, so no more channels than the rails.
 */
@Injectable({ providedIn: 'root' })
export class DashboardKeptGuideService {
    private kept: { answers: Answers } = { answers: new Map() };

    constructor() {
        const { changed$, edited$ } = inject(EpgSourceSettingsService);
        merge(changed$, edited$)
            .pipe(takeUntilDestroyed())
            .subscribe(() => (this.kept = { answers: new Map() }));
    }

    /**
     * Keeps what one request learns. Taken as it leaves: once a guide has
     * changed, what it still learns from the one before reaches nobody.
     */
    keeper(): (answers: Answers) => void {
        const kept = this.kept;
        return (answers) => (kept.answers = answers);
    }

    /** The last answer, without the programmes over at this provider clock. */
    onAir(clockMs: number): Answers {
        return new Map(
            [...this.kept.answers].filter(
                ([, program]) =>
                    !program || isLiveEpgProgramOnAir(program, clockMs)
            )
        );
    }
}
