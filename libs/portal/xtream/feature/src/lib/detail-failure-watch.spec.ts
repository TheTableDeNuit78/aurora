import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import {
    DETAIL_RETRY_AFTER_RETURN_MS,
    DETAIL_RETRY_EVERY_MS,
    watchDetailFailure,
} from './detail-failure-watch';

// 3R-FICHE-HORS-LIGNE-F5 (C487 C; Hugo, 10 Dec 2026 at 16:48: « C »; 20:54:
// « impossible de charger cette fiche. C'est quand je n'ai pas de
// connexion »): a sheet whose detail did not come says why, and asks again by
// itself — at the network's return, and every 15 s — but for a plain failure.
describe('watchDetailFailure', () => {
    let online: jest.SpyInstance<boolean, []>;
    const store = {
        detailsError: signal<string | null>(null),
        detailsErrorStatus: signal<number | null>(null),
        detailsErrorCode: signal<string | null>(null),
    };
    const pending = signal(false);
    const retry = {
        pending: pending.asReadonly(),
        retry: jest.fn(() => Promise.resolve()),
    };
    let injector: EnvironmentInjector;

    const fail = (message: string, status: number | null = null) => {
        store.detailsError.set(message);
        store.detailsErrorStatus.set(status);
        store.detailsErrorCode.set(null);
    };
    const watch = () =>
        runInInjectionContext(injector, () => watchDetailFailure(store, retry));

    beforeEach(() => {
        jest.useFakeTimers();
        online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        store.detailsError.set(null);
        store.detailsErrorStatus.set(null);
        store.detailsErrorCode.set(null);
        pending.set(false);
        retry.retry.mockClear();
        injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
    });

    afterEach(() => {
        injector.destroy();
        online.mockRestore();
        jest.useRealTimers();
    });

    it('says nothing while no failure, then why: offline first, the PC silent, the provider silent, else it failed', () => {
        const watched = watch();
        expect(watched.cause()).toBeNull();
        expect(watched.key()).toBeNull();

        online.mockReturnValue(false);
        fail('Failed to fetch', 0);
        expect(watched.cause()).toBe('offline');
        expect(watched.key()).toBe('PORTALS.DETAIL.FAILED_OFFLINE');

        online.mockReturnValue(true);
        fail('Failed to fetch, again', 0);
        expect(watched.key()).toBe('PORTALS.DETAIL.FAILED_PC');

        fail(HOST_UNREACHABLE_MESSAGE, 500);
        expect(watched.key()).toBe('PORTALS.DETAIL.FAILED_PROVIDER');

        fail('HTTP Error 404', 404);
        expect(watched.cause()).toBe('failed');
        expect(watched.key()).toBe('PORTALS.DETAIL.LOAD_FAILED');
    });

    // APK-MOBILE.md, 4.37: Android's word, where the browser is « online ».
    it.each([
        ['signIn', 'PORTALS.DETAIL.FAILED_OFFLINE'],
        ['unproven', 'PORTALS.DETAIL.FAILED_PROVIDER'],
        ['internet', 'PORTALS.DETAIL.FAILED_PROVIDER_ONLY'],
    ])('in the phone app, a network « %s »: %s', (state, said) => {
        Object.assign(window, {
            AuroraPhone: { tell: jest.fn(), network: { state } },
        });
        try {
            const watched = watch();
            fail(HOST_UNREACHABLE_MESSAGE, 500);
            expect(watched.key()).toBe(said);
        } finally {
            Reflect.deleteProperty(window, 'AuroraPhone');
        }
    });

    it('holds the line while « Réessayer » asks, then says the answer’s cause — read again, even when the failure is the same', () => {
        const watched = watch();
        online.mockReturnValue(false);
        fail('Failed to fetch', 0);
        expect(watched.cause()).toBe('offline');

        // The network is back: the retry asks; the line does not move yet.
        online.mockReturnValue(true);
        pending.set(true);
        window.dispatchEvent(new Event('online'));
        expect(watched.cause()).toBe('offline');

        // The same failure again (the PC still silent): read again.
        pending.set(false);
        expect(watched.cause()).toBe('pc');
    });

    it('reads the cause again when the device says the network left, then came back — the failure the same', () => {
        const watched = watch();
        fail(HOST_UNREACHABLE_MESSAGE, 500);
        expect(watched.cause()).toBe('provider');

        online.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        expect(watched.cause()).toBe('offline');

        online.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        expect(watched.cause()).toBe('provider');
    });

    it('gives the cause at once when the sheet opens while « Réessayer » already asks', () => {
        fail(HOST_UNREACHABLE_MESSAGE, 500);
        pending.set(true);

        expect(watch().cause()).toBe('provider');
    });

    it('asks again every 15 s, at the network’s return and soon after it while the sheet fails offline, the PC or the provider silent', () => {
        const asked = retry.retry;
        const watched = watch();
        online.mockReturnValue(false);
        fail('Failed to fetch', 0);
        expect(watched.cause()).toBe('offline');
        TestBed.tick();
        expect(asked).not.toHaveBeenCalled();

        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS - 1);
        expect(asked).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(asked).toHaveBeenCalledTimes(1);
        // Quiet: no toast every 15 s, the line says why.
        expect(asked).toHaveBeenCalledWith({ quiet: true });

        // DEFAUT-FICHE-RETOUR-RESEAU-15-S-F1: « back » said before anything
        // answers. The cause turns, the asks go on; the PC first forgets the
        // failures it counted, or two of them would shut it for 30 s.
        const forget = jest.fn(() => Promise.resolve());
        Object.assign(window, {
            electron: { resetAllHostConnectivityGuards: forget },
        });
        try {
            online.mockReturnValue(true);
            window.dispatchEvent(new Event('online'));
            expect(asked).toHaveBeenCalledTimes(2);
            TestBed.tick();
            expect(watched.cause()).toBe('pc');
            const after: number[] = [];
            const returned = Date.now();
            asked.mockImplementation(() => {
                expect(forget).toHaveBeenCalledTimes(after.length + 1);
                after.push(Date.now() - returned);
                return Promise.resolve();
            });
            jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS - 1);
            expect(after).toEqual(DETAIL_RETRY_AFTER_RETURN_MS);
        } finally {
            asked.mockImplementation(() => Promise.resolve());
            Reflect.deleteProperty(window, 'electron');
        }

        // Never two at once: an ask still under way is left alone.
        pending.set(true);
        asked.mockClear();
        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS);
        window.dispatchEvent(new Event('online'));
        expect(asked).not.toHaveBeenCalled();
        pending.set(false);

        // The detail came: no more asking, the return's own asks included.
        store.detailsError.set(null);
        TestBed.tick();
        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS * 3);
        window.dispatchEvent(new Event('online'));
        expect(asked).not.toHaveBeenCalled();

        // The return cut an ask still under way: « online » was said before
        // the sheet failed, and what is left of the return's asks is made.
        online.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        online.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        const back = Date.now();
        const askedAt: number[] = [];
        asked.mockImplementation(() => {
            askedAt.push(Date.now() - back);
            return Promise.resolve();
        });
        jest.advanceTimersByTime(400);
        fail('Failed to fetch', 0);
        TestBed.tick();
        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS - 1);
        expect(askedAt).toEqual(DETAIL_RETRY_AFTER_RETURN_MS);

        // Long after it, a provider that falls is asked every 15 s only.
        store.detailsError.set(null);
        TestBed.tick();
        askedAt.length = 0;
        fail(HOST_UNREACHABLE_MESSAGE, 500);
        TestBed.tick();
        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS - 1);
        expect(askedAt).toEqual([]);
        asked.mockImplementation(() => Promise.resolve());
    });

    it('never asks again by itself for a plain failure (a 404 does not come back alone)', () => {
        const watched = watch();
        fail('HTTP Error 404', 404);
        expect(watched.cause()).toBe('failed');
        TestBed.tick();

        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS * 4);
        window.dispatchEvent(new Event('online'));
        expect(retry.retry).not.toHaveBeenCalled();
    });

    it('stops asking once the sheet is gone', () => {
        const watched = watch();
        fail(HOST_UNREACHABLE_MESSAGE, 500);
        expect(watched.cause()).toBe('provider');
        TestBed.tick();

        injector.destroy();
        jest.advanceTimersByTime(DETAIL_RETRY_EVERY_MS * 4);
        window.dispatchEvent(new Event('online'));
        expect(retry.retry).not.toHaveBeenCalled();
        injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
    });

    it('stops reading the network once the sheet is gone', () => {
        const watched = watch();
        fail(HOST_UNREACHABLE_MESSAGE, 500);
        expect(watched.cause()).toBe('provider');

        injector.destroy();
        online.mockReturnValue(false);
        window.dispatchEvent(new Event('online'));
        expect(watched.cause()).toBe('provider');
        window.dispatchEvent(new Event('offline'));
        expect(watched.cause()).toBe('provider');
        injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
    });
});
