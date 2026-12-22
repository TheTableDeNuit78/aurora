import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AppMaintenanceService } from './app-maintenance.service';

describe('AppMaintenanceService', () => {
    const original = window.electron;
    let navigate: jest.Mock;
    beforeEach(() => {
        navigate = jest.fn().mockResolvedValue(true);
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigateByUrl: navigate } },
            ],
        });
    });
    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = original;
    });

    it('keeps settings available in a browser', async () => {
        window.electron = undefined!;
        await TestBed.inject(AppMaintenanceService).openSettings();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith('/workspace/settings');
    });

    // IPTVnator's « Check for updates » went with its updater (C531 A): even a
    // bridge that still offered one is never asked, and About is not opened.
    it('offers no update check, even through an old bridge', async () => {
        const check = jest.fn();
        const status = jest.fn();
        window.electron = {
            checkForAppUpdate: check,
            getAppUpdateStatus: status,
        } as unknown as typeof original;
        const service = TestBed.inject(AppMaintenanceService);
        expect('checkForUpdates' in service).toBe(false);
        expect('canCheckForUpdates' in service).toBe(false);
        await service.openSettings();
        expect(navigate.mock.calls).toEqual([['/workspace/settings']]);
        expect(check).not.toHaveBeenCalled();
        expect(status).not.toHaveBeenCalled();
    });
});
