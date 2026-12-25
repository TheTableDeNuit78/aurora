/**
 * The downloads on Aurora's taskbar icon (idea 197): it fills as they arrive,
 * turns yellow when they are paused and red when one failed. The red stays
 * until he comes back to Aurora, where the Downloads page says why. The icon
 * near the clock says the same (`tray-progress.ts`).
 */
import { getDatabase } from '../../database/connection';
import { showDownloadsNearClock } from '../../services/close-to-tray.service';
import { onDownloadUpdate } from './download-broadcast';
import {
    DownloadBatch,
    type IconDownload,
    type IconProgress,
    LEAST_SEEN,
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

/** What Windows draws under the taskbar icon. */
function barOf(shown: IconProgress | null): IconProgress | null {
    return shown && { ...shown, value: Math.max(LEAST_SEEN, shown.value) };
}

function isSame(one: IconProgress | null, other: IconProgress | null): boolean {
    return one?.mode === other?.mode && one?.value === other?.value;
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
        ) => Promise<IconDownload[]>,
        private readonly showNearClock: (shown: IconProgress | null) => void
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
        const before = this.shown;
        if (isSame(next, before)) return;
        this.shown = next;
        if (!isSame(barOf(next), barOf(before))) this.draw();
        this.showNearClock(next);
    }

    private redraw(): void {
        if (this.shown) this.draw();
    }

    private draw(): void {
        if (!this.window || this.window.isDestroyed()) return;
        const bar = barOf(this.shown);
        this.window.setProgressBar(bar?.value ?? -1, {
            mode: bar?.mode ?? 'none',
        });
    }
}

let icon: DownloadIcon | null = null;

export function showDownloadsOnIcon(win: IconWindow): void {
    if (!icon) {
        const created = new DownloadIcon(
            async (ids) => readIconDownloads(await getDatabase(), ids),
            showDownloadsNearClock
        );
        onDownloadUpdate(() => void created.refresh());
        icon = created;
    }
    icon.attachToWindow(win);
}
