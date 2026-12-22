import { inject, Injectable } from '@angular/core';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { DownloadsService } from './downloads.service';

/**
 * « Tester le débit » (Hugo, 17 Nov 2026 at 11:12): asks Electron to read the
 * latest finished film or episode of the source ('' = every source) for a few
 * seconds. Never throws to the page. Kept apart from DownloadsService, which
 * is at the project's file-size limit.
 */
@Injectable({ providedIn: 'root' })
export class DownloadSpeedTestService {
    private readonly downloads = inject(DownloadsService);

    async run(playlistId?: string): Promise<ElectronDownloadSpeedTestResult> {
        const test = this.downloads.isAvailable()
            ? window.electron.downloadsSpeedTest
            : undefined;
        if (!test) return { ok: false, reason: 'failed' };
        try {
            return await test(playlistId || undefined);
        } catch (error) {
            console.error(
                '[DownloadSpeedTestService] Speed test failed:',
                error
            );
            return { ok: false, reason: 'failed' };
        }
    }
}
