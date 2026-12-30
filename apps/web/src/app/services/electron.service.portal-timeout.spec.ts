import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import {
    ERROR,
    STALKER_REQUEST,
    XTREAM_REQUEST,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { ElectronService } from './electron.service';

/**
 * 3R-BANDEAU-STALKER-DELAI-F4: a portal that ran out of time showed « Échec de
 * la requête Stalker : timeout of 15000ms exceeded » (or the system's
 * « connect ETIMEDOUT <address> »): its toast says it in plain words now, and
 * the error keeps its text — the discovery and the sources' health read
 * « timeout » in it. Apart from electron.service.spec.ts, which reached
 * eslint's max-lines with them.
 */
describe('ElectronService — a portal that ran out of time', () => {
    const electronBridge = {
        stalkerRequest: jest.fn(),
        xtreamRequest: jest.fn(),
    };
    const snackBar = { open: jest.fn() };
    const translateService = { instant: jest.fn((key: string) => key) };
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

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electronBridge,
        });
        electronBridge.stalkerRequest.mockReset();
        electronBridge.xtreamRequest.mockReset();
        snackBar.open.mockReset().mockResolvedValue({
            onAction: () => of(undefined),
            afterDismissed: () => of(undefined),
        });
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

    it('says the Stalker provider is not answering, and the error keeps its text', async () => {
        const timeout = `Error invoking remote method 'STALKER_REQUEST': AxiosError: timeout of 15000ms exceeded`;
        electronBridge.stalkerRequest.mockRejectedValue(new Error(timeout));

        await expect(
            service.sendIpcEvent(STALKER_REQUEST, stalkerPayload)
        ).rejects.toThrow(timeout);

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translateService.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.STALKER',
            expect.anything()
        );
    });

    // 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5: the 2nd form is what the main
    // process says of a panel that accepted the connection, then ran out of
    // time (xtream.events.ts: its envelope's own words).
    it.each([
        `Error invoking remote method 'XTREAM_REQUEST': Error: connect ETIMEDOUT 10.1.2.3:8080`,
        `Error invoking remote method 'XTREAM_REQUEST': timeout of 30000ms exceeded`,
    ])(
        'says the Xtream provider is not answering, without the address, and the result keeps why (%s)',
        async (timeout) => {
            electronBridge.xtreamRequest.mockRejectedValue(new Error(timeout));

            const result = await service.sendIpcEvent(
                XTREAM_REQUEST,
                xtreamPayload
            );

            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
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
                message: timeout,
            });

            // DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3: a sheet asked ahead
            // fails without a word; opened meanwhile, it says the same.
            snackBar.open.mockClear();
            const ahead = (await service.sendIpcEvent(XTREAM_REQUEST, {
                ...xtreamPayload,
                suppressErrorLog: true,
            })) as { message: string };
            expect(snackBar.open).not.toHaveBeenCalled();
            await service.sayXtreamFailure(ahead);
            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                'CLOSE',
                { duration: 5000 }
            );
        }
    );

    it('reads it only in the helper, never from the startup path', () => {
        const source = readFileSync(
            resolvePath(
                process.cwd(),
                'apps/web/src/app/services/electron.service.ts'
            ),
            'utf8'
        );

        // 3R-PC-BANDEAU-HORS-LIGNE-F5: the helper chooses the whole sentence.
        expect(source).toMatch(/helper\.openDesktopPortalFailureToast\(/);
        expect(source).not.toMatch(/timeout of|ETIMEDOUT/);
    });
});
