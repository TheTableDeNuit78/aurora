/**
 * The downloads on Aurora's taskbar icon (idea 197): it fills as they arrive,
 * turns yellow when they are paused and red when one failed. The red stays
 * until he comes back to Aurora, where the Downloads page says why.
 */
import { getDatabase } from '../../database/connection';
import { onDownloadUpdate } from './download-broadcast';
import {
    DownloadBatch,
    type IconDownload,
    type IconProgress,
    readIconDownloads,
} from './download-icon-progress';

/**
 * Windows forgets the bar with the icon when Aurora hides near the clock, and
 * Electron 43 puts back only the thumbnail buttons. The icon returns a moment
 * after the window, so the bar is drawn at once, then again.
 */
export const ICON_BACK_MS = 1_000;

/** The slice of `Electron.BrowserWindow` this needs. */
export interface IconWindow {
    isDestroyed(): boolean;
    setProgressBar(
        value: number,
        options: { mode: IconProgress['mode'] | 'none' }
    ): void;
    on(event: 'show', listener: () => void): unknown;
    on(event: 'focus', listener: () => void): unknown;
}

export class DownloadIcon {
    private readonly batch = new DownloadBatch();
    private window: IconWindow | null = null;
    private shown: IconProgress | null = null;
    private reading = false;
    private changedMeanwhile = false;

    constructor(
        private readonly readDownloads: (
            ids: readonly number[]
        ) => Promise<IconDownload[]>
    ) {}

    /** The live window; a rebuilt one takes the place of the one before. */
    attachToWindow(win: IconWindow): void {
        this.window = win;
        win.on('show', () => {
            this.redraw();
            setTimeout(() => this.redraw(), ICON_BACK_MS).unref();
        });
        win.on('focus', () => {
            if (this.batch.seeFailures()) void this.refresh();
        });
        this.redraw();
    }

    /** One read at a time; what changes during it is read right after. */
    async refresh(): Promise<void> {
        this.changedMeanwhile = true;
        if (this.reading) return;
        this.reading = true;
        try {
            while (this.changedMeanwhile) {
                this.changedMeanwhile = false;
                this.show(
                    this.batch.read(
                        await this.readDownloads(this.batch.awaited)
                    )
                );
            }
        } catch (error) {
            console.error('[Downloads] The icon could not be updated:', error);
        } finally {
            this.reading = false;
        }
    }

    private show(next: IconProgress | null): void {
        if (
            next?.mode === this.shown?.mode &&
            next?.value === this.shown?.value
        ) {
            return;
        }
        this.shown = next;
        this.draw();
    }

    private redraw(): void {
        if (this.shown) this.draw();
    }

    private draw(): void {
        if (!this.window || this.window.isDestroyed()) return;
        this.window.setProgressBar(this.shown?.value ?? -1, {
            mode: this.shown?.mode ?? 'none',
        });
    }
}

let icon: DownloadIcon | null = null;

export function showDownloadsOnIcon(win: IconWindow): void {
    if (!icon) {
        const created = new DownloadIcon(async (ids) =>
            readIconDownloads(await getDatabase(), ids)
        );
        onDownloadUpdate(() => void created.refresh());
        icon = created;
    }
    icon.attachToWindow(win);
}
