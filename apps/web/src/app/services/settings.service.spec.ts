import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { inject, TestBed } from '@angular/core/testing';
import { StorageMap } from '@ngx-pwa/local-storage';
import { STORE_KEY } from '@iptvnator/shared/interfaces';
import { SettingsService } from './settings.service';
import { firstValueFrom } from 'rxjs';

describe('Service: Settings', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [SettingsService],
            imports: [HttpClientTestingModule],
        });
    });

    it('should create a service instance', inject(
        [SettingsService],
        (service: SettingsService) => {
            expect(service).toBeTruthy();
        }
    ));

    // Hugo's choice C50 A (17 Nov 2026 at 17:40): Windows' own title bar,
    // dark like the old Aurora's: Aurora is the only theme (C99 A, 20 Nov
    // 2026).
    it('tells the main process Aurora’s dark mode for the title bar', async () => {
        const testWindow = window as unknown as {
            electron?: Record<string, unknown>;
        };
        const original = testWindow.electron;
        const setNativeThemeMode = jest.fn(() => Promise.resolve());
        testWindow.electron = { setNativeThemeMode };
        try {
            const service = TestBed.inject(SettingsService);
            service.syncNativeTitleBar();
            expect(setNativeThemeMode.mock.calls).toEqual([['dark']]);

            // A main process that fails: the bar keeps its colour, in silence.
            const failing = jest.fn(() => Promise.reject(new Error('no bar')));
            testWindow.electron = { setNativeThemeMode: failing };
            service.syncNativeTitleBar();
            await Promise.resolve();
            expect(failing).toHaveBeenCalledWith('dark');

            // The web app and an older main process: nothing to tell.
            for (const bridge of [undefined, {}]) {
                testWindow.electron = bridge;
                expect(() => service.syncNativeTitleBar()).not.toThrow();
            }
        } finally {
            testWindow.electron = original;
        }
    });

    // IPTVnator asked api.github.com for its latest release to say « new
    // version available »; Aurora has no updates (Hugo #434) and shows no
    // app version (17 Nov 2026 at 03:51).
    it('asks no release server for a newer version', () => {
        const service = TestBed.inject(SettingsService);
        const api = service as unknown as Record<string, unknown>;

        expect(api['getAppVersion']).toBeUndefined();
        expect(api['isVersionOutdated']).toBeUndefined();
        service.syncNativeTitleBar();
        TestBed.inject(HttpTestingController).verify();
    });

    it('should get value from the local storage', async () => {
        const saved = { showCaptions: true };
        await firstValueFrom(
            TestBed.inject(StorageMap).set(STORE_KEY.Settings, saved)
        );

        await expect(
            firstValueFrom(
                TestBed.inject(SettingsService).getValueFromLocalStorage(
                    STORE_KEY.Settings
                )
            )
        ).resolves.toEqual(saved);
    });
});
