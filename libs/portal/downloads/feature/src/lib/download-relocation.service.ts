import { inject, Injectable, signal } from '@angular/core';
import { DownloadsService } from '@iptvnator/services';
import type {
    ElectronDownloadFoundFile,
    ElectronDownloadRelocationProgress,
    ElectronDownloadRelocationResult,
} from '@iptvnator/shared/interfaces';

/**
 * « Déplacer vers… » and « Retrouver… » (idea 145): the page names
 * downloads, Electron opens Windows' own dialog and answers what became of
 * them. Kept for the whole app: a copy to another disk goes on when the page
 * is left, and its progress is still there on the way back. Never throws.
 * Lives beside the page, its only reader: not in the startup files.
 */
@Injectable({ providedIn: 'root' })
export class DownloadRelocationService {
    private readonly downloads = inject(DownloadsService);
    private readonly copy = signal<ElectronDownloadRelocationProgress | null>(
        null
    );
    private moving = false;

    /** The copy under way; null at rest, and for a move on one disk. */
    readonly progress = this.copy.asReadonly();

    /** An Electron that knows how to move the files. */
    canRelocate(): boolean {
        return (
            this.downloads.isAvailable() &&
            typeof window.electron?.downloadsRelocateFiles === 'function'
        );
    }

    async relocate(
        ids: readonly number[]
    ): Promise<ElectronDownloadRelocationResult> {
        const move = this.canRelocate()
            ? window.electron.downloadsRelocateFiles
            : undefined;
        if (!move) return { outcome: 'unavailable' };
        // Said here: a second ask must not close the first one's listener.
        if (this.moving) return { outcome: 'busy' };
        this.moving = true;
        const stopListening = window.electron.onDownloadsRelocateProgress?.(
            (progress) => this.copy.set(progress)
        );
        try {
            return await move([...ids]);
        } catch (error) {
            console.error(
                '[DownloadRelocationService] Moving files failed:',
                error
            );
            return { outcome: 'unavailable' };
        } finally {
            stopListening?.();
            this.copy.set(null);
            this.moving = false;
        }
    }

    /** « Arrêter »: the answer of `relocate` says what had moved. */
    async stop(): Promise<void> {
        try {
            await window.electron?.downloadsStopRelocation?.();
        } catch (error) {
            console.error(
                '[DownloadRelocationService] Stopping the move failed:',
                error
            );
        }
    }

    async findFile(downloadId: number): Promise<ElectronDownloadFoundFile> {
        const find = this.canRelocate()
            ? window.electron.downloadsFindFile
            : undefined;
        if (!find) return { outcome: 'unavailable' };
        try {
            return await find(downloadId);
        } catch (error) {
            console.error(
                '[DownloadRelocationService] Finding a file failed:',
                error
            );
            return { outcome: 'unavailable' };
        }
    }
}
