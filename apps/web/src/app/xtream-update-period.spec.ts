import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import {
    type ComponentFixture,
    TestBed,
    waitForAsync,
} from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { Router } from '@angular/router';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    DEFAULT_SETTINGS,
    LazySnackBar,
    SettingsStore,
    XtreamNewTitlesLanguage,
} from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import {
    normalizeXtreamUpdatePeriod,
    type PlaylistMeta,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { SettingsComponent } from './settings/settings.component';
import {
    configureSettingsComponentTestBed,
    createElectronStub,
    createEpgBridgeStub,
    MockSettingsStore,
    setSettingsSection,
    stubSettingsSideEffects,
} from './settings/test-stubs/settings-test-harness.stub';
import {
    startXtreamDailyUpdate,
    XTREAM_UPDATE_CHECK_MS,
} from './xtream-daily-update-runtime';
import { periodFor } from './xtream-update-period';

const HOUR = 60 * 60 * 1000;

/**
 * 3R-NOUVEAUTES-REGLAGE (C369 1 d; Hugo, 7 Dec 2026 at 02:20: « 1 heure,
 * 6 heures, 12 heures ou 24 heures »): how often the new films and series
 * are looked for, the hour by default.
 */
describe('periodFor (3R-NOUVEAUTES-REGLAGE)', () => {
    it('keeps today’s rhythm without a choice: the hour in use, 6 h left alone', () => {
        expect(periodFor(undefined, true)).toBe(60 * 60 * 1000);
        expect(periodFor(undefined, false)).toBe(6 * 60 * 60 * 1000);
    });

    it('the hour chosen holds while he uses the app; left alone, never more often than 6 h', () => {
        expect(periodFor('1h', true)).toBe(60 * 60 * 1000);
        expect(periodFor('1h', false)).toBe(6 * 60 * 60 * 1000);
    });

    it('6 h, 12 h and 24 h hold all the time', () => {
        expect(periodFor('6h', true)).toBe(6 * 60 * 60 * 1000);
        expect(periodFor('6h', false)).toBe(6 * 60 * 60 * 1000);
        expect(periodFor('12h', true)).toBe(12 * 60 * 60 * 1000);
        expect(periodFor('12h', false)).toBe(12 * 60 * 60 * 1000);
        expect(periodFor('24h', true)).toBe(24 * 60 * 60 * 1000);
        expect(periodFor('24h', false)).toBe(24 * 60 * 60 * 1000);
    });

    it('an unknown value in the settings file is the hour', () => {
        expect(periodFor('weekly', true)).toBe(HOUR);
        expect(periodFor(null, true)).toBe(HOUR);
        expect(periodFor(24, false)).toBe(6 * HOUR);
    });

    it('the settings: the hour by default, anything unknown the hour', () => {
        expect(DEFAULT_SETTINGS.xtreamUpdatePeriod).toBe('1h');
        expect(normalizeXtreamUpdatePeriod(undefined)).toBe('1h');
        expect(normalizeXtreamUpdatePeriod('weekly')).toBe('1h');
        expect(normalizeXtreamUpdatePeriod(null)).toBe('1h');
        for (const choice of ['1h', '6h', '12h', '24h'] as const) {
            expect(normalizeXtreamUpdatePeriod(choice)).toBe(choice);
        }
    });
});

describe('startXtreamDailyUpdate follows « Nouveautés » without a restart', () => {
    const start = Date.UTC(2026, 11, 7, 12);
    const host = window as unknown as {
        electron?: unknown;
        requestIdleCallback?: unknown;
    };
    const savedElectron = host.electron;
    const savedIdle = host.requestIdleCallback;
    /** Updated 2 h before the app opened. */
    const account = {
        _id: 'account-1',
        title: 'Compte',
        updateDate: start - 2 * HOUR,
    } as unknown as PlaylistMeta;
    let choice: WritableSignal<XtreamUpdatePeriod | undefined>;
    let refresh: { isDue: jest.Mock; updateAccount: jest.Mock };

    beforeEach(async () => {
        const { PlayingAnywhereService } =
            await import('@iptvnator/ui/playback/playing-streams');
        jest.useFakeTimers({ now: start });
        host.electron = { xtreamUpdateCatalog: jest.fn() };
        delete host.requestIdleCallback;
        choice = signal<XtreamUpdatePeriod | undefined>('24h');
        refresh = {
            isDue: jest.fn(
                (playlist: PlaylistMeta, now: number, period: number) =>
                    now - Number(playlist.updateDate) >= period
            ),
            updateAccount: jest
                .fn()
                .mockResolvedValue({ status: 'skipped', reason: 'busy' }),
        };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: true },
                        { selector: selectAllPlaylistsMeta, value: [account] },
                    ],
                }),
                { provide: XtreamDailyRefreshService, useValue: refresh },
                { provide: LazySnackBar, useValue: { open: jest.fn() } },
                { provide: Router, useValue: { navigateByUrl: jest.fn() } },
                { provide: TranslateService, useValue: { instant: jest.fn() } },
                {
                    provide: XtreamNewTitlesLanguage,
                    useValue: { count: jest.fn() },
                },
                {
                    provide: PlayingAnywhereService,
                    useValue: { playingNow: signal<readonly string[]>([]) },
                },
                {
                    provide: SettingsStore,
                    useValue: { xtreamUpdatePeriod: choice },
                },
            ],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
        host.electron = savedElectron;
        if (savedIdle === undefined) delete host.requestIdleCallback;
        else host.requestIdleCallback = savedIdle;
    });

    it('24 h then the hour, in use, the last update 2 h old: updated at the next check, not 24 h later', async () => {
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await jest.advanceTimersByTimeAsync(0);
        // The launch's pass: 24 h chosen, the account read 2 h ago waits.
        expect(refresh.isDue).toHaveBeenCalledWith(account, start, 24 * HOUR);
        expect(refresh.updateAccount).not.toHaveBeenCalled();

        choice.set('1h');
        await jest.advanceTimersByTimeAsync(XTREAM_UPDATE_CHECK_MS);
        await jest.advanceTimersByTimeAsync(0);

        expect(refresh.isDue).toHaveBeenLastCalledWith(
            account,
            start + XTREAM_UPDATE_CHECK_MS,
            HOUR
        );
        expect(refresh.updateAccount).toHaveBeenCalled();
    });

    it('no choice saved: the hour while he uses the app, 6 h once left alone', async () => {
        choice.set(undefined);
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await jest.advanceTimersByTimeAsync(0);
        // Opening the app is using it.
        expect(refresh.isDue).toHaveBeenCalledWith(account, start, HOUR);

        // Nothing clicked nor typed for an hour and a half.
        await jest.advanceTimersByTimeAsync(3 * XTREAM_UPDATE_CHECK_MS);
        await jest.advanceTimersByTimeAsync(0);
        expect(refresh.isDue).toHaveBeenLastCalledWith(
            account,
            expect.any(Number),
            6 * HOUR
        );
    });

    it('12 h holds while he uses the app', async () => {
        choice.set('12h');
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await jest.advanceTimersByTimeAsync(0);

        expect(refresh.isDue).toHaveBeenCalledWith(account, start, 12 * HOUR);
        expect(refresh.updateAccount).not.toHaveBeenCalled();
    });
});

describe('Settings: « Nouveautés » (3R-NOUVEAUTES-REGLAGE)', () => {
    let fixture: ComponentFixture<SettingsComponent>;
    let component: SettingsComponent;
    let settingsStore: MockSettingsStore;
    const originalElectron = window.electron;

    beforeEach(waitForAsync(() => {
        configureSettingsComponentTestBed(createEpgBridgeStub());
    }));

    beforeEach(() => {
        window.electron = createElectronStub();
        settingsStore = TestBed.inject(
            SettingsStore
        ) as unknown as MockSettingsStore;
    });

    afterEach(() => {
        fixture?.destroy();
        window.electron = originalElectron;
    });

    function render(): void {
        fixture = TestBed.createComponent(SettingsComponent);
        component = fixture.componentInstance;
        stubSettingsSideEffects(component);
        setSettingsSection('general');
        fixture.detectChanges();
    }

    it('shows the 4 choices, the hour without a saved one, and saves the one taken', async () => {
        render();
        await fixture.whenStable();
        expect(component.settingsForm.get('xtreamUpdatePeriod')?.value).toBe(
            '1h'
        );

        const select = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSelectHarness.with({
                selector: '[data-test-id="select-xtream-update-period"]',
            })
        );
        await select.open();
        const options = await select.getOptions();
        expect(
            await Promise.all(options.map((option) => option.getText()))
        ).toEqual([
            'SETTINGS.XTREAM_UPDATE_PERIOD_1H',
            'SETTINGS.XTREAM_UPDATE_PERIOD_6H',
            'SETTINGS.XTREAM_UPDATE_PERIOD_12H',
            'SETTINGS.XTREAM_UPDATE_PERIOD_24H',
        ]);
        await select.clickOptions({
            text: 'SETTINGS.XTREAM_UPDATE_PERIOD_12H',
        });
        expect(component.form.changedPaths()).toContain('xtreamUpdatePeriod');

        await component.form.save(() => undefined);

        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ xtreamUpdatePeriod: '12h' }),
            expect.anything()
        );
    });

    it('shows the choice saved before', async () => {
        const saved = settingsStore.getSettings();
        jest.spyOn(settingsStore, 'getSettings').mockReturnValue({
            ...saved,
            xtreamUpdatePeriod: '24h',
        } as ReturnType<MockSettingsStore['getSettings']>);
        render();
        await fixture.whenStable();

        expect(component.settingsForm.get('xtreamUpdatePeriod')?.value).toBe(
            '24h'
        );
    });
});
