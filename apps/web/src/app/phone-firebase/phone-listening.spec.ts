import type { Injector } from '@angular/core';
import { LIVE_PC_FILM_EVENT } from '@iptvnator/services';
import type { PhoneListenDeps } from '@iptvnator/shared/firebase-backup/phone';
import { fileURLToPath } from 'node:url';
import type { PhoneFirebaseConnection } from './phone-firebase';

/**
 * When the phone takes what it hears of his PCs (the mobile app, 5.1). What it
 * then reads has its own file (`phone-firebase.spec.ts`).
 */

/** What hears the PCs (5.1): tested against their own code (electron-backend,
 *  `phone-backup-read.spec.ts`). */
class FakeListen {
    hasNews = false;
    readonly news = jest.fn();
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
/** Whether the app holds it all, place by place: `phone-take-now.spec.ts`. */
const takeNow = jest.fn<Promise<boolean>, [unknown, () => unknown]>();
jest.unstable_mockModule(
    fileURLToPath(new URL('./phone-take-now.ts', import.meta.url)),
    () => ({ takeNow })
);
const { PhoneListening } = await import('./phone-listening');

const ADDRESS = {
    apiKey: 'fake-key',
    databaseUrl: 'https://fake-default-rtdb.firebasedatabase.app',
};

describe('What he does on his PCs, as the phone hears it', () => {
    const onNews = jest.fn();
    const injector = {} as Injector;
    /** `null`: he left this backup. */
    let connection: PhoneFirebaseConnection | null;
    /** A whole reading replaces his lists. */
    let reading: boolean;
    // This bench has none, and what opens the streams takes it at its birth.
    const realFetch = globalThis.fetch;
    let listening: InstanceType<typeof PhoneListening>;
    let listen: FakeListen;

    beforeEach(() => {
        jest.useFakeTimers();
        globalThis.fetch = jest.fn();
        onNews.mockReset();
        takeNow.mockReset().mockResolvedValue(false);
        listens.length = 0;
        connection = {
            session: { uid: 'uid-1' },
        } as PhoneFirebaseConnection;
        reading = false;
        listening = new PhoneListening('his backup', ADDRESS, {
            connection: () => connection,
            onSession: () => undefined,
            onRefused: () => undefined,
            app: { injector, reading: () => reading },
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
    /** How many readings it asked for, after so many seconds. */
    const after = async (seconds: number): Promise<number> => {
        await jest.advanceTimersByTimeAsync(seconds * 1_000);
        return onNews.mock.calls.length;
    };
    const ends = (taken: boolean, more = false) => {
        listen.hasNews = more;
        listening.readingEnded(taken);
    };

    it('puts all he does there in the app a moment later, a place in a film too, with no reading', async () => {
        listen.news.mockReturnValue('what came');
        takeNow.mockImplementation(async (into, now) => {
            expect(into).toBe(injector);
            expect(now()).toEqual({
                uid: 'uid-1',
                owner: 'his backup',
                news: 'what came',
            });
            listen.hasNews = false;
            return true;
        });
        const film = jest.fn();
        window.addEventListener(LIVE_PC_FILM_EVENT, film);
        // One gesture there, two streams here: once.
        hears('favorites', 'recent');
        await after(0.19);
        expect(takeNow).not.toHaveBeenCalled();
        await after(0.01);
        expect(takeNow).toHaveBeenCalledTimes(1);
        expect(listen.news).toHaveBeenCalledTimes(1);
        expect(film).not.toHaveBeenCalled();
        hears('positions');
        // The Home's « Sur ton PC » waits for nothing at all.
        expect(film).toHaveBeenCalledTimes(1);
        window.removeEventListener(LIVE_PC_FILM_EVENT, film);
        await after(0.2);
        expect(takeNow).toHaveBeenCalledTimes(2);
        // The film goes on there: every 30 s, each at once.
        await after(30);
        hears('positions');
        await after(0.2);
        expect(takeNow).toHaveBeenCalledTimes(3);
        expect(await after(120)).toBe(0);
        expect(takeNow).toHaveBeenCalledTimes(3);

        // Never in the middle of a whole reading, nor once he left.
        const [, now] = takeNow.mock.calls[0];
        reading = true;
        expect(now()).toBeNull();
        reading = false;
        expect(now()).not.toBeNull();
        connection = null;
        expect(now()).toBeNull();
    });

    it('asks a reading for the rest: a second later for a favourite, once a minute for a place in a film', async () => {
        hears('favorites', 'recent');
        expect(await after(1.1)).toBe(0);
        expect(await after(0.1)).toBe(1);
        ends(true);
        hears('positions');
        expect(await after(30)).toBe(1);
        // Not at the end of the film's minute.
        hears('favorites');
        expect(await after(1.2)).toBe(2);
        ends(true);
        hears('positions');
        expect(await after(59)).toBe(2);
        expect(await after(1)).toBe(3);
        // One more came during the reading.
        ends(true, true);
        expect(await after(4)).toBe(3);
        expect(await after(1)).toBe(4);
        // The network fell: never a reading a second.
        ends(false, true);
        expect(await after(59)).toBe(4);
        expect(await after(1)).toBe(5);
        // A reading was at work the first time: over, no other is needed.
        ends(true, true);
        await after(1);
        takeNow.mockResolvedValue(true);
        expect(await after(120)).toBe(5);
        // It broke: as if it held nothing.
        takeNow.mockRejectedValue(new Error('no room'));
        hears('favorites');
        expect(await after(1.2)).toBe(6);
    });

    it('takes nothing behind, and closes its streams after a minute there, even stopped by Android', async () => {
        hears('favorites');
        listening.pause();
        hears('recent');
        expect(await after(59)).toBe(0);
        expect(takeNow).not.toHaveBeenCalled();
        // Back from another app: they never closed.
        listening.start();
        expect(listen.pause).not.toHaveBeenCalled();
        expect(await after(1.2)).toBe(1);

        ends(true);
        listening.pause();
        await after(60);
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
        await after(120);
        expect(listen.pause).toHaveBeenCalledTimes(1);

        // The internet is back: not at the end of a wait of a minute.
        listening.start(true);
        expect(listen.pause).toHaveBeenCalledTimes(2);
        expect(listen.start).toHaveBeenCalledTimes(2);
    });

    it('says nothing more once he left this backup', async () => {
        hears('favorites');
        listening.stop();
        expect(await after(120)).toBe(0);
        expect(takeNow).not.toHaveBeenCalled();
        expect(listen.stop).toHaveBeenCalledTimes(1);
        connection = null;
        expect(() => listen.deps.session()).toThrow('signed-out');
    });
});
