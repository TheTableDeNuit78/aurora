import { computed, effect, inject, Injectable, untracked } from '@angular/core';
import { DownloadsService } from '@iptvnator/services';
import {
    AURORA_PLAYING_STOPPED_MS,
    type AuroraElsewhereStop,
} from '@iptvnator/shared/interfaces';

/**
 * DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT (24 Dec 2026): the downloads of
 * this app that gave their place back a moment ago. The provider counts a
 * stream some five minutes more, a download's as a film's; the check before a
 * start knew only those still running, and took the film just downloaded for
 * another device. Finished, paused or cancelled here, its place was ours; cut
 * or refused (it waits again, or failed), it went to somebody else.
 *
 * In memory, from what the list showed running: a row's own date moves when
 * its title or its picture does. Made with the app on the PC
 * (`PlayingStreamsService`), or a download that ended before the first fiche
 * would be missed. His phone hears of them from the PC's main process, which
 * notes them itself (`hosted-pc-stops.ts`).
 */
@Injectable({ providedIn: 'root' })
export class DownloadsJustEndedService {
    private readonly downloads = inject(DownloadsService).downloads;
    private running = new Map<number, string>();
    private ends: readonly AuroraElsewhereStop[] = [];

    constructor() {
        // Its progress wakes nothing.
        const running = computed(() =>
            this.downloads()
                .filter(({ status }) => status === 'downloading')
                .map(({ id }) => id)
                .join()
        );
        effect(() => {
            running();
            untracked(() => this.follow(Date.now()));
        });
    }

    /** Those of the last `withinMs`, six minutes at most. */
    within(withinMs: number, nowMs: number): readonly AuroraElsewhereStop[] {
        return this.ends.filter(({ at }) => nowMs - at < withinMs);
    }

    private follow(nowMs: number): void {
        const rows = this.downloads();
        const now = new Map(
            rows
                .filter(({ status }) => status === 'downloading')
                .map(({ id, url }) => [id, url])
        );
        const ended = [...this.running]
            .filter(([id]) => {
                if (now.has(id)) return false;
                const status = rows.find((row) => row.id === id)?.status;
                return !status || status === 'completed' || status === 'paused';
            })
            .map(([, url]) => ({ url, at: nowMs }));
        this.ends = [
            ...this.within(AURORA_PLAYING_STOPPED_MS, nowMs),
            ...ended,
        ];
        this.running = now;
    }
}
