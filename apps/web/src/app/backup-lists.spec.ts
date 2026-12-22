import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import { auroraHomeHiddenMark } from '@iptvnator/shared/interfaces/aurora-sync';
import {
    BACKUP_LISTS_EVERY_MS,
    mergeHomeHidden,
    startBackupLists,
    type BackupListsBridge,
    type BackupListsHost,
} from './backup-lists';
import { provideBackupLists } from './backup-lists.provider';

const HOME = AURORA_HOME_HIDDEN_STORAGE_KEY;
const VOD = 'aurora-muted-titles-1-vod';
const LIVE = 'aurora-muted-titles-1-live';

/** The promises of a round settled (the timers are fake, the promises not). */
async function settle(): Promise<void> {
    // The provider loads `backup-lists.ts` on demand: its import resolved first.
    await import('./backup-lists');
    for (let index = 0; index < 10; index++) await Promise.resolve();
}

/** One round of the timer, then its promises. */
async function round(times = 1): Promise<void> {
    jest.advanceTimersByTime(BACKUP_LISTS_EVERY_MS * times);
    await settle();
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43): the ⚠ titles and the
 * titles taken off the Home page handed to the backup from the PC's window,
 * and taken back on a PC that had none of them.
 */
describe('provideBackupLists (3R-FIREBASE-TOUT-PETIT)', () => {
    const original = window.electron;
    let keep: jest.Mock;
    let read: jest.Mock;
    let onRestored: jest.Mock;
    let stopRestored: jest.Mock;
    let restored: (() => void) | undefined;
    let homeEvents: jest.Mock;

    const bridge = (): BackupListsBridge => ({
        firebaseBackupKeepLists: keep,
        firebaseBackupReadLists: read,
        onFirebaseBackupSettingsRestored: onRestored,
    });

    function start(): void {
        window.electron = {
            ...original,
            ...bridge(),
        } as typeof window.electron;
        TestBed.configureTestingModule({ providers: [provideBackupLists()] });
        TestBed.inject(EnvironmentInjector);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        keep = jest.fn(() => Promise.resolve());
        read = jest.fn(() => Promise.resolve({}));
        stopRestored = jest.fn();
        restored = undefined;
        onRestored = jest.fn((callback: () => void) => {
            restored = callback;
            return stopRestored;
        });
        homeEvents = jest.fn();
        window.addEventListener(AURORA_HOME_HIDDEN_EVENT, homeEvents);
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.removeEventListener(AURORA_HOME_HIDDEN_EVENT, homeEvents);
        window.electron = original;
        jest.useRealTimers();
        localStorage.clear();
    });

    // 3R-FIREBASE-VIDER-ACCUEIL-F5: a PC with lists of its own listened to no
    // read-back (`onRestored` never called) — the other PC's « Vider » never
    // came in. It now reads back at the launch and at each read-back.
    it('hands the lists this PC has at the launch once, nothing again while they stay, and listens to every read-back', async () => {
        localStorage.setItem(VOD, '[3,1]');
        localStorage.setItem(LIVE, '[9]');
        localStorage.setItem(HOME, '["a"]');
        localStorage.setItem('aurora-other', 'x');
        start();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        expect(keep.mock.calls[0][0]).toEqual({
            muted: { [VOD]: '[3,1]', [LIVE]: '[9]' },
            homeHidden: '["a"]',
        });
        await round();
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);
        expect(onRestored).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(HOME)).toBe('["a"]');
    });

    it('hands a list again once its text moved, with the new text', async () => {
        localStorage.setItem(VOD, '[1]');
        localStorage.setItem(HOME, '["a"]');
        start();
        await settle();
        localStorage.setItem(VOD, '[1,2]');
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({
            muted: { [VOD]: '[1,2]' },
            homeHidden: '["a"]',
        });
    });

    it('hands nothing when this PC has no list at all', async () => {
        start();
        await settle();
        await round(2);
        expect(keep).not.toHaveBeenCalled();
    });

    it('hands the lists again at the next round when the base refused them', async () => {
        localStorage.setItem(VOD, '[1]');
        localStorage.setItem(HOME, '["a"]');
        keep.mockRejectedValueOnce(new Error('closed'));
        start();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual(keep.mock.calls[0][0]);
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
    });

    it('hands the lists one round at a time while a hand-over is still on its way', async () => {
        localStorage.setItem(VOD, '[1]');
        localStorage.setItem(HOME, '["a"]');
        const first = deferred<void>();
        keep.mockReturnValueOnce(first.promise);
        start();
        await settle();
        localStorage.setItem(VOD, '[1,2]');
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        first.resolve();
        await settle();
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({
            muted: { [VOD]: '[1,2]' },
            homeHidden: '["a"]',
        });
    });

    it('a PC with no ⚠ titles takes those read back — the checker’s keys only — and keeps its own Home list', async () => {
        localStorage.setItem(HOME, '["mine"]');
        read.mockResolvedValue({
            muted: {
                [VOD]: '[3]',
                [LIVE]: 5,
                'other-key': '[1]',
                'aurora-muted-titles-2-series': 'not json',
            },
            homeHidden: '["theirs"]',
        });
        start();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(VOD)).toBe('[3]');
        expect(localStorage.getItem(LIVE)).toBeNull();
        expect(localStorage.getItem('other-key')).toBeNull();
        expect(localStorage.getItem('aurora-muted-titles-2-series')).toBeNull();
        expect(localStorage.getItem(HOME)).toBe('["mine"]');
        expect(homeEvents).not.toHaveBeenCalled();
        expect(keep.mock.calls[0][0]).toEqual({ homeHidden: '["mine"]' });
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({
            muted: { [VOD]: '[3]' },
            homeHidden: '["mine"]',
        });
    });

    // 3R-FIREBASE-VIDER-ACCUEIL-F5: handed at once (the Home list moved),
    // where it waited for the next round (30 s).
    it('a new PC takes both lists, tells its Home page, and hands back the very same lists at once, once', async () => {
        const kept = {
            muted: { [VOD]: '[3]', [LIVE]: '[4]' },
            homeHidden: '["theirs"]',
        };
        read.mockResolvedValue(kept);
        start();
        await settle();
        expect(localStorage.getItem(VOD)).toBe('[3]');
        expect(localStorage.getItem(LIVE)).toBe('[4]');
        expect(localStorage.getItem(HOME)).toBe('["theirs"]');
        expect(homeEvents).toHaveBeenCalledTimes(1);
        expect(keep).toHaveBeenCalledTimes(1);
        // The same texts: the base writes nothing (backup-lists.spec.ts).
        expect(keep.mock.calls[0][0]).toEqual(kept);
        await round(3);
        expect(keep).toHaveBeenCalledTimes(1);
    });

    it('never replaces a list written on this PC since the launch', async () => {
        const answer = deferred<unknown>();
        read.mockReturnValueOnce(answer.promise);
        start();
        await settle();
        localStorage.setItem(VOD, '[8]');
        answer.resolve({ muted: { [VOD]: '[3]', [LIVE]: '[4]' } });
        await settle();
        expect(localStorage.getItem(VOD)).toBe('[8]');
        expect(localStorage.getItem(LIVE)).toBe('[4]');
    });

    it('reads back again after each read-back of the backup, never over what it took', async () => {
        start();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        expect(onRestored).toHaveBeenCalledTimes(1);
        read.mockResolvedValueOnce({ homeHidden: '["x"]' });
        restored?.();
        await settle();
        expect(read).toHaveBeenCalledTimes(2);
        expect(localStorage.getItem(HOME)).toBe('["x"]');
        read.mockResolvedValueOnce({ homeHidden: '["y"]' });
        restored?.();
        await settle();
        expect(read).toHaveBeenCalledTimes(3);
        expect(localStorage.getItem(HOME)).toBe('["x"]');
        expect(homeEvents).toHaveBeenCalledTimes(1);
    });

    it('swallows a read-back that fails, and asks again at the next one', async () => {
        read.mockRejectedValueOnce(new Error('closed'));
        start();
        await settle();
        expect(localStorage.length).toBe(0);
        read.mockResolvedValueOnce({ muted: { [VOD]: '[3]' } });
        restored?.();
        await settle();
        expect(localStorage.getItem(VOD)).toBe('[3]');
    });

    it('stops its rounds and its listening when the app goes away', async () => {
        localStorage.setItem(VOD, '[1]');
        start();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        expect(stopRestored).toHaveBeenCalledTimes(1);
        localStorage.setItem(VOD, '[1,2]');
        await round(2);
        expect(keep).toHaveBeenCalledTimes(1);
    });

    // backup-lists.ts loads on demand (the start-up bytes' ratchet): a window
    // gone before it loaded starts nothing — no hand-over, no read-back, no
    // listening left behind.
    it('starts nothing when the app goes away before its code loaded', async () => {
        localStorage.setItem(VOD, '[1]');
        start();
        TestBed.resetTestingModule();
        await settle();
        await round(2);
        expect(keep).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(onRestored).not.toHaveBeenCalled();
    });

    it('in a browser (no bridge), starts nothing — not even its code on its storage', async () => {
        localStorage.setItem(VOD, '[1]');
        const listened = jest.spyOn(document, 'addEventListener');
        const storageRead = jest.spyOn(window, 'localStorage', 'get');
        window.electron = undefined as unknown as typeof window.electron;
        TestBed.configureTestingModule({ providers: [provideBackupLists()] });
        expect(() => TestBed.inject(EnvironmentInjector)).not.toThrow();
        await settle();
        await round(2);
        expect(
            listened.mock.calls.some(([type]) => type === 'visibilitychange')
        ).toBe(false);
        expect(keep).not.toHaveBeenCalled();
        // The bridge is checked before anything loads: the storage is never
        // handed to a start that has nothing to talk to.
        expect(storageRead).not.toHaveBeenCalled();
        storageRead.mockRestore();
        listened.mockRestore();
    });
});

describe('startBackupLists: the window hiding', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
        localStorage.clear();
    });

    it('hands the moved lists when the window hides, and nothing once stopped', async () => {
        const keep = jest.fn(() => Promise.resolve());
        const target = new EventTarget();
        const removed = jest.fn(target.removeEventListener.bind(target));
        const page = {
            visibilityState: 'visible' as DocumentVisibilityState,
            addEventListener: target.addEventListener.bind(target),
            removeEventListener: removed,
        };
        const host: BackupListsHost = {
            storage: localStorage,
            window,
            document: page as unknown as BackupListsHost['document'],
        };
        localStorage.setItem(VOD, '[1]');
        localStorage.setItem(HOME, '["a"]');
        const stop = startBackupLists({ firebaseBackupKeepLists: keep }, host);
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);

        localStorage.setItem(VOD, '[1,2]');
        target.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);

        page.visibilityState = 'hidden';
        target.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
        expect((keep.mock.calls[1] as unknown[])[0]).toEqual({
            muted: { [VOD]: '[1,2]' },
            homeHidden: '["a"]',
        });

        expect(jest.getTimerCount()).toBe(1);
        stop();
        expect(jest.getTimerCount()).toBe(0);
        expect(removed).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function)
        );
        localStorage.setItem(VOD, '[7]');
        target.dispatchEvent(new Event('visibilitychange'));
        await round(2);
        expect(keep).toHaveBeenCalledTimes(2);
    });

    it('stops listening to the Home list once stopped', async () => {
        const keep = jest.fn(() => Promise.resolve());
        localStorage.setItem(HOME, '["a"]');
        const stop = startBackupLists(
            { firebaseBackupKeepLists: keep },
            { storage: localStorage, window, document }
        );
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        stop();
        localStorage.setItem(HOME, '["a","b"]');
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
    });

    it('does nothing with a bridge that has neither command', () => {
        const stop = startBackupLists(
            {},
            {
                storage: localStorage,
                window,
                document,
            }
        );
        expect(jest.getTimerCount()).toBe(0);
        expect(() => stop()).not.toThrow();
    });
});

/** Enough turns for the merge and its promises. */
async function settleMerge(): Promise<void> {
    for (let index = 0; index < 50; index++) await Promise.resolve();
}

/**
 * 3R-FIREBASE-VIDER-ACCUEIL-F5 (Hugo, 8 Dec 2026: « sur accueil j'aivide sur
 * l'un mais sur l'autre j'ai encore un film l'epreuve du feu faudrait faire
 * gaffe si ca prend bientout les films , serie direct ect dans accueil quand
 * je vide »): « Vider » on one PC takes the titles off the other's Home too.
 */
describe('startBackupLists: the Home marks of both PCs (3R-FIREBASE-VIDER-ACCUEIL-F5)', () => {
    const ACCOUNT = 'acc-1';
    const mark = (title: string, second: number) =>
        auroraHomeHiddenMark(ACCOUNT, title, second);
    let keep: jest.Mock;
    let read: jest.Mock;
    let restored: (() => void) | undefined;
    let homeEvents: jest.Mock;
    let stop: (() => void) | undefined;

    const begin = (): void => {
        stop = startBackupLists(
            {
                firebaseBackupKeepLists: keep,
                firebaseBackupReadLists: read,
                // Exactly the bridge's type: its callback gets the settings.
                onFirebaseBackupSettingsRestored: (
                    callback: Parameters<
                        NonNullable<
                            BackupListsBridge['onFirebaseBackupSettingsRestored']
                        >
                    >[0]
                ) => {
                    restored = () => callback({});
                    return () => undefined;
                },
            },
            { storage: localStorage, window, document }
        );
    };

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        keep = jest.fn(() => Promise.resolve());
        read = jest.fn(() => Promise.resolve({}));
        restored = undefined;
        stop = undefined;
        homeEvents = jest.fn();
        window.addEventListener(AURORA_HOME_HIDDEN_EVENT, homeEvents);
    });

    afterEach(() => {
        stop?.();
        window.removeEventListener(AURORA_HOME_HIDDEN_EVENT, homeEvents);
        jest.useRealTimers();
        localStorage.clear();
    });

    it("merges the other PC's newer marks into its own list, keeps its device marks, tells its Home page and hands the list at once", async () => {
        localStorage.setItem(HOME, JSON.stringify(['mine', mark('movie:1', 100)]));
        read.mockResolvedValue({
            homeHidden: JSON.stringify([
                'theirs',
                mark('movie:1', 200),
                mark('series:7', 50),
            ]),
        });
        begin();
        await settleMerge();
        expect(JSON.parse(localStorage.getItem(HOME) ?? 'null')).toEqual([
            'mine',
            mark('series:7', 50),
            mark('movie:1', 200),
        ]);
        expect(homeEvents).toHaveBeenCalledTimes(1);
        // Once at the launch, once at once for the merged list.
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({
            homeHidden: localStorage.getItem(HOME),
        });
    });

    it('merges again at each read-back of the backup, not only at the launch', async () => {
        localStorage.setItem(HOME, JSON.stringify([mark('movie:1', 100)]));
        begin();
        await settleMerge();
        expect(read).toHaveBeenCalledTimes(1);
        read.mockResolvedValueOnce({
            homeHidden: JSON.stringify([mark('live:845452', 300)]),
        });
        restored?.();
        await settleMerge();
        expect(read).toHaveBeenCalledTimes(2);
        expect(JSON.parse(localStorage.getItem(HOME) ?? 'null')).toEqual([
            mark('movie:1', 100),
            mark('live:845452', 300),
        ]);
        expect(homeEvents).toHaveBeenCalledTimes(1);
    });

    it('a read-back with nothing newer writes nothing and tells nothing', async () => {
        const own = JSON.stringify([mark('movie:1', 200)]);
        localStorage.setItem(HOME, own);
        read.mockResolvedValue({
            homeHidden: JSON.stringify([mark('movie:1', 100), 'theirs']),
        });
        const written = jest.spyOn(Storage.prototype, 'setItem');
        begin();
        await settleMerge();
        expect(localStorage.getItem(HOME)).toBe(own);
        expect(written).not.toHaveBeenCalled();
        expect(homeEvents).not.toHaveBeenCalled();
        expect(keep).toHaveBeenCalledTimes(1);
        written.mockRestore();
    });

    it('« Vider » here (the Home list moved, its event) is handed to the base at once, not 30 s later', async () => {
        localStorage.setItem(HOME, '["a"]');
        begin();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        localStorage.setItem(HOME, '["a","b"]');
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a","b"]' });
        // The same text again: nothing leaves twice.
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
    });

    it('a change during a hand-over leaves right after it, once', async () => {
        localStorage.setItem(HOME, '["a"]');
        const first = deferred<void>();
        keep.mockReturnValueOnce(first.promise);
        begin();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        localStorage.setItem(HOME, '["a","b"]');
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        first.resolve();
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a","b"]' });
    });

    it('a change made during a hand-over with no event leaves as soon as it ends, not a round later; none, nothing', async () => {
        localStorage.setItem(HOME, '["a"]');
        const first = deferred<void>();
        keep.mockReturnValueOnce(first.promise);
        begin();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        localStorage.setItem(HOME, '["a","c"]'); // no event, no round
        first.resolve();
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a","c"]' });
        // That one ended with nothing new: nothing leaves again.
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
    });

    it('a change during a hand-over, then the app stops: nothing leaves when it ends', async () => {
        localStorage.setItem(HOME, '["a"]');
        const first = deferred<void>();
        keep.mockReturnValueOnce(first.promise);
        begin();
        await settle();
        localStorage.setItem(HOME, '["a","d"]');
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        stop?.();
        stop = undefined;
        first.resolve();
        await settle();
        await round(2);
        expect(keep).toHaveBeenCalledTimes(1);
    });

    it('mergeHomeHidden: false and nothing written when the read-back brings nothing newer; true once written', async () => {
        localStorage.setItem(HOME, JSON.stringify([mark('movie:1', 200)]));
        await expect(
            mergeHomeHidden(localStorage, JSON.stringify([mark('movie:1', 150)]))
        ).resolves.toBe(false);
        await expect(
            mergeHomeHidden(localStorage, JSON.stringify([mark('movie:1', 250)]))
        ).resolves.toBe(true);
        expect(JSON.parse(localStorage.getItem(HOME) ?? 'null')).toEqual([
            mark('movie:1', 250),
        ]);
    });
});
