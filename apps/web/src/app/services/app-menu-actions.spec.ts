import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { ElectronBridgeAppMenuAction } from '@iptvnator/shared/interfaces';
import { startAppMenuActions } from './app-menu-actions';

describe('desktop menu actions', () => {
    const original = window.electron;
    let navigate: jest.Mock;
    let action: (value: ElectronBridgeAppMenuAction) => void | Promise<void>;
    let unsubscribe: jest.Mock;

    beforeEach(() => {
        navigate = jest.fn().mockResolvedValue(true);
        unsubscribe = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigateByUrl: navigate } },
            ],
        });
        window.electron = {
            onAppMenuAction: jest.fn((callback) => {
                action = callback;
                return unsubscribe;
            }),
        } as unknown as typeof original;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = original;
    });

    it('works without a desktop bridge', () => {
        window.electron = undefined!;
        expect(() =>
            TestBed.runInInjectionContext(startAppMenuActions)
        ).not.toThrow();
    });

    it('registers immediately, routes Settings and detaches with its owner', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        await action('settings');
        expect(navigate.mock.calls).toEqual([['/workspace/settings']]);
        TestBed.resetTestingModule();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    // IPTVnator's menu also sent « check-for-updates »; its updater left
    // (C531 A): an old or unknown action opens nothing, About included.
    it('ignores any action but Settings', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        await action('check-for-updates' as ElectronBridgeAppMenuAction);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('ignores Settings once its owner is destroyed', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        TestBed.resetTestingModule();
        await action('settings');
        expect(navigate).not.toHaveBeenCalled();
    });
});
