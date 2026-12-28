import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import {
    AURORA_PC_DOWNLOADS_PATH,
    parseAuroraPcDownloads,
    type AuroraPcDownload,
    type AuroraPcDownloadAsk,
    type AuroraPcDownloadResult,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, timeout } from 'rxjs';
import type { DownloadStartInput } from './downloads.models';
import { PcFilmsService } from './pc-films.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import {
    isSourceBackendRequest,
    sourceConnection,
} from './source-sync/source-connection';

/** The PC looks up the address before it answers: past this, it is away. */
const PC_DOWNLOADS_TIMEOUT_MS = 10_000;
/** How often the phone asks how far it is, while something comes down. */
export const PC_DOWNLOADS_EVERY_MS = 3_000;
/** Paused, the PC may start it again by itself: once its film has been watched. */
export const PC_DOWNLOADS_PAUSED_EVERY_MS = 15_000;

const isMoving = ({ status }: AuroraPcDownload) =>
    status === 'queued' || status === 'downloading';

/** What the sheet writes of it; `percent` goes with it. */
export function pcDownloadTextKey(download: AuroraPcDownload): string {
    switch (download.status) {
        case 'queued':
            return 'DOWNLOADS.PC_QUEUED';
        case 'paused':
            return 'DOWNLOADS.PC_PAUSED';
        case 'failed':
            return 'DOWNLOADS.PC_FAILED';
        case 'downloading':
            return download.percent === null
                ? 'DOWNLOADS.PC_STARTED'
                : 'DOWNLOADS.PC_DOWNLOADING';
    }
}

/**
 * Idea 143: on the phone, the downloads of its PC — asked for, paused and
 * started again from there; the PC does it as its own button would. Nothing
 * is kept for later when the PC does not answer. Silent on the PC, which has
 * `DownloadsService`, and on a page no PC serves.
 */
@Injectable({ providedIn: 'root' })
export class PcDownloadsService {
    private readonly http = inject(HttpClient, { optional: true });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly pcFilms = inject(PcFilmsService);
    private readonly list = signal<readonly AuroraPcDownload[]>([]);
    private reading: Promise<void> | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private sheets = 0;

    /** Whether this page's downloads are its PC's. */
    available(): boolean {
        return this.url() !== null;
    }

    find(
        contentType: AuroraPcDownload['contentType'],
        xtreamId: number,
        playlistId: string | undefined
    ): AuroraPcDownload | undefined {
        return this.list().find(
            (download) =>
                download.xtreamId === xtreamId &&
                download.contentType === contentType &&
                download.playlistId === playlistId
        );
    }

    /**
     * Read now, then again while something comes down, or waits paused, and the
     * page is looked at; until the sheet that shows it calls what this returns.
     */
    watch(): () => void {
        if (!this.available()) return () => undefined;
        if (++this.sheets === 1)
            document.addEventListener('visibilitychange', this.onLookedAt);
        void this.read();
        return () => {
            if (--this.sheets > 0) return;
            document.removeEventListener('visibilitychange', this.onLookedAt);
            this.stopTimer();
        };
    }

    /** `null`: the PC did not answer. The list is up to date once it ends. */
    async start(
        order: DownloadStartInput
    ): Promise<AuroraPcDownloadResult | null> {
        const { contentType } = order;
        // The phone plays its replays from the provider alone.
        if (contentType !== 'vod' && contentType !== 'episode')
            return { success: false };
        return this.ask({ action: 'start', order: { ...order, contentType } });
    }

    pause(id: number): Promise<AuroraPcDownloadResult | null> {
        return this.ask({ action: 'pause', id });
    }

    /** The one that failed too: it goes on from where it stopped. */
    resume(id: number): Promise<AuroraPcDownloadResult | null> {
        return this.ask({ action: 'resume', id });
    }

    private async ask(
        asked: AuroraPcDownloadAsk
    ): Promise<AuroraPcDownloadResult | null> {
        const url = this.url();
        if (!url || !this.http) return null;
        let result: AuroraPcDownloadResult;
        try {
            result = await firstValueFrom(
                this.http
                    .post<AuroraPcDownloadResult>(url, asked)
                    .pipe(timeout(PC_DOWNLOADS_TIMEOUT_MS))
            );
        } catch {
            return null;
        }
        // One read under way may have left before the PC did it.
        await this.reading;
        await this.read();
        return result;
    }

    private read(): Promise<void> {
        this.reading ??= this.readOnce().finally(() => {
            this.reading = null;
            this.stopTimer();
            // Away for a moment (its Wi-Fi): the last list stands, asked again.
            const again = this.list().some(isMoving)
                ? PC_DOWNLOADS_EVERY_MS
                : this.list().some(({ status }) => status === 'paused')
                  ? PC_DOWNLOADS_PAUSED_EVERY_MS
                  : 0;
            if (this.sheets > 0 && again)
                this.timer = setTimeout(() => {
                    if (!document.hidden) void this.read();
                }, again);
        });
        return this.reading;
    }

    private async readOnce(): Promise<void> {
        const url = this.url();
        if (!url || !this.http) return;
        let now: AuroraPcDownload[];
        try {
            now = parseAuroraPcDownloads(
                await firstValueFrom(
                    this.http
                        .get<unknown>(url)
                        .pipe(timeout(PC_DOWNLOADS_TIMEOUT_MS))
                )
            );
        } catch {
            return;
        }
        // Finished: it is among the PC's films before it leaves this list, so
        // that « Télécharger sur le PC » does not come back in between. Last
        // seen paused too: the PC may have finished it between two reads.
        const left = this.list().some(
            (download) => !now.some(({ id }) => id === download.id)
        );
        if (left) await this.pcFilms.refresh();
        this.list.set(now);
    }

    private readonly onLookedAt = () => {
        if (!document.hidden) void this.read();
    };

    private stopTimer(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    /** `null` on the PC, and on a page no PC serves. */
    private url(): string | null {
        if (this.runtime.supportsDownloads) return null;
        const server = sourceConnection();
        const url = server && `${server.apiUrl}${AURORA_PC_DOWNLOADS_PATH}`;
        return url && isSourceBackendRequest(url) ? url : null;
    }
}
