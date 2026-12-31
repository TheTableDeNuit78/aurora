import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    onTmdbTitleChoice,
    TmdbMatchService,
} from '@iptvnator/services/tmdb-match';
import {
    AURORA_HIDDEN_TITLES_STORAGE_KEY,
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_LIVE_VERSIONS_STORAGE_KEY,
    AURORA_OWN_LISTS_EVENT,
    AURORA_SHEET_CHOICE_KEY_PREFIX,
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    AURORA_WAITED_SEARCHES_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraTitleListsShown,
    auroraTitleListsText,
    parseAuroraTitleLists,
    setAuroraListedTitle,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    BACKUP_LISTS_EVERY_MS,
    mergeHomeHidden,
    readWindowLists,
    startBackupLists,
    type BackupListsBridge,
    type BackupListsHost,
} from './backup-lists';
import { provideBackupLists } from './backup-lists.provider';

const HOME = AURORA_HOME_HIDDEN_STORAGE_KEY;
/** A ⚠ list an Aurora of before left on this PC (3R-ENLEVER-NE-REPONDENT-PAS-F4). */
const OLD_MUTED = 'aurora-muted-titles-1-vod';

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
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43): the titles taken off
 * the Home page handed to the backup from the PC's window, and taken back on a
 * PC that had none.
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

    // 3R-FIREBASE-VIDER-ACCUEIL-F5: a PC with a list of its own listened to no
    // read-back (`onRestored` never called) — the other PC's « Vider » never
    // came in. It now reads back at the launch and at each read-back.
    it('hands the list this PC has at the launch once, nothing again while it stays, and listens to every read-back', async () => {
        localStorage.setItem(OLD_MUTED, '[3,1]');
        localStorage.setItem(HOME, '["a"]');
        localStorage.setItem('aurora-other', 'x');
        start();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        expect(keep.mock.calls[0][0]).toEqual({ homeHidden: '["a"]' });
        await round();
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);
        expect(onRestored).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(HOME)).toBe('["a"]');
    });

    it('hands the list again once its text moved, with the new text', async () => {
        localStorage.setItem(HOME, '["a"]');
        start();
        await settle();
        localStorage.setItem(HOME, '["a","b"]');
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a","b"]' });
    });

    it('hands the same list again when it left then came back', async () => {
        localStorage.setItem(HOME, '["a"]');
        start();
        await settle();
        localStorage.removeItem(HOME);
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        localStorage.setItem(HOME, '["a"]');
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
    });

    it('hands nothing when this PC has no list, even with the ⚠ titles of before', async () => {
        localStorage.setItem(OLD_MUTED, '[1]');
        start();
        await settle();
        await round(2);
        expect(keep).not.toHaveBeenCalled();
    });

    it('hands the list again at the next round when the base refused it', async () => {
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

    it('hands the list one round at a time while a hand-over is still on its way', async () => {
        localStorage.setItem(HOME, '["a"]');
        const first = deferred<void>();
        keep.mockReturnValueOnce(first.promise);
        start();
        await settle();
        localStorage.setItem(HOME, '["a","b"]');
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        first.resolve();
        await settle();
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a","b"]' });
    });

    it('takes no ⚠ list a backup of before still holds, and keeps its own Home list', async () => {
        localStorage.setItem(HOME, '["mine"]');
        read.mockResolvedValue({
            muted: { [OLD_MUTED]: '[3]' },
            homeHidden: '["theirs"]',
        });
        start();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(OLD_MUTED)).toBeNull();
        expect(localStorage.getItem(HOME)).toBe('["mine"]');
        expect(homeEvents).not.toHaveBeenCalled();
        await round();
        expect(keep).toHaveBeenCalledTimes(1);
        expect(keep.mock.calls[0][0]).toEqual({ homeHidden: '["mine"]' });
    });

    // 3R-FIREBASE-VIDER-ACCUEIL-F5: handed at once (the Home list moved),
    // where it waited for the next round (30 s).
    it('a new PC takes the list, tells its Home page, and hands back the very same list at once, once', async () => {
        const kept = { homeHidden: '["theirs"]' };
        read.mockResolvedValue(kept);
        start();
        await settle();
        expect(localStorage.getItem(HOME)).toBe('["theirs"]');
        expect(homeEvents).toHaveBeenCalledTimes(1);
        expect(keep).toHaveBeenCalledTimes(1);
        // The same text: the base writes nothing (backup-lists.spec.ts).
        expect(keep.mock.calls[0][0]).toEqual(kept);
        await round(3);
        expect(keep).toHaveBeenCalledTimes(1);
    });

    // 3R-SAUVEGARDE-TITRES-CACHES-RECHERCHES-F1: both were in no backup.
    // DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1: a PC with its own kept
    // it whole; it merges them, the latest gesture winning.
    it('hands the hidden titles and the waited searches too; a new PC takes them and says so, one with its own merges them', async () => {
        const HIDDEN = AURORA_HIDDEN_TITLES_STORAGE_KEY;
        const WAITED = AURORA_WAITED_SEARCHES_STORAGE_KEY;
        const VERSIONS = AURORA_LIVE_VERSIONS_STORAGE_KEY;
        const title = (name: string, at: number) => ({
            type: 'live',
            name,
            at,
        });
        const mine = JSON.stringify([title('Mine', 10)]);
        const both = JSON.stringify([title('Mine', 10), title('Theirs', 20)]);
        const dune = '[{"term":"dune","playlistId":"a","types":[],"since":10}]';
        const taken = jest.fn();
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, taken);
        try {
            // This PC hides titles, and waits for nothing yet.
            localStorage.setItem(HIDDEN, mine);
            read.mockResolvedValue({
                hiddenTitles: JSON.stringify([title('Theirs', 20)]),
                waitedSearches: dune,
                liveVersions: '[["fr|tf1","fr - tf1 hd"]]',
            });
            start();
            await settle();
            expect(keep.mock.calls[0][0]).toEqual({ hiddenTitles: mine });
            expect(localStorage.getItem(HIDDEN)).toBe(both);
            expect(localStorage.getItem(WAITED)).toBe(dune);
            // Idea 44: the version chosen for a channel comes back too.
            expect(localStorage.getItem(VERSIONS)).toBe(
                '[["fr|tf1","fr - tf1 hd"]]'
            );
            expect(taken).toHaveBeenCalledTimes(1);
            expect(homeEvents).not.toHaveBeenCalled();
            await round();
            expect(keep.mock.calls[1][0]).toEqual({
                hiddenTitles: both,
                waitedSearches: dune,
                liveVersions: '[["fr|tf1","fr - tf1 hd"]]',
            });
            // Read back again: nothing more to take, nothing said.
            restored?.();
            await settle();
            expect(taken).toHaveBeenCalledTimes(1);
            // Stopped by hand: it leaves at once, not 30 s later, and a
            // read-back that still waits for it does not bring it back.
            const none = '[{"gone":"dune","playlistId":"a","at":30}]';
            localStorage.setItem(WAITED, none);
            window.dispatchEvent(new Event(AURORA_OWN_LISTS_EVENT));
            await settle();
            expect(keep.mock.calls[2][0].waitedSearches).toBe(none);
            restored?.();
            await settle();
            expect(localStorage.getItem(WAITED)).toBe(none);
            expect(taken).toHaveBeenCalledTimes(1);
            // Shown again on the other PC since.
            const shown = { off: 'live', name: 'Mine', at: 40 };
            read.mockResolvedValue({ hiddenTitles: JSON.stringify([shown]) });
            restored?.();
            await settle();
            expect(localStorage.getItem(HIDDEN)).toBe(
                JSON.stringify([title('Theirs', 20), shown])
            );
            expect(taken).toHaveBeenCalledTimes(2);
        } finally {
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, taken);
        }
    });

    // 3R-SAUVEGARDE-FICHES-CHOISIES-F1: they were in no backup either.
    it('a new PC takes the sheets chosen by hand and its cards hear them; the last one given up leaves its trace, and never comes back', async () => {
        const film = {
            provider: 'xtream' as const,
            playlistId: 'a',
            mediaType: 'movie' as const,
            itemId: '7',
            title: 'FR - The Odyssey (2026)',
        };
        const picked = {
            mode: 'manual' as const,
            tmdbId: 1033462,
            title: "L'Odyssée",
        };
        const matches = new TmdbMatchService();
        jest.setSystemTime(1_000);
        await matches.save(film, picked);
        const [key] = Object.keys(localStorage);
        const chose = (at: number) =>
            JSON.stringify([[key, JSON.stringify({ ...picked, at })]]);
        const theirs = chose(1_000);
        localStorage.clear();
        const heard = jest.fn();
        const leave = onTmdbTitleChoice(heard);
        try {
            read.mockResolvedValue({ sheetChoices: theirs });
            start();
            await settle();
            expect(matches.read(film)).toEqual(picked);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(heard.mock.calls[0][0].choice).toEqual(picked);
            // « Automatique » leaves at once; then a read-back that still
            // holds the choice.
            jest.setSystemTime(2_000);
            await matches.save(film, null);
            await settle();
            heard.mockClear();
            restored?.();
            await settle();
            expect(matches.read(film)).toBeNull();
            expect(heard).not.toHaveBeenCalled();
            jest.setSystemTime(3_000);
            await matches.save(film, picked);
            await settle();
            const given = JSON.stringify([
                [key, '{"mode":"automatic","at":2000}'],
            ]);
            expect(keep.mock.calls).toEqual([
                [{ sheetChoices: given }],
                [{ sheetChoices: chose(3_000) }],
            ]);
            // Given up on his phone since: the cards hear it here.
            heard.mockClear();
            read.mockResolvedValue({
                sheetChoices: given.replace('2000', '4000'),
            });
            restored?.();
            await settle();
            expect(matches.read(film)).toBeNull();
            expect(heard.mock.calls.map(([{ choice }]) => choice)).toEqual([
                null,
            ]);
        } finally {
            leave();
        }
    });

    // The mobile app, 5.1: a PC with one of its own took none of the others'.
    it('a PC with its own chosen sheets takes the others’ too, the latest gesture on each winning; a storage that stops listing its keys empties nothing in the base, nor takes anything', async () => {
        const MINE = `${AURORA_SHEET_CHOICE_KEY_PREFIX}mine`;
        const THEIRS = `${AURORA_SHEET_CHOICE_KEY_PREFIX}theirs`;
        const provider = (at: number) => `{"mode":"provider","at":${at}}`;
        const sheets = (...entries: string[][]) => JSON.stringify(entries);
        localStorage.setItem(HOME, '["a"]');
        localStorage.setItem(MINE, provider(10));
        read.mockResolvedValue({
            sheetChoices: sheets([MINE, provider(5)], [THEIRS, provider(20)]),
        });
        start();
        await settle();
        expect(keep.mock.calls[0][0]).toEqual({
            homeHidden: '["a"]',
            sheetChoices: sheets([MINE, provider(10)]),
        });
        expect(localStorage.getItem(MINE)).toBe(provider(10));
        expect(localStorage.getItem(THEIRS)).toBe(provider(20));
        await round();
        expect(keep.mock.calls[1][0].sheetChoices).toBe(
            sheets([MINE, provider(10)], [THEIRS, provider(20)])
        );
        const refused = jest
            .spyOn(Storage.prototype, 'key')
            .mockImplementation(() => {
                throw new Error('denied');
            });
        try {
            localStorage.setItem(HOME, '["a","b"]');
            await round();
            expect(keep.mock.calls[2][0]).toEqual({
                homeHidden: '["a","b"]',
            });
            read.mockResolvedValue({
                sheetChoices: sheets([MINE, provider(5)]),
            });
            restored?.();
            await settle();
            expect(localStorage.getItem(MINE)).toBe(provider(10));
        } finally {
            refused.mockRestore();
        }
    });

    it('never replaces a list written on this PC since the launch', async () => {
        const answer = deferred<unknown>();
        read.mockReturnValueOnce(answer.promise);
        start();
        await settle();
        localStorage.setItem(HOME, '["mine"]');
        answer.resolve({ homeHidden: '["theirs"]' });
        await settle();
        expect(localStorage.getItem(HOME)).toBe('["mine"]');
        expect(homeEvents).not.toHaveBeenCalled();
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
        read.mockResolvedValueOnce({ homeHidden: '["x"]' });
        restored?.();
        await settle();
        expect(localStorage.getItem(HOME)).toBe('["x"]');
    });

    it('stops its rounds and its listening when the app goes away', async () => {
        localStorage.setItem(HOME, '["a"]');
        start();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        expect(stopRestored).toHaveBeenCalledTimes(1);
        localStorage.setItem(HOME, '["a","b"]');
        await round(2);
        expect(keep).toHaveBeenCalledTimes(1);
    });

    // backup-lists.ts loads on demand (the start-up bytes' ratchet): a window
    // gone before it loaded starts nothing — no hand-over, no read-back, no
    // listening left behind.
    it('starts nothing when the app goes away before its code loaded', async () => {
        localStorage.setItem(HOME, '["a"]');
        start();
        TestBed.resetTestingModule();
        await settle();
        await round(2);
        expect(keep).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(onRestored).not.toHaveBeenCalled();
    });

    it('in a browser (no bridge), starts nothing — not even its code on its storage', async () => {
        localStorage.setItem(HOME, '["a"]');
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

    it('hands the moved list when the window hides, and nothing once stopped', async () => {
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
        localStorage.setItem(HOME, '["a"]');
        const stop = startBackupLists({ firebaseBackupKeepLists: keep }, host);
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);

        localStorage.setItem(HOME, '["a","b"]');
        target.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);

        page.visibilityState = 'hidden';
        target.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(keep).toHaveBeenCalledTimes(2);
        expect((keep.mock.calls[1] as unknown[])[0]).toEqual({
            homeHidden: '["a","b"]',
        });

        expect(jest.getTimerCount()).toBe(1);
        stop();
        expect(jest.getTimerCount()).toBe(0);
        expect(removed).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function)
        );
        localStorage.setItem(HOME, '["z"]');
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
        localStorage.setItem(
            HOME,
            JSON.stringify(['mine', mark('movie:1', 100)])
        );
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
            mergeHomeHidden(
                localStorage,
                JSON.stringify([mark('movie:1', 150)])
            )
        ).resolves.toBe(false);
        await expect(
            mergeHomeHidden(
                localStorage,
                JSON.stringify([mark('movie:1', 250)])
            )
        ).resolves.toBe(true);
        expect(JSON.parse(localStorage.getItem(HOME) ?? 'null')).toEqual([
            mark('movie:1', 250),
        ]);
    });
});

/**
 * Idea 122 (Hugo, 22 Dec 2026): his own lists of films and series leave with
 * the backup at each gesture, and merge with the other PC's title by title.
 */
describe('startBackupLists: his own lists of titles (idea 122)', () => {
    const LISTS = AURORA_TITLE_LISTS_STORAGE_KEY;
    const put = (text: string | null, id: string, at: number, on = true) =>
        auroraTitleListsText(
            setAuroraListedTitle(
                parseAuroraTitleLists(text),
                'later',
                { account: 'acc-1', type: 'movie', id, name: `Film ${id}` },
                on,
                at
            ) ?? []
        );
    const shown = () =>
        auroraTitleListsShown(
            parseAuroraTitleLists(localStorage.getItem(LISTS))
        )[0].titles.map(({ id }) => id);
    let keep: jest.Mock;
    let read: jest.Mock;
    let told: jest.Mock;
    let restored: (() => void) | undefined;
    let stop: (() => void) | undefined;

    const begin = (): void => {
        stop = startBackupLists(
            {
                firebaseBackupKeepLists: keep,
                firebaseBackupReadLists: read,
                onFirebaseBackupSettingsRestored: (callback) => {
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
        told = jest.fn();
        window.addEventListener(AURORA_TITLE_LISTS_EVENT, told);
    });

    afterEach(() => {
        stop?.();
        window.removeEventListener(AURORA_TITLE_LISTS_EVENT, told);
        jest.useRealTimers();
        localStorage.clear();
    });

    it('hands a title put in a list to the base at once, not 30 s later; nothing once stopped', async () => {
        const removed = jest.spyOn(window, 'removeEventListener');
        begin();
        await settle();
        expect(keep).not.toHaveBeenCalled();
        const text = put(null, '1', 10);
        localStorage.setItem(LISTS, text);
        window.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
        await settle();
        expect(keep.mock.calls).toEqual([[{ titleLists: text }]]);
        stop?.();
        for (const event of [AURORA_TITLE_LISTS_EVENT, AURORA_OWN_LISTS_EVENT])
            expect(removed).toHaveBeenCalledWith(event, expect.any(Function));
        removed.mockRestore();
        localStorage.setItem(LISTS, put(text, '2', 20));
        window.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
    });

    it('a PC with none takes them, tells its screens, and hands them back once', async () => {
        const theirs = put(null, '1', 10);
        read.mockResolvedValue({ titleLists: theirs });
        begin();
        await settle();
        expect(localStorage.getItem(LISTS)).toBe(theirs);
        expect(told).toHaveBeenCalledTimes(1);
        expect(keep.mock.calls).toEqual([[{ titleLists: theirs }]]);
    });

    it('a PC with its own merges at each read-back: what each added stays, the latest gesture wins', async () => {
        const both = put(null, '1', 10);
        localStorage.setItem(LISTS, put(both, '2', 20));
        read.mockResolvedValue({ titleLists: put(both, '3', 30) });
        begin();
        await settle();
        expect(shown()).toEqual(['3', '2', '1']);
        // The other PC took one off since.
        read.mockResolvedValue({ titleLists: put(both, '1', 40, false) });
        restored?.();
        await settle();
        expect(shown()).toEqual(['3', '2']);
        expect(told).toHaveBeenCalledTimes(2);
    });

    it('writes and tells nothing when the read-back brings nothing, or is no list', async () => {
        const own = put(put(null, '1', 10), '2', 20);
        localStorage.setItem(LISTS, own);
        for (const titleLists of [put(null, '1', 10), '{"a":1}', 7, null]) {
            read.mockResolvedValue({ titleLists });
            stop?.();
            begin();
            await settle();
        }
        expect(localStorage.getItem(LISTS)).toBe(own);
        expect(told).not.toHaveBeenCalled();
    });

    it('a storage that refuses them tells nothing', async () => {
        read.mockResolvedValue({ titleLists: put(null, '1', 10) });
        const refused = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('QuotaExceededError');
            });
        begin();
        await settle();
        refused.mockRestore();
        expect(told).not.toHaveBeenCalled();
    });
});

/** A storage on a map: its keys listed in the map's order. */
function mapStorage(items = new Map<string, string>()): Storage {
    return {
        get length() {
            return items.size;
        },
        key: (index: number) => [...items.keys()][index] ?? null,
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
        clear: () => items.clear(),
    } as Storage;
}

/**
 * 3R-BACKUP-LISTES-STRYKER-ENTIER-F4 (Hugo, 9 Dec 2026 at 03:29, of the
 * mutants left alive by the first run of Stryker on this whole file: « Traite-
 * les. »): a storage or a bridge that misbehaves, and the stop.
 */
describe('startBackupLists: a storage or a bridge that misbehaves', () => {
    let keep: jest.Mock;
    let read: jest.Mock;
    let restored: (() => void) | undefined;
    let homeEvents: jest.Mock;
    let stop: (() => void) | undefined;

    const begin = (storage: Storage = localStorage): void => {
        stop = startBackupLists(
            {
                firebaseBackupKeepLists: keep,
                firebaseBackupReadLists: read,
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
            { storage, window, document }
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

    it('readWindowLists: the Home list alone, nothing of the ⚠ titles of before, and none when the storage refuses', () => {
        const items = new Map([
            [OLD_MUTED, '[1]'],
            [HOME, '["a"]'],
        ]);
        const storage = mapStorage(items);
        expect(readWindowLists(storage)).toEqual({ homeHidden: '["a"]' });
        items.delete(HOME);
        expect(readWindowLists(storage)).toEqual({});
        storage.getItem = () => {
            throw new Error('SecurityError');
        };
        expect(readWindowLists(storage)).toEqual({});
    });

    it('a hand-over that throws at once is a refusal: no error, and handed again at the next round', async () => {
        localStorage.setItem(HOME, '["a"]');
        keep.mockImplementationOnce(() => {
            throw new Error('gone');
        });
        expect(() => begin()).not.toThrow();
        await settle();
        expect(keep).toHaveBeenCalledTimes(1);
        await round();
        expect(keep).toHaveBeenCalledTimes(2);
        expect(keep.mock.calls[1][0]).toEqual({ homeHidden: '["a"]' });
    });

    it('a read-back that throws at once is swallowed, and the next one takes the list', async () => {
        read.mockImplementationOnce(() => {
            throw new Error('gone');
        });
        expect(() => begin()).not.toThrow();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        read.mockResolvedValueOnce({ homeHidden: '["x"]' });
        restored?.();
        await settle();
        expect(localStorage.getItem(HOME)).toBe('["x"]');
        expect(homeEvents).toHaveBeenCalledTimes(1);
    });

    it('a storage that refuses the Home list read back tells the Home page nothing', async () => {
        const storage = mapStorage();
        storage.setItem = () => {
            throw new Error('QuotaExceededError');
        };
        read.mockResolvedValue({
            homeHidden: JSON.stringify([
                'theirs',
                auroraHomeHiddenMark('acc-1', 'movie:1', 100),
            ]),
        });
        begin(storage);
        await settleMerge();
        expect(read).toHaveBeenCalledTimes(1);
        expect(storage.getItem(HOME)).toBeNull();
        expect(homeEvents).not.toHaveBeenCalled();
    });

    it('a read-back whose list is not a text takes nothing, even an array that prints as one', async () => {
        read.mockResolvedValue({ homeHidden: ['["x"]'] });
        begin();
        await settleMerge();
        expect(read).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(HOME)).toBeNull();
        expect(homeEvents).not.toHaveBeenCalled();
    });

    it('a Home list of its own, gone since the launch, is not refilled whole: only the shared marks merge', async () => {
        const shared = auroraHomeHiddenMark('acc-1', 'movie:1', 100);
        localStorage.setItem(HOME, '["mine"]');
        begin();
        await settle();
        localStorage.removeItem(HOME);
        read.mockResolvedValueOnce({
            homeHidden: JSON.stringify(['theirs', shared]),
        });
        restored?.();
        await settleMerge();
        expect(read).toHaveBeenCalledTimes(2);
        // The other PC's device mark (« theirs ») never lands here.
        expect(JSON.parse(localStorage.getItem(HOME) ?? 'null')).toEqual([
            shared,
        ]);
        expect(homeEvents).toHaveBeenCalledTimes(1);
    });

    it('a read-back that lands after the stop writes nothing and tells nothing', async () => {
        const answer = deferred<unknown>();
        read.mockReturnValueOnce(answer.promise);
        begin();
        await settle();
        stop?.();
        stop = undefined;
        answer.resolve({ homeHidden: '["x"]' });
        await settleMerge();
        expect(localStorage.getItem(HOME)).toBeNull();
        expect(homeEvents).not.toHaveBeenCalled();
    });

    it('a read-back of nothing (null, undefined) is taken as nothing, without an error', async () => {
        for (const nothing of [null, undefined]) {
            const answer = Promise.resolve(nothing);
            const then = jest.spyOn(answer, 'then');
            read.mockReturnValueOnce(answer);
            begin();
            await settle();
            // The read-back's own step on the answer: it ends without an
            // error (a TypeError there is an unhandled rejection).
            expect(then).toHaveBeenCalledTimes(1);
            await expect(then.mock.results[0].value).resolves.toBeUndefined();
            stop?.();
            stop = undefined;
        }
        expect(localStorage.length).toBe(0);
    });

    it('a read-back signal that comes after the stop asks the base nothing', async () => {
        begin();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        stop?.();
        stop = undefined;
        restored?.();
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
    });
});
