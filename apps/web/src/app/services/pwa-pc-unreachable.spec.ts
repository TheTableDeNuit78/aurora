import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationError, Router } from '@angular/router';
import type { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { Subject } from 'rxjs';
import { forwardPwaXtreamRequest } from './pwa-xtream-request';
import {
    forwardPwaXtreamRequest as loadedWith,
    isModuleLoadFailure,
    watchPcUnreachable,
} from './pwa-pc-unreachable';
import { requestFailureToasts } from './request-failure-toast';

/** What each browser says of a module the PC no longer serves. */
const CHROMIUM = new TypeError(
    'Failed to fetch dynamically imported module: http://192.168.1.20:4333/chunk-V66WPMC7.js'
);
const FIREFOX = new TypeError(
    'error loading dynamically imported module: http://192.168.1.20:4333/chunk-V66WPMC7.js'
);
const SAFARI = new TypeError('Importing a module script failed.');

const FILM_SHEET = '/workspace/xtreams/acc-1/vod/201/502';

describe('isModuleLoadFailure', () => {
    it.each([
        ['Chromium', CHROMIUM],
        ['Firefox', FIREFOX],
        ['Safari', SAFARI],
    ])('a module %s could not fetch', (_browser, error) => {
        expect(isModuleLoadFailure(error)).toBe(true);
    });

    it.each([
        ['a guard that refused', new Error('Navigation refused')],
        ['a request that failed', new TypeError('Failed to fetch')],
        ['a bare sentence', 'Failed to fetch dynamically imported module'],
        ['a message that is no text', { message: 42 }],
        [
            'a message that only prints as one',
            { message: ['Failed to fetch dynamically imported module: x.js'] },
        ],
        ['nothing', null],
        ['undefined', undefined],
    ])('not %s', (_what, error) => {
        expect(isModuleLoadFailure(error)).toBe(false);
    });
});

describe('watchPcUnreachable', () => {
    let events: Subject<unknown>;
    let open: jest.Mock;
    let dismissed: Subject<void>;
    let snackBar: Pick<LazySnackBar, 'open'>;

    beforeEach(() => {
        events = new Subject<unknown>();
        dismissed = new Subject<void>();
        open = jest.fn().mockResolvedValue({ afterDismissed: () => dismissed });
        snackBar = { open };
        TestBed.configureTestingModule({
            providers: [{ provide: Router, useValue: { events } }],
        });
        watchPcUnreachable(TestBed.inject(Injector), snackBar, {
            instant: (key: string) => `«${key}»`,
        });
    });

    const failed = (error: unknown) =>
        new NavigationError(1, FILM_SHEET, error);
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    // 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 Dec 2026 at 15:45: « Je
    // n'ai pas vu le bandeau en bas de mon écran »): the film touched once
    // the PC had gone, its sheet's code never fetched — nothing was said.
    it('a screen whose code the PC no longer serves says the PC does not answer', async () => {
        events.next(failed(CHROMIUM));
        await settle();

        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
            '«PORTALS.REQUEST_ERRORS.PC_UNREACHABLE»',
            '«CLOSE»',
            { duration: 5000 }
        );
    });

    // APK-MOBILE.md, 4.37: its code came with it, no PC serves it.
    it('in the phone app, says to open it again, never a PC', async () => {
        Object.assign(globalThis, { AuroraPhone: { tell: jest.fn() } });
        try {
            events.next(failed(CHROMIUM));
            await settle();
            expect(open.mock.calls.map(([words]) => words)).toEqual([
                '«STARTUP.LOST_PC»',
            ]);
        } finally {
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
        }
    });

    it.each([
        ['Firefox', FIREFOX],
        ['Safari', SAFARI],
    ])('the same in %s', async (_browser, error) => {
        events.next(failed(error));
        await settle();

        expect(open).toHaveBeenCalledTimes(1);
    });

    it('once while the sentence shows, then again once it is gone', async () => {
        events.next(failed(CHROMIUM));
        await settle();
        events.next(failed(CHROMIUM));
        await settle();
        expect(open).toHaveBeenCalledTimes(1);

        dismissed.next();
        events.next(failed(CHROMIUM));
        await settle();
        expect(open).toHaveBeenCalledTimes(2);
    });

    it('one toast with the request the PC no longer answered, for the same touch', async () => {
        // pwa-xtream-request.ts says it through the same helper.
        void requestFailureToasts(snackBar).open(
            '«PORTALS.REQUEST_ERRORS.PC_UNREACHABLE»',
            '«CLOSE»',
            { duration: 5000 }
        );
        events.next(failed(CHROMIUM));
        await settle();

        expect(open).toHaveBeenCalledTimes(1);
    });

    it('another navigation failure, or a navigation that ended, says nothing', async () => {
        events.next(failed(new Error('Navigation refused')));
        events.next(failed(new TypeError('Failed to fetch')));
        events.next(new NavigationEnd(2, FILM_SHEET, FILM_SHEET));
        await settle();

        expect(open).not.toHaveBeenCalled();
    });

    it('stops listening with the app', () => {
        expect(events.observed).toBe(true);
        TestBed.resetTestingModule();
        expect(events.observed).toBe(false);
    });
});

it('loads the transport that says a request failed with it', () => {
    expect(loadedWith).toBe(forwardPwaXtreamRequest);
});
