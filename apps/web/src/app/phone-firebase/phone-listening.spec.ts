import type { PhoneListenDeps } from '@iptvnator/shared/firebase-backup/phone';
import { fileURLToPath } from 'node:url';

/**
 * When the phone takes what it hears of his PCs (the mobile app, 5.1). What it
 * then reads has its own file (`phone-firebase.spec.ts`).
 */

/** What hears the PCs (5.1): tested against their own code (electron-backend,
 *  `phone-backup-read.spec.ts`). */
class FakeListen {
    hasNews = false;
    readonly start = jest.fn();
    readonly pause = jest.fn();
    readonly stop = jest.fn();
    constructor(readonly deps: PhoneListenDeps) {
        listens.push(this);
    }
}
const listens: FakeListen[] = [];
jest.unstable_mockModule('@iptvnator/shared/firebase-backup/phone', () => ({
    PHONE_BACKUP_BRANCHES: { position: 'positions' },
    PhoneListen: FakeListen,
}));
jest.unstable_mockModule(
    fileURLToPath(new URL('./phone-outgoing.ts', import.meta.url)),
    () => ({ phoneDeviceId: () => 'this phone' })
);
const { PhoneListening } = await import('./phone-listening');
const { LIVE_PC_FILM_EVENT } = await import('@iptvnator/services');

const ADDRESS = {
    apiKey: 'fake-key',
    databaseUrl: 'https://fake-default-rtdb.firebasedatabase.app',
};

describe('What he does on his PCs, as the phone hears it', () => {
    const onNews = jest.fn();
    // This bench has none, and what opens the streams takes it at its birth.
    const realFetch = globalThis.fetch;
    let listening: InstanceType<typeof PhoneListening>;
    let listen: FakeListen;

    beforeEach(() => {
        jest.useFakeTimers();
        globalThis.fetch = jest.fn();
        onNews.mockReset();
        listens.length = 0;
        listening = new PhoneListening('his backup', ADDRESS, {
            connection: () => null,
            onSession: () => undefined,
            onRefused: () => undefined,
            onNews,
        });
        [listen] = listens;
        listening.start();
    });

    afterEach(() => {
        jest.useRealTimers();
        globalThis.fetch = realFetch;
    });

    const hears = (...branches: readonly string[]) => {
        listen.hasNews = true;
        for (const branch of branches) listen.deps.news(branch);
    };
    /** How many times it asked to take, after so many seconds. */
    const after = (seconds: number): number => {
        jest.advanceTimersByTime(seconds * 1_000);
        return onNews.mock.calls.length;
    };
    const ends = (taken: boolean, more = false) => {
        listen.hasNews = more;
        listening.readingEnded(taken);
    };

    it('takes a favourite a second later, and a place in a film once a minute', () => {
        const film = jest.fn();
        window.addEventListener(LIVE_PC_FILM_EVENT, film);
        hears('favorites', 'recent');
        expect(after(0.9)).toBe(0);
        expect(after(0.1)).toBe(1);
        ends(true);
        expect(film).not.toHaveBeenCalled();
        hears('positions');
        // The Home's « Sur ton PC » does not wait for that minute.
        expect(film).toHaveBeenCalledTimes(1);
        window.removeEventListener(LIVE_PC_FILM_EVENT, film);
        expect(after(30)).toBe(1);
        // Not at the end of the film's minute.
        hears('favorites');
        expect(after(1)).toBe(2);
        ends(true);
        hears('positions');
        expect(after(59)).toBe(2);
        expect(after(1)).toBe(3);
        // One more came during the reading.
        ends(true, true);
        expect(after(4)).toBe(3);
        expect(after(1)).toBe(4);
        // The network fell: never a reading a second.
        ends(false, true);
        expect(after(59)).toBe(4);
        expect(after(1)).toBe(5);
    });

    it('takes nothing behind, and closes its streams after a minute there, even stopped by Android', () => {
        hears('favorites');
        listening.pause();
        hears('recent');
        expect(after(59)).toBe(0);
        // Back from another app: they never closed.
        listening.start();
        expect(listen.pause).not.toHaveBeenCalled();
        expect(after(1)).toBe(1);

        ends(true);
        listening.pause();
        after(60);
        expect(listen.pause).toHaveBeenCalledTimes(1);
        listening.start();
        listen.pause.mockClear();
        listen.start.mockClear();

        listening.pause();
        // Not one of its timers ran meanwhile.
        jest.setSystemTime(Date.now() + 10 * 60_000);
        listening.start();
        expect(listen.pause).toHaveBeenCalledTimes(1);
        expect(listen.pause.mock.invocationCallOrder[0]).toBeLessThan(
            listen.start.mock.invocationCallOrder[0]
        );
        after(120);
        expect(listen.pause).toHaveBeenCalledTimes(1);

        // The internet is back: not at the end of a wait of a minute.
        listening.start(true);
        expect(listen.pause).toHaveBeenCalledTimes(2);
        expect(listen.start).toHaveBeenCalledTimes(2);
    });

    it('says nothing more once he left this backup', () => {
        hears('favorites');
        listening.stop();
        expect(after(120)).toBe(0);
        expect(listen.stop).toHaveBeenCalledTimes(1);
        expect(() => listen.deps.session()).toThrow('signed-out');
    });
});
