import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DownloadsService, type DownloadStartInput } from '@iptvnator/services';
import { TranslateService } from '@ngx-translate/core';

@Injectable({ providedIn: 'root' })
export class EpgArchiveDownloadService {
    private readonly downloads = inject(DownloadsService);
    private readonly snackbar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly pending = new Set<string>();

    /** `resolve`: its address, or on the phone each one it may be at. */
    async start(
        input: Omit<DownloadStartInput, 'url' | 'otherUrls' | 'contentType'>,
        resolve: () => Promise<string | readonly string[]>
    ): Promise<void> {
        if (!this.downloads.isAvailable()) return;
        const key = JSON.stringify([
            input.playlistId,
            input.xtreamId,
            input.catchup?.startTimestamp,
            input.catchup?.stopTimestamp,
        ]);
        if (this.pending.has(key)) return;
        this.pending.add(key);
        let message = 'ARCHIVE_DOWNLOAD_FAILED';
        try {
            const found = await resolve();
            const [url, ...otherUrls] =
                typeof found === 'string' ? [found] : found;
            const parsed = new URL(url);
            let hls = false;
            parsed.searchParams.forEach((value) => {
                if (/^m3u8$/i.test(value)) hls = true;
            });
            if (/\.m3u8$/i.test(parsed.pathname) || hls) {
                message = 'ARCHIVE_DOWNLOAD_TS_ONLY';
            } else {
                const result = await this.downloads.startDownload({
                    ...input,
                    url,
                    ...(otherUrls.length ? { otherUrls } : {}),
                    contentType: 'catchup',
                });
                if (result.success) message = 'ARCHIVE_DOWNLOAD_QUEUED';
                else if (
                    result.reason === 'already-in-progress' ||
                    result.reason === 'already-downloaded'
                ) {
                    message = 'ARCHIVE_DOWNLOAD_EXISTS';
                }
            }
        } catch {
            // Neither URLs nor provider error messages are suitable for a toast.
        } finally {
            this.pending.delete(key);
        }
        this.snackbar.open(
            this.translate.instant(`EPG.PROGRAM_DIALOG.${message}`),
            undefined,
            { duration: 5000 }
        );
    }
}
