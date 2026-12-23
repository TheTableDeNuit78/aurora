import type { Injector, Signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { spaceNeeded } from '@iptvnator/shared/interfaces';
import { byteSizeText } from './byte-size/byte-size-text';
import { DownloadPlaceService } from './download-place.service';
import type { DownloadItem } from './downloads.models';
import { LazySnackBar } from './lazy-snack-bar/lazy-snack-bar';

export const SPACE_CHECK_EVERY_MS = 20_000;
/** Long enough to read the title and the size. */
const NOTICE_MS = 8_000;
const NOTICE_EVERY_MS = 60_000;

export interface WaitingDownloads {
    readonly downloads: Signal<DownloadItem[]>;
    resumeDownload(id: number): Promise<unknown>;
}

/**
 * Idea 132: resumes the downloads the engine paused for want of room, once
 * their disk has it again. Here rather than in the engine, which does not know
 * whether a film is playing.
 */
export class DownloadSpaceWatch {
    private readonly place: DownloadPlaceService;
    private timer: ReturnType<typeof setInterval> | null = null;
    private asking = false;
    private toldAt = Number.NEGATIVE_INFINITY;
    // The user comes back from the Explorer, where room was just made.
    private readonly onFocus = () => void this.resumeReady();

    constructor(
        private readonly owner: WaitingDownloads,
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
        const waiting = list.filter((item) => spaceNeeded(item) !== null);
        if (waiting.length === 0) {
            this.stop();
            return;
        }
        if (this.timer === null) {
            this.timer = setInterval(this.onFocus, SPACE_CHECK_EVERY_MS);
            window.addEventListener('focus', this.onFocus);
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
        window.removeEventListener('focus', this.onFocus);
    }

    private async resumeReady(): Promise<void> {
        if (this.asking || this.place.taken()) return;
        this.asking = true;
        try {
            const space = await window.electron?.downloadsDiskSpace?.();
            for (const id of space?.ready ?? []) {
                // Meanwhile a film may have started, or the user cancelled it.
                const item = this.owner.downloads().find((d) => d.id === id);
                if (this.place.taken()) return;
                if (item && spaceNeeded(item) !== null) {
                    await this.owner.resumeDownload(id);
                }
            }
        } catch (error) {
            console.error('[Downloads] Could not read the free space:', error);
        } finally {
            this.asking = false;
        }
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
