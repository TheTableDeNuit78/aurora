import { inject, Injectable } from '@angular/core';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { downloader } from './downloader';
import { DownloadsService } from './downloads.service';
import { StreamProbeService } from './stream-probe.service';

/**
 * « Tester le débit » (Hugo, 17 Nov 2026 at 11:12): asks Electron to read the
 * latest finished film or episode of the source ('' = every source) for a few
 * seconds. Never throws to the page. Kept apart from DownloadsService, which
 * is at the project's file-size limit.
 */
@Injectable({ providedIn: 'root' })
export class DownloadSpeedTestService {
    private readonly downloads = inject(DownloadsService);
    private readonly streams = inject(StreamProbeService);

    /**
     * `orCatalogue` (4-19, « Santé des serveurs »): a film of the account's
     * catalogue when it finished no download.
     */
    async run(
        playlistId?: string,
        { orCatalogue = false } = {}
    ): Promise<ElectronDownloadSpeedTestResult> {
        const test = this.downloads.isAvailable()
            ? downloader().downloadsSpeedTest
            : undefined;
        if (!test) return { ok: false, reason: 'failed' };
        try {
            const result = orCatalogue
                ? await test(playlistId || undefined, true)
                : await test(playlistId || undefined);
            // The provider still counts this stream a few minutes: noted as
            // ours, or ▶ right after the test would say « Compte plein ».
            if (result.ok && result.url) this.streams.noteStream(result.url);
            return result;
        } catch (error) {
            console.error(
                '[DownloadSpeedTestService] Speed test failed:',
                error
            );
            return { ok: false, reason: 'failed' };
        }
    }

    /** Cuts the test under way, its place on the account freed at once. */
    cancel(): void {
        if (!this.downloads.isAvailable()) return;
        void downloader()
            .downloadsCancelSpeedTest?.()
            .catch(() => undefined);
    }
}
