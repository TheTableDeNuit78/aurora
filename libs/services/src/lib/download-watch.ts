import type { Injector, Signal, WritableSignal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { spaceNeeded } from '@iptvnator/shared/interfaces';
import { byteSizeText } from './byte-size/byte-size-text';
import { DownloadPlaceService } from './download-place.service';
import { downloader } from './downloader';
import { DownloadRetries } from './download-retries';
import type { DownloadItem } from './downloads.models';
import { LazySnackBar } from './lazy-snack-bar/lazy-snack-bar';

export const CHECK_EVERY_MS = 20_000;
/** Long enough to read the title and the size. */
const NOTICE_MS = 8_000;
const NOTICE_EVERY_MS = 60_000;

export interface WatchedDownloads {
    readonly downloads: Signal<DownloadItem[]>;
    resumeDownload(id: number): Promise<unknown>;
    retryDownload(id: number): Promise<{ success: boolean }>;
}

/**
 * Starts again, on its own, what waits: the downloads the engine paused for
 * want of room, once their disk has it again (idea 132), and those that failed
 * for a passing reason, a little later (idea 136). Here rather than in the
 * engine, which does not know whether a film is playing.
 */
export class DownloadWatch {
    private readonly place: DownloadPlaceService;
    private readonly retries = new DownloadRetries();
    private timer: ReturnType<typeof setInterval> | null = null;
    private busy = false;
    private toldAt = Number.NEGATIVE_INFINITY;
    // The user comes back from the Explorer, where room was just made.
    private readonly check = () => void this.startWhatCan();
    private readonly onOnline = () => {
        this.retries.hurry(Date.now());
        this.check();
    };

    constructor(
        private readonly owner: WatchedDownloads,
        private readonly retryTimes: WritableSignal<
            ReadonlyMap<number, number>
        >,
        private readonly injector: Injector
    ) {
        this.place = injector.get(DownloadPlaceService);
    }

    /**
     * To call with each list read. `before`: the list it replaces, `null` for
     * the first one, whose waits date from an earlier session.
     */
    follow(
        before: readonly DownloadItem[] | null,
        list: readonly DownloadItem[]
    ): void {
        this.retries.follow(before, list, Date.now());
        this.showTimes();
        const waiting = list.filter((item) => spaceNeeded(item) !== null);
        // Not while one starts: refused, it waits for its next time.
        if (!this.busy && !waiting.length && !this.retries.waiting()) {
            this.stop();
            return;
        }
        if (this.timer === null) {
            this.timer = setInterval(this.check, CHECK_EVERY_MS);
            window.addEventListener('focus', this.check);
            window.addEventListener('online', this.onOnline);
        }
        const fresh = waiting.find(
            ({ id }) =>
                !before?.some(
                    (item) => item.id === id && spaceNeeded(item) !== null
                )
        );
        if (before && fresh) this.tell(fresh);
    }

    stop(): void {
        if (this.timer !== null) clearInterval(this.timer);
        this.timer = null;
        window.removeEventListener('focus', this.check);
        window.removeEventListener('online', this.onOnline);
    }

    private async startWhatCan(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            await this.resumeReady();
            await this.retryDue();
        } catch (error) {
            console.error('[Downloads] Could not start again:', error);
        } finally {
            this.busy = false;
            this.showTimes();
        }
    }

    private async resumeReady(): Promise<void> {
        const waits = (item?: DownloadItem) =>
            item !== undefined && spaceNeeded(item) !== null;
        if (this.place.taken() || !this.owner.downloads().some(waits)) return;
        const space = await downloader()?.downloadsDiskSpace?.();
        for (const id of space?.ready ?? []) {
            // Meanwhile a film may have started, or the user cancelled it.
            if (this.place.taken()) return;
            if (waits(this.row(id))) await this.owner.resumeDownload(id);
        }
    }

    private async retryDue(): Promise<void> {
        for (const id of this.retries.due(Date.now())) {
            if (this.place.taken() || !navigator.onLine) return;
            const item = this.row(id);
            if (item?.status !== 'failed') continue;
            this.retries.started(item);
            const { success } = await this.owner.retryDownload(id);
            if (!success) this.retries.refused(item, Date.now());
        }
    }

    private row(id: number): DownloadItem | undefined {
        return this.owner.downloads().find((item) => item.id === id);
    }

    /** Told only when it changes: the list redraws its rows with it. */
    private showTimes(): void {
        const shown = this.retryTimes();
        const times = this.retries.times(Date.now());
        const same =
            shown.size === times.size &&
            [...times].every(([id, at]) => shown.get(id) === at);
        if (!same) this.retryTimes.set(times);
    }

    private tell(item: DownloadItem): void {
        // Once for a whole season: the list says it for each of the others.
        const now = Date.now();
        if (now - this.toldAt < NOTICE_EVERY_MS) return;
        this.toldAt = now;
        const translate = this.injector.get(TranslateService);
        void this.injector.get(LazySnackBar).open(
            translate.instant('DOWNLOADS.SPACE.NOTICE', {
                title: item.title,
                size: byteSizeText(translate, spaceNeeded(item) ?? 0),
            }),
            undefined,
            { duration: NOTICE_MS }
        );
    }
}
