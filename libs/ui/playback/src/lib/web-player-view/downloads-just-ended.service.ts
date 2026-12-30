import {
    computed,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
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
 * From what the list showed running: a row's own date moves when its title or
 * its picture does. Made with the app on the PC (`PlayingStreamsService`), or
 * a download that ended before the first fiche would be missed; kept on disk
 * with that service's own stops, for an Aurora closed and opened again
 * (DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT). His phone hears of
 * them from the PC's main process, which notes them itself
 * (`hosted-pc-stops.ts`).
 */
@Injectable({ providedIn: 'root' })
export class DownloadsJustEndedService {
    private readonly service = inject(DownloadsService);
    private readonly downloads = this.service.downloads;
    private running = new Map<number, string>();
    private ends: readonly AuroraElsewhereStop[] = [];
    private readonly changeCount = signal(0);
    /** One more each time a download starts or stops running. */
    readonly changes = this.changeCount.asReadonly();

    constructor() {
        this.countThoseBefore(Date.now());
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

    /** The addresses of those running now. */
    runningUrls(): string[] {
        return [...this.running.values()];
    }

    /** Those the page knew before it was loaded again. */
    restore(ends: readonly AuroraElsewhereStop[]): void {
        this.ends = [...ends, ...this.ends];
    }

    /**
     * Made at the first fiche, or half a minute after the launch: a download
     * cut by the last run starts again by itself, and may be done by then. It
     * ended since the first list, no later than now.
     */
    private countThoseBefore(nowMs: number): void {
        const first = this.service.firstList;
        if (!first) return;
        const done = new Set(
            first
                .filter(({ status }) => status === 'completed')
                .map(({ id }) => id)
        );
        this.ends = this.downloads()
            .filter(({ id, status }) => status === 'completed' && !done.has(id))
            .map(({ url }) => ({ url, at: nowMs }));
        if (this.ends.length) this.changeCount.set(1);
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
        const moved = this.running.size > 0 || now.size > 0;
        this.running = now;
        if (moved) this.changeCount.update((count) => count + 1);
    }
}
