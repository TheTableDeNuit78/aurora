import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { STALKER_REQUEST } from '@iptvnator/shared/interfaces';
import { Subject, of } from 'rxjs';
import { PwaService } from './pwa.service';

/** A toast the code may close, as Material's (`dismiss`). */
function closableToast() {
    const dismissed = new Subject<void>();
    return {
        onAction: () => of(undefined),
        afterDismissed: () => dismissed.asObservable(),
        dismiss: jest.fn(() => dismissed.next()),
    };
}

/** The toast opens after a few promises: let them all settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The PC's answer to a Stalker request, as `fetch` gives it. */
function answer(body: unknown): Response {
    return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => body,
    } as Response;
}

/*
 * 3R-TEL-BANDEAU-STALKER-RESTE-APRES-RETOUR-F5 (the 5th window, 11 Dec 2026):
 * on the phone, a Stalker answer did not close the toast of a passing failure
 * (no network, the PC or the portal silent) — it stayed up to 5 s next to the
 * content that came back. Xtream closed it (`pwa-xtream-request.ts`), the PC
 * too (3R-PC-BANDEAU-HORS-LIGNE-F5). Beside `pwa.service.spec.ts`, its own
 * file: that one is at the `max-lines` cap.
 */
describe('PwaService — a Stalker answer closes a passing failure toast', () => {
    const portal = 'http://portal.example:8080/portal.php';
    let http: HttpTestingController;
    let service: PwaService;
    let originalFetch: typeof fetch;
    let toasts: ReturnType<typeof closableToast>[];
    let snackBar: { open: jest.Mock };

    beforeEach(() => {
        originalFetch = globalThis.fetch;
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        toasts = [];
        // A snack-bar of its own per test: the helper keeps its toasts per
        // snack-bar, for the app's whole life.
        snackBar = {
            open: jest.fn(async () => {
                const toast = closableToast();
                toasts.push(toast);
                return toast;
            }),
        };
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule],
            providers: [
                PwaService,
                { provide: Router, useValue: { events: new Subject() } },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                {
                    provide: SwUpdate,
                    useValue: { versionUpdates: new Subject<void>() },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        service = TestBed.inject(PwaService);
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        http.verify();
        jest.restoreAllMocks();
    });

    /** `fetch` gives each of `outcomes` in turn: a `Response` or a rejection. */
    function fetchGives(...outcomes: (Response | Error)[]): void {
        const next = jest.fn();
        for (const outcome of outcomes)
            if (outcome instanceof Error) next.mockRejectedValueOnce(outcome);
            else next.mockResolvedValueOnce(outcome);
        globalThis.fetch = next as unknown as typeof fetch;
    }

    /** A Stalker request, its address registered by the PC; never throws. */
    async function request(): Promise<{ value?: unknown; error?: unknown }> {
        const outcome = (
            service.sendIpcEvent(STALKER_REQUEST, {
                url: portal,
                macAddress: '00:1A:79:AA:BB:CC',
                params: { action: 'get_ordered_list' },
            }) as Promise<unknown>
        ).then(
            (value) => ({ value }),
            (error: unknown) => ({ error })
        );
        await Promise.resolve();
        for (const registration of http.match((candidate) =>
            candidate.url.endsWith('/provider-targets')
        ))
            registration.flush({ targetId: 'target-1' });
        const settled = await outcome;
        await settle();
        return settled;
    }

    const content = answer({ payload: { js: { data: [{ id: 7 }] } } });

    it('closes the PC-silent toast with the next answer', async () => {
        fetchGives(new TypeError('Failed to fetch'), content);

        expect((await request()).error).toBeInstanceOf(TypeError);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(toasts).toHaveLength(1);
        expect(toasts[0].dismiss).not.toHaveBeenCalled();

        expect((await request()).value).toEqual({ js: { data: [{ id: 7 }] } });
        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledTimes(1);
    });

    it('closes the no-connection toast with the next answer', async () => {
        const onLine = jest
            .spyOn(navigator, 'onLine', 'get')
            .mockReturnValue(false);
        fetchGives(new TypeError('Failed to fetch'), content);

        await request();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.OFFLINE',
            'CLOSE',
            { duration: 5000 }
        );

        onLine.mockReturnValue(true);
        await request();
        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
    });

    it('closes the portal-silent toast with the next answer', async () => {
        fetchGives(
            answer({
                message: 'Bad Gateway (ECONNREFUSED)',
                status: 502,
                code: 'ECONNREFUSED',
            }),
            content
        );

        await request();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );

        await request();
        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
    });

    it("leaves a detailed failure's toast with the next answer", async () => {
        fetchGives(answer({ message: 'Not Found', status: 404 }), content);

        await request();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.STALKER',
            'CLOSE',
            { duration: 5000 }
        );

        await request();
        expect(toasts[0].dismiss).not.toHaveBeenCalled();
    });

    it('closes nothing before any failure loaded the helper', async () => {
        const load = jest.spyOn(service, 'loadRequestFailureToasts');
        fetchGives(content);

        expect((await request()).value).toEqual({ js: { data: [{ id: 7 }] } });

        // An answer never loads it: the initial-bytes ratchet.
        expect(load).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
    });
});
