import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import {
    ERROR,
    STALKER_REQUEST,
    XTREAM_REQUEST,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { ElectronService } from './electron.service';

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

/**
 * 3R-PC-BANDEAU-HORS-LIGNE-F5 (the 5th window, 11 Dec 2026): on the PC
 * without any network, a portal request's toast said its provider, or the
 * detailed sentence, next to the sheet's « Pas de connexion Internet » — and
 * stayed up to 5 s next to the sheet that came back. It says the connection
 * now, as the sheet and the phone do, and goes with the next answer. Apart
 * from electron.service.spec.ts, at eslint's max-lines.
 */
describe('ElectronService — the PC without any network', () => {
    const electronBridge = {
        stalkerRequest: jest.fn(),
        xtreamRequest: jest.fn(),
        resetAllHostConnectivityGuards: jest.fn(),
    };
    const translateService = { instant: jest.fn((key: string) => key) };
    let toasts: ReturnType<typeof closableToast>[];
    let snackBar: { open: jest.Mock };
    let service: ElectronService;

    const stalkerPayload = {
        url: 'http://portal.example/portal.php',
        macAddress: '00:1A:79:00:00:01',
        params: { type: 'stb', action: 'get_profile' },
    };
    const xtreamPayload = {
        url: 'https://provider.example',
        params: {
            username: 'user',
            password: 'pass',
            action: 'get_vod_info',
        },
    };
    const xtreamFailure = `Error invoking remote method 'XTREAM_REQUEST': Error: getaddrinfo ENOTFOUND provider.example`;
    const stalkerFailure = `Error invoking remote method 'STALKER_REQUEST': Error: getaddrinfo ENOTFOUND portal.example`;
    const outOfTime = `Error invoking remote method 'XTREAM_REQUEST': timeout of 30000ms exceeded`;

    const offline = (onLine = false) =>
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);

    /** A film card asked, then its answer. */
    const xtreamAnswers = () =>
        electronBridge.xtreamRequest.mockResolvedValue({
            payload: { info: { name: 'Film' } },
            action: 'get_vod_info',
        });

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        // jsdom throws on a one-argument postMessage (Chromium takes it): an
        // Xtream answer would land in the failure path, as in
        // electron.service.spec.ts.
        jest.spyOn(window, 'postMessage').mockImplementation(() => undefined);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electronBridge,
        });
        electronBridge.stalkerRequest.mockReset();
        electronBridge.xtreamRequest.mockReset();
        electronBridge.resetAllHostConnectivityGuards
            .mockReset()
            .mockResolvedValue({ success: true });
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
        translateService.instant.mockClear();

        TestBed.configureTestingModule({
            providers: [
                ElectronService,
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: jest.fn() },
                },
                { provide: LazySnackBar, useValue: snackBar },
                {
                    provide: SettingsStore,
                    useValue: {
                        getTrustOptions: jest.fn(() => ({
                            trustedInsecureTlsHosts: [],
                            trustedPrivateNetworkEpgUrls: [],
                        })),
                    },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: TranslateService, useValue: translateService },
            ],
        });
        service = TestBed.inject(ElectronService);
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: undefined,
        });
        jest.restoreAllMocks();
    });

    it('says there is no connection for Xtream, and the result keeps why', async () => {
        offline();
        electronBridge.xtreamRequest.mockRejectedValue(
            new Error(xtreamFailure)
        );

        const result = await service.sendIpcEvent(
            XTREAM_REQUEST,
            xtreamPayload
        );
        await settle();

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.OFFLINE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translateService.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.XTREAM',
            expect.anything()
        );
        expect(result).toEqual({
            type: ERROR,
            status: 500,
            message: xtreamFailure,
        });
    });

    it('says there is no connection for Stalker, and the error keeps its text', async () => {
        offline();
        electronBridge.stalkerRequest.mockRejectedValue(
            new Error(stalkerFailure)
        );

        await expect(
            service.sendIpcEvent(STALKER_REQUEST, stalkerPayload)
        ).rejects.toThrow(stalkerFailure);
        await settle();

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.OFFLINE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translateService.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.STALKER',
            expect.anything()
        );
    });

    it('closes the no-connection toast with the next Xtream answer', async () => {
        offline();
        electronBridge.xtreamRequest.mockRejectedValueOnce(
            new Error(xtreamFailure)
        );
        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);
        await settle();
        expect(toasts).toHaveLength(1);
        expect(toasts[0].dismiss).not.toHaveBeenCalled();

        offline(true);
        xtreamAnswers();
        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);

        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
        // The answer opens nothing of its own.
        expect(toasts).toHaveLength(1);
    });

    it('closes the provider-silent toast with the next Stalker answer', async () => {
        electronBridge.stalkerRequest.mockRejectedValueOnce(
            new Error(
                `Error invoking remote method 'STALKER_REQUEST': AxiosError: timeout of 15000ms exceeded`
            )
        );
        await expect(
            service.sendIpcEvent(STALKER_REQUEST, stalkerPayload)
        ).rejects.toThrow();
        await settle();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );

        electronBridge.stalkerRequest.mockResolvedValue({ js: { id: 7 } });
        await service.sendIpcEvent(STALKER_REQUEST, stalkerPayload);

        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
    });

    it("leaves a detailed failure's toast with the next answer", async () => {
        electronBridge.xtreamRequest.mockRejectedValueOnce(
            new Error('Request failed with status code 502')
        );
        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);
        await settle();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.XTREAM',
            'CLOSE',
            { duration: 5000 }
        );

        xtreamAnswers();
        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);

        expect(toasts[0].dismiss).not.toHaveBeenCalled();
    });

    it('keeps the toast for a probe or a connection test, which may ask another provider', async () => {
        electronBridge.xtreamRequest.mockRejectedValueOnce(
            new Error(outOfTime)
        );
        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);
        await settle();
        expect(toasts).toHaveLength(1);

        xtreamAnswers();
        await service.sendIpcEvent(XTREAM_REQUEST, {
            ...xtreamPayload,
            connectionTest: true,
        });
        await service.sendIpcEvent(XTREAM_REQUEST, {
            ...xtreamPayload,
            probe: { requestId: 'probe-1', deadlineAt: Date.now() + 5000 },
        });
        expect(toasts[0].dismiss).not.toHaveBeenCalled();

        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);
        expect(toasts[0].dismiss).toHaveBeenCalledTimes(1);
    });

    it('closes nothing before any failure loaded the helper', async () => {
        const load = jest.spyOn(service, 'loadRequestFailureToasts');
        xtreamAnswers();
        electronBridge.stalkerRequest.mockResolvedValue({ js: { id: 7 } });

        await service.sendIpcEvent(XTREAM_REQUEST, xtreamPayload);
        await service.sendIpcEvent(STALKER_REQUEST, stalkerPayload);

        // An answer never loads it: the initial-bytes ratchet.
        expect(load).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    describe('the network back', () => {
        const networkBack = () => window.dispatchEvent(new Event('online'));

        it('makes the main process forget every failure, once per return', () => {
            networkBack();
            expect(
                electronBridge.resetAllHostConnectivityGuards
            ).toHaveBeenCalledTimes(1);
            expect(
                electronBridge.resetAllHostConnectivityGuards
            ).toHaveBeenCalledWith();

            networkBack();
            expect(
                electronBridge.resetAllHostConnectivityGuards
            ).toHaveBeenCalledTimes(2);
        });

        it('stops listening once the service is gone', () => {
            TestBed.resetTestingModule();
            networkBack();
            expect(
                electronBridge.resetAllHostConnectivityGuards
            ).not.toHaveBeenCalled();
        });

        it('keeps a failed reset quiet', () => {
            const quiet = jest.fn();
            electronBridge.resetAllHostConnectivityGuards.mockReturnValue({
                catch: quiet,
            });
            networkBack();
            expect(quiet).toHaveBeenCalledTimes(1);
            // What it swallows: nothing comes back from it.
            expect(quiet.mock.calls[0][0](new Error('gone'))).toBeUndefined();
        });

        it('lets a bridge without the reset, or no bridge, pass', () => {
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: {
                    ...electronBridge,
                    resetAllHostConnectivityGuards: undefined,
                },
            });
            networkBack();
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: undefined,
            });
            networkBack();
            // A listener that threw would land in jsdom's console.error.
            expect(console.error).not.toHaveBeenCalled();
        });
    });
});
