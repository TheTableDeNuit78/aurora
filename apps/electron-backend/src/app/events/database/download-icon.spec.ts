/**
 * Idea 197: the downloads on Aurora's taskbar icon. Its rows are read from a
 * real SQLite base in `download-queue-order.sqlite.spec.ts`.
 */
import { getDatabase } from '../../database/connection';
import { showDownloadsNearClock } from '../../services/close-to-tray.service';
import { broadcastDownloadUpdate } from './download-broadcast';
import {
    DownloadIcon,
    ICON_BACK_MS,
    showDownloadsOnIcon,
} from './download-icon';
import type { IconDownload } from './download-icon-progress';

jest.mock('../../database/connection', () => ({ getDatabase: jest.fn() }));
jest.mock('../../services/close-to-tray.service', () => ({
    showDownloadsNearClock: jest.fn(),
}));

const row = (
    id: number,
    status: string,
    bytesDownloaded: number | null = 0,
    totalBytes: number | null = null
): IconDownload => ({ id, status, bytesDownloaded, totalBytes });

function fakeWindow() {
    const listeners: Record<string, () => void> = {};
    return {
        isDestroyed: jest.fn(() => false),
        setProgressBar: jest.fn(),
        on: (event: string, listener: () => void) => {
            listeners[event] = listener;
        },
        emit: (event: 'show' | 'focus') => listeners[event](),
    };
}

/** The icon, its window, and the rows its next read finds. */
function setUp() {
    let rows: IconDownload[] = [];
    const read = jest.fn(async (_ids: readonly number[]) => rows);
    const nearClock = jest.fn();
    const icon = new DownloadIcon(read, nearClock);
    const win = fakeWindow();
    icon.attachToWindow(win);
    return {
        icon,
        nearClock,
        read,
        win,
        /** The rows change; returns what the icon shows then. */
        now: async (...next: IconDownload[]) => {
            rows = next;
            await icon.refresh();
            return win.setProgressBar.mock.lastCall;
        },
    };
}

const NOTHING = [-1, { mode: 'none' }];
const RED = [1, { mode: 'error' }];

describe('the downloads on the taskbar icon', () => {
    it('fills once for those asked for together, each for the same share', async () => {
        const { nearClock, now, read, win } = setUp();

        expect(
            await now(row(1, 'downloading', 50, 100), row(2, 'queued'))
        ).toEqual([0.25, { mode: 'normal' }]);
        // The first one done, however small: half of what was asked for.
        expect(
            await now(
                row(1, 'completed', 100, 100),
                row(2, 'downloading', 0, 9000)
            )
        ).toEqual([0.5, { mode: 'normal' }]);
        // Taken off the list once on the disk: the icon does not go back.
        expect(await now(row(2, 'downloading', 4500, 9000))).toEqual([
            0.75,
            { mode: 'normal' },
        ]);
        expect(read).toHaveBeenLastCalledWith([2]);
        // A cancelled one no longer counts.
        expect(
            await now(row(2, 'downloading', 4500, 9000), row(3, 'queued'))
        ).toEqual([0.5, { mode: 'normal' }]);
        expect(
            await now(row(2, 'downloading', 4500, 9000), row(3, 'canceled'))
        ).toEqual([0.75, { mode: 'normal' }]);

        expect(await now(row(2, 'completed', 9000, 9000))).toEqual(NOTHING);
        // The next one starts from zero, just enough to be seen.
        expect(await now(row(4, 'downloading', 0, 100))).toEqual([
            0.08,
            { mode: 'normal' },
        ]);
        // The same bar is not drawn again; near the clock, where the icon
        // also says it in figures, the true share is given each time.
        expect(nearClock).toHaveBeenLastCalledWith({
            value: 0,
            mode: 'normal',
        });
        win.setProgressBar.mockClear();
        nearClock.mockClear();
        await now(row(4, 'downloading', 1, 100));
        await now(row(4, 'downloading', 1, 100));
        expect(win.setProgressBar).not.toHaveBeenCalled();
        expect(nearClock.mock.calls).toEqual([
            [{ value: 0.01, mode: 'normal' }],
        ]);
        await now(row(4, 'completed', 100, 100));
        expect(nearClock).toHaveBeenLastCalledWith(null);
    });

    it('only says that it works while no size is known', async () => {
        const { now } = setUp();

        expect(await now(row(1, 'downloading', 700))).toEqual([
            1,
            { mode: 'indeterminate' },
        ]);
        expect(await now(row(1, 'completed', 900))).toEqual(NOTHING);
    });

    it('turns yellow when they are paused, never for one paused before this launch', async () => {
        const { now, win } = setUp();

        await now(row(9, 'paused', 60, 100), row(8, 'failed'));
        expect(win.setProgressBar).not.toHaveBeenCalled();

        await now(row(1, 'downloading', 30, 100));
        expect(await now(row(1, 'paused', 30, 100))).toEqual([
            0.3,
            { mode: 'paused' },
        ]);
        // Another one runs: the icon goes on filling.
        expect(
            await now(row(1, 'paused', 30, 100), row(2, 'downloading', 10, 100))
        ).toEqual([0.2, { mode: 'normal' }]);
        expect(await now()).toEqual(NOTHING);
    });

    it('turns red when one failed and nothing runs any more, until he is back in Aurora', async () => {
        const { now, win } = setUp();

        await now(row(1, 'downloading', 30, 100), row(2, 'queued'));
        expect(
            await now(row(1, 'failed'), row(2, 'downloading', 40, 100))
        ).toEqual([0.4, { mode: 'normal' }]);
        expect(await now(row(1, 'failed'), row(2, 'paused', 40, 100))).toEqual(
            RED
        );

        win.emit('focus');
        await new Promise(setImmediate);
        expect(win.setProgressBar).toHaveBeenLastCalledWith(0.4, {
            mode: 'paused',
        });

        await now(row(2, 'downloading', 40, 100));
        expect(await now(row(2, 'failed'))).toEqual(RED);
        // Tried again: it is under way, no longer failed.
        expect(await now(row(2, 'downloading', 50, 100))).toEqual([
            0.5,
            { mode: 'normal' },
        ]);
    });

    it('is drawn again when the window comes back from the notification area', async () => {
        const { icon, now, win } = setUp();
        win.emit('show');
        expect(win.setProgressBar).not.toHaveBeenCalled();
        const bar = await now(row(1, 'downloading', 30, 100));

        jest.useFakeTimers();
        try {
            win.setProgressBar.mockClear();
            win.emit('show');
            expect(win.setProgressBar.mock.calls).toEqual([bar]);
            // Windows makes the icon a moment after the window.
            jest.advanceTimersByTime(ICON_BACK_MS);
            expect(win.setProgressBar.mock.calls).toEqual([bar, bar]);
        } finally {
            jest.useRealTimers();
        }

        // A rebuilt window has a new icon, and the old one is left alone.
        const rebuilt = fakeWindow();
        icon.attachToWindow(rebuilt);
        expect(rebuilt.setProgressBar.mock.calls).toEqual([bar]);
        rebuilt.isDestroyed.mockReturnValue(true);
        await now(row(1, 'paused', 30, 100));
        expect(rebuilt.setProgressBar).toHaveBeenCalledTimes(1);
    });

    it('reads once more, not once each, for what changes during a read', async () => {
        const answers: Array<(rows: IconDownload[]) => void> = [];
        const read = jest.fn(
            () =>
                new Promise<IconDownload[]>((resolve) => answers.push(resolve))
        );
        const icon = new DownloadIcon(read, jest.fn());
        const win = fakeWindow();
        icon.attachToWindow(win);

        const first = icon.refresh();
        void icon.refresh();
        void icon.refresh();
        expect(read).toHaveBeenCalledTimes(1);
        answers[0]([row(1, 'downloading', 30, 100)]);
        await new Promise(setImmediate);
        expect(read).toHaveBeenCalledTimes(2);
        answers[1]([row(1, 'completed', 100, 100)]);
        await first;
        expect(read).toHaveBeenCalledTimes(2);
        expect(win.setProgressBar).toHaveBeenLastCalledWith(-1, {
            mode: 'none',
        });
    });

    it('follows every change the app announces, and outlives a base that fails', async () => {
        const where = jest.fn(async () => [row(1, 'downloading', 30, 100)]);
        jest.mocked(getDatabase).mockResolvedValue({
            select: () => ({ from: () => ({ where }) }),
        } as never);
        const failed = jest.spyOn(console, 'error').mockImplementation();
        const win = fakeWindow();
        showDownloadsOnIcon(win);
        // Nothing opens the base before a download changes.
        expect(getDatabase).not.toHaveBeenCalled();

        where.mockRejectedValueOnce(new Error('closed'));
        broadcastDownloadUpdate();
        await new Promise(setImmediate);
        expect(failed).toHaveBeenCalledTimes(1);
        expect(win.setProgressBar).not.toHaveBeenCalled();

        broadcastDownloadUpdate();
        await new Promise(setImmediate);
        expect(win.setProgressBar).toHaveBeenLastCalledWith(0.3, {
            mode: 'normal',
        });
        expect(showDownloadsNearClock).toHaveBeenLastCalledWith({
            value: 0.3,
            mode: 'normal',
        });
        failed.mockRestore();
    });
});
