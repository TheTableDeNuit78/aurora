import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { STALKER_REQUEST } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { PwaService } from './pwa.service';

/*
 * 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: the PC serving the phone did not answer
 * at all — before, « Échec de la requête Stalker : Failed to fetch
 * (statut —) », or Angular's English with the PC's address. The toast only:
 * the error stays the one `fetch` or Angular threw. Beside
 * `pwa.service.spec.ts`, its own file: that one is at the `max-lines` cap.
 */
describe('PwaService — the PC serving the phone does not answer', () => {
    const portal = 'http://portal.example:8080/portal.php';
    let http: HttpTestingController;
    let service: PwaService;
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule],
            providers: [
                PwaService,
                { provide: Router, useValue: { events: new Subject() } },
                {
                    provide: LazySnackBar,
                    useValue: { open: jest.fn().mockResolvedValue(null) },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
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

    const toast = () => TestBed.inject(LazySnackBar).open as jest.Mock;
    const translate = () =>
        TestBed.inject(TranslateService).instant as jest.Mock;

    /** A Stalker request whose rejection is returned, never thrown. */
    function requestNoAnswer(): Promise<unknown> {
        return (
            service.sendIpcEvent(STALKER_REQUEST, {
                url: portal,
                macAddress: '00:1A:79:AA:BB:CC',
                params: { action: 'get_ordered_list' },
            }) as Promise<unknown>
        ).then(
            () => {
                throw new Error('expected rejection');
            },
            (error: unknown) => error
        );
    }

    /** The PC registers the portal's address: the request goes on to fetch. */
    async function registerTarget(): Promise<void> {
        await Promise.resolve();
        for (const registration of http.match((candidate) =>
            candidate.url.endsWith('/provider-targets')
        ))
            registration.flush({ targetId: 'target-1' });
    }

    it('says the PC does not answer when its request got no answer at all, the error unchanged', async () => {
        const noAnswer = new TypeError('Failed to fetch');
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(noAnswer) as unknown as typeof fetch;
        const outcome = requestNoAnswer();
        await registerTarget();

        expect(await outcome).toBe(noAnswer);
        expect((noAnswer as Error).message).toBe('Failed to fetch');
        expect(toast()).toHaveBeenCalledTimes(1);
        expect(toast()).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translate()).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.STALKER',
            expect.anything()
        );
    });

    // DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3: a sheet asked ahead failed
    // without a word; opened meanwhile, it says what its request would have.
    it.each([
        ['PC_UNREACHABLE', { message: 'Unknown Error', status: 0 }],
        [
            'PROVIDER_UNREACHABLE',
            { message: 'timeout of 30000ms exceeded', status: 500 },
        ],
    ])('says a quiet Xtream failure once asked to: %s', async (key, error) => {
        await service.sayXtreamFailure(error);
        expect(toast()).toHaveBeenCalledTimes(1);
        expect(toast()).toHaveBeenCalledWith(
            `PORTALS.REQUEST_ERRORS.${key}`,
            'CLOSE',
            { duration: 5000 }
        );
    });

    // Stryker, 11 Dec 2026 at 04:42 (pwa.service.ts:684, `instanceof Object`
    // → `true` survived): a rejection that is no object cannot carry the
    // mark — setting it would throw a TypeError in its place. It goes on as
    // it came.
    it('lets a rejection that is no object through as it came', async () => {
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue('no answer') as unknown as typeof fetch;
        const outcome = requestNoAnswer();
        await registerTarget();

        expect(await outcome).toBe('no answer');
        expect(toast()).toHaveBeenCalledTimes(1);
    });

    it('says it too when the PC does not answer as the address registers, without its address', async () => {
        globalThis.fetch = jest.fn() as unknown as typeof fetch;
        const outcome = requestNoAnswer();
        await Promise.resolve();
        for (const registration of http.match((candidate) =>
            candidate.url.endsWith('/provider-targets')
        ))
            registration.error(new ProgressEvent('error'), {
                status: 0,
                statusText: 'Unknown Error',
            });
        const error = (await outcome) as { status?: number; message?: string };

        expect(globalThis.fetch).not.toHaveBeenCalled();
        // Angular's own rejection, as before.
        expect(error.status).toBe(0);
        expect(error.message).toMatch(
            /^Http failure response for .*\/provider-targets: 0 Unknown Error$/
        );
        expect(toast()).toHaveBeenCalledTimes(1);
        expect(toast()).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
    });
});
