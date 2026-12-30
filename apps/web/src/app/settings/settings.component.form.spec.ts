import { FormArray, FormControl } from '@angular/forms';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    DASHBOARD_RAIL_DEFAULT_ORDER,
    Language,
    StartupBehavior,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { DEFAULT_SETTINGS as APP_DEFAULT_SETTINGS } from '@iptvnator/services';
import { TranslateService } from '@ngx-translate/core';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsStore } from '../services/settings-store.service';
import { AppDateLocaleService } from '../app-date-locales';
import { SettingsComponent } from './settings.component';
import {
    configureSettingsComponentTestBed,
    createElectronStub,
    createEpgBridgeStub,
    DEFAULT_DASHBOARD_RAILS,
    DEFAULT_SETTINGS,
    MatSnackBarStub,
    MockSettingsStore,
    setSettingsSection,
} from './test-stubs/settings-test-harness.stub';

/**
 * Everything the rendered settings form does: hydration from the store, the
 * section outputs that write straight through, and the submit path.
 */
describe('SettingsComponent form', () => {
    let component: SettingsComponent;
    let fixture: ComponentFixture<SettingsComponent>;
    let settingsStore: MockSettingsStore;
    let translate: TranslateService;
    let snackBar: MatSnackBarStub;
    let epgBridge: Partial<EpgRuntimeBridgeService>;
    const originalElectron = window.electron;

    beforeEach(waitForAsync(() => {
        epgBridge = createEpgBridgeStub();
        configureSettingsComponentTestBed(epgBridge);
    }));

    beforeEach(() => {
        window.electron = createElectronStub();

        fixture = TestBed.createComponent(SettingsComponent);
        settingsStore = TestBed.inject(
            SettingsStore
        ) as unknown as MockSettingsStore;
        translate = TestBed.inject(TranslateService);
        snackBar = TestBed.inject(MatSnackBar) as unknown as MatSnackBarStub;

        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    /** The page closed, then a new one. */
    const reopen = async () => {
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await fixture.whenStable();
    };
    const restarts = () => component.form.restartPendingControls();

    // C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora is the only
    // theme. Appearance keeps the cover size, the titles and the order of the
    // top bar (4-20), and offers no theme to pick — no row, no vignette, no
    // button for any saved value.
    it('offers no theme to pick in Appearance', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        expect(
            [...page.querySelectorAll('[data-setting-id]')].map((row) =>
                row.getAttribute('data-setting-id')
            )
        ).toEqual(['cover-size', 'cover-titles', 'bar-order']);
        expect(page.querySelector('[data-test-id="select-theme"]')).toBeNull();
        expect(page.querySelector('[data-theme-preview]')).toBeNull();
        for (const value of [
            'LIGHT_THEME',
            'DARK_THEME',
            'CREAM_THEME',
            'MOCHA_THEME',
            'NIGHT_OWL_THEME',
            'BLACK_OLED_THEME',
            'AURORA_THEME',
            'SYSTEM_THEME',
        ]) {
            expect(page.querySelector(`[data-test-id="${value}"]`)).toBeNull();
        }
        // 3R-THEMES-RESTE-MORT-F4: not even a value the form would save.
        expect(component.settingsForm.get('theme')).toBeNull();
    });

    it('takes a key saved in another tab without saving an unrelated draft', async () => {
        await fixture.whenStable();
        const form = component.settingsForm;
        form.controls.showCaptions.setValue(!form.controls.showCaptions.value);
        form.markAsDirty();
        settingsStore.savedTmdbApiKey.set('synthetic-other-tab-key');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(form.controls.tmdb.controls.apiKey.value).toBe(
            'synthetic-other-tab-key'
        );
        expect(component.form.changedPaths()).toEqual(['showCaptions']);
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();
    });

    it('keeps a staged key edit when another tab saves a replacement', async () => {
        await fixture.whenStable();
        const key = component.settingsForm.controls.tmdb.controls.apiKey;
        key.setValue('synthetic-draft-key');
        key.markAsDirty();
        settingsStore.savedTmdbApiKey.set('synthetic-other-tab-key');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(key.value).toBe('synthetic-draft-key');
        expect(component.form.changedPaths()).toContain('tmdb.apiKey');
        await component.form.save(() => undefined);
        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({
                tmdb: { enabled: false, apiKey: 'synthetic-draft-key' },
            }),
            expect.anything()
        );
    });

    it('stages the desktop portal pause setting until Save', async () => {
        const checkbox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="portal-connectivity-toggle"] button[role="switch"]'
        ) as HTMLButtonElement;
        expect(checkbox).not.toBeNull();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');
        checkbox.click();
        fixture.detectChanges();
        expect(
            component.settingsForm.get('portalConnectivityGuard')?.value
        ).toBe(false);
        expect(window.electron.updateSettings).not.toHaveBeenCalled();
        component.form.hydrateFromStore();
        fixture.detectChanges();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');
        checkbox.click();
        await component.form.save(() => undefined);
        expect(window.electron.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ portalConnectivityGuard: false })
        );
    });

    // Hugo, 17 Nov 2026: « Français seul, coché d'office ».
    it('saves French-only content and announces it once the desktop backend applied it', async () => {
        const order: string[] = [];
        const announced = () => order.push('announced');
        window.addEventListener('aurora-content-language-changed', announced);
        (window.electron.updateSettings as jest.Mock).mockImplementation(
            async () => {
                await Promise.resolve();
                order.push('backend');
            }
        );
        try {
            const toggle = (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="show-french-content-only-toggle"] button[role="switch"]'
            ) as HTMLButtonElement;
            expect(toggle).not.toBeNull();
            expect(toggle.getAttribute('aria-checked')).toBe('true');

            // Another setting saved: the lists are not read again.
            const captions = component.settingsForm.controls.showCaptions;
            captions.setValue(!captions.value);
            await component.form.save(() => undefined);
            expect(order).toEqual(['backend']);

            toggle.click();
            fixture.detectChanges();
            expect(
                component.settingsForm.get('showFrenchContentOnly')?.value
            ).toBe(false);
            await component.form.save(() => undefined);
            expect(window.electron.updateSettings).toHaveBeenLastCalledWith(
                expect.objectContaining({ showFrenchContentOnly: false })
            );
            expect(order).toEqual(['backend', 'backend', 'announced']);
        } finally {
            window.removeEventListener(
                'aurora-content-language-changed',
                announced
            );
        }
    });

    it('stages the posters-only cover wall until Save', async () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const checkbox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="cover-titles-toggle"] button[role="switch"]'
        ) as HTMLButtonElement;
        expect(checkbox).not.toBeNull();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');

        checkbox.click();
        fixture.detectChanges();

        expect(component.settingsForm.get('showCoverTitles')?.value).toBe(
            false
        );
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        // Idea 16: turned off on the Playback page, saved with the rest.
        component.settingsForm.patchValue({
            subtitlesWhenMuted: false,
            subtitlesAfterBack: false,
        });

        await component.form.save(() => undefined);

        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({
                showCoverTitles: false,
                subtitlesWhenMuted: false,
                subtitlesAfterBack: false,
            }),
            expect.anything()
        );
    });

    it('hides the portal pause setting when the desktop bridge is unavailable', () => {
        fixture.destroy();
        (window as { electron?: typeof window.electron }).electron = undefined;
        fixture = TestBed.createComponent(SettingsComponent);
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="portal-connectivity-setting"]'
            )
        ).toBeNull();
    });

    // 5-REGLAGES-SAUVEGARDE-ET-TELEPHONE-VIDES-D-ABORD-F3
    it('asks how the backup and the phone’s server are as it opens, before their pages are', () => {
        fixture.destroy();
        const firebaseBackupStatus = jest.fn(
            () => new Promise(() => undefined)
        );
        const hostedServerControl = jest.fn(() => new Promise(() => undefined));
        window.electron = Object.assign(createElectronStub(), {
            firebaseBackupStatus,
            hostedServerControl,
        }) as unknown as typeof window.electron;
        fixture = TestBed.createComponent(SettingsComponent);
        fixture.detectChanges();
        expect(firebaseBackupStatus).toHaveBeenCalledTimes(1);
        expect(hostedServerControl.mock.calls).toEqual([['status']]);
    });

    describe('Get and set settings on component init', () => {
        const settings = {
            language: Language.FRENCH,
            player: VideoPlayer.Html5Player,
            coverSize: 'large',
        };
        // The phone app's own choice (4.43) is never in the PC's form.
        const defaults = { ...DEFAULT_SETTINGS, phoneUpdatePeriod: undefined };

        it('should init default settings if previous config was not saved', async () => {
            await component.ngOnInit();

            expect(component.settingsForm.value).toEqual(defaults);
        });

        it('should get and apply custom settings', () => {
            settingsStore._setSettings({
                ...DEFAULT_SETTINGS,
                ...settings,
            });

            component.form.hydrateFromStore();

            expect(component.settingsForm.value).toEqual({
                ...defaults,
                ...settings,
            });
        });

        // The sections are OnPush and a Discard or backup import patches the
        // form outside their template events, so the section must mark
        // itself on the form's events. The fixture renders on its own here:
        // a forced detectChanges() would hide a section that is not marked.
        // Shown on the cover size since the theme row left (C99 A).
        it('re-renders section selections after a value-only form patch', async () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const largeCover = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="cover-size-large"]'
                );
            fixture.autoDetectChanges();
            await fixture.whenStable();
            expect(largeCover()?.getAttribute('aria-checked')).toBe('false');

            component.settingsForm.patchValue({ coverSize: 'large' });
            await fixture.whenStable();

            expect(largeCover()?.getAttribute('aria-checked')).toBe('true');
        });

        it('hydrates a shared web controls opt-out from the settings store', () => {
            settingsStore._setSettings({
                webPlayerSharedControls: false,
            });

            component.form.hydrateFromStore();

            expect(
                component.settingsForm.get('webPlayerSharedControls')?.value
            ).toBe(false);
        });
    });

    describe('Section outputs', () => {
        // 5-GESTES-F1: a choice answers within its click because it changes
        // the form in memory only. An eager write would make each click wait
        // for the PC, and Discard could not revert it.
        it.each([
            ['general', { showFrenchContentOnly: false }],
            ['appearance', { coverSize: 'large', showCoverTitles: false }],
            ['dashboard', { showDashboard: false }],
            ['playback', { webPlayerSharedControls: false }],
            ['epg', { epgViewMode: 'list', epgEnabled: false }],
        ])(
            'answers every choice of « %s » within its click, writing nothing until Save',
            (section, staged) => {
                setSettingsSection(section);
                fixture.detectChanges();
                const page = fixture.nativeElement as HTMLElement;
                const all = (selector: string) =>
                    Array.from(page.querySelectorAll<HTMLElement>(selector));
                const values = () =>
                    JSON.stringify(component.settingsForm.getRawValue());
                const click = (target: HTMLElement) => {
                    target.click();
                    fixture.detectChanges();
                };
                const choose = (target: HTMLElement) => {
                    const before = values();
                    click(target);
                    expect(values()).not.toBe(before);
                };

                for (const radio of all('[role="radio"]')) {
                    if (radio.getAttribute('aria-checked') === 'true') continue;
                    choose(radio);
                    expect(radio.getAttribute('aria-checked')).toBe('true');
                }
                all('[data-move="down"]').slice(0, 1).forEach(choose);
                for (const list of all('.mat-mdc-select-trigger')) {
                    click(list);
                    const other = document.querySelector<HTMLElement>(
                        'mat-option:not([aria-selected="true"])'
                    );
                    expect(other).not.toBeNull();
                    choose(other as HTMLElement);
                }
                // The last ones first: a switch can turn off those below it.
                const switches = all('button[role="switch"]').reverse();
                expect(switches.length).toBeGreaterThan(0);
                for (const button of switches) {
                    const was = button.getAttribute('aria-checked');
                    choose(button);
                    expect(button.getAttribute('aria-checked')).not.toBe(was);
                }

                expect(component.settingsForm.getRawValue()).toMatchObject(
                    staged
                );
                expect(component.settingsForm.dirty).toBe(true);
                expect(settingsStore.updateSettings).not.toHaveBeenCalled();
                expect(window.electron.updateSettings).not.toHaveBeenCalled();
            }
        );

        // The native file picker sets the EPG control after an await, with
        // no template event in the OnPush section; its status must follow.
        it('shows the source status after a control is set outside the section', async () => {
            setSettingsSection('epg');
            fixture.autoDetectChanges();
            const epgUrls = component.settingsForm.get('epgUrl') as FormArray;
            epgUrls.push(new FormControl(''));
            await fixture.whenStable();
            const status = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    'app-epg-source-status'
                );
            expect(status()).toBeNull();

            epgUrls.at(epgUrls.length - 1).setValue('/tmp/guide.xml');
            await fixture.whenStable();

            expect(status()).not.toBeNull();
        });
    });

    describe('Dashboard controls', () => {
        it('renders dashboard controls with the expected defaults', () => {
            setSettingsSection('dashboard');
            fixture.detectChanges();

            const nativeElement = fixture.nativeElement as HTMLElement;

            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-show-dashboard"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-hero"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-live-favorites"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-recently-watched-live"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-favorite-movies-and-series"]'
                )
            ).not.toBeNull();
            expect(component.settingsForm.value.showDashboard).toBe(true);
            expect(component.settingsForm.value.dashboardRails).toEqual(
                DEFAULT_DASHBOARD_RAILS
            );
            expect(component.settingsForm.value.startupBehavior).toBe(
                StartupBehavior.FirstView
            );
            expect(component.settingsForm.value.startupWindowMode).toBe(
                'normal'
            );
        });

        it('disables dashboard surface controls when the dashboard is off', async () => {
            const showDashboard = component.settingsForm.get('showDashboard');
            const dashboardRails = component.settingsForm.get('dashboardRails');

            showDashboard?.setValue(false);
            await fixture.whenStable();

            expect(dashboardRails?.disabled).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.hero')?.disabled
            ).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.continueWatching')
                    ?.disabled
            ).toBe(true);

            showDashboard?.setValue(true);
            await fixture.whenStable();

            expect(dashboardRails?.enabled).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.hero')?.enabled
            ).toBe(true);
        });

        // Idea 195: « dans les Réglages, tu montes ou descends chaque rangée ».
        describe('the order of the rails', () => {
            const at = <T extends HTMLElement>(name: string) =>
                (fixture.nativeElement as HTMLElement).querySelector<T>(
                    `[data-test-id="dashboard-rail-order-${name}"]`
                );
            const listed = () =>
                Array.from(
                    at('list')?.querySelectorAll<HTMLElement>('li') ?? []
                ).map((line) => line.dataset['orderKey']);
            const staged = () =>
                component.settingsForm.value.dashboardRailOrder;
            const click = (name: string) => {
                at<HTMLButtonElement>(name)?.click();
                fixture.detectChanges();
            };
            const rails = (values: Record<string, boolean>) => {
                component.settingsForm
                    .get('dashboardRails')
                    ?.patchValue(values as never);
                fixture.detectChanges();
            };
            const origin = [...DASHBOARD_RAIL_DEFAULT_ORDER];

            beforeEach(() => {
                setSettingsSection('dashboard');
                fixture.detectChanges();
            });

            it('moves a rail by its arrows, then puts back the order of origin', () => {
                expect(listed()).toEqual(origin);
                expect(at<HTMLButtonElement>('reset')?.disabled).toBe(true);
                expect(at<HTMLButtonElement>(`up-${origin[0]}`)?.disabled).toBe(
                    true
                );

                click(`down-${origin[0]}`);
                const moved = [origin[1], origin[0], ...origin.slice(2)];
                expect(staged()).toEqual(moved);
                expect(listed()).toEqual(moved);
                // One change, on the page that holds it.
                expect(component.form.changedPaths()).toEqual([
                    'dashboardRailOrder',
                ]);

                click('reset');
                expect(listed()).toEqual(origin);
                expect(component.form.changedPaths()).toEqual([]);
            });

            it('lists the rails switched on; one switched off keeps its place', () => {
                rails({ [origin[1]]: false });
                expect(listed()).toEqual([origin[0], ...origin.slice(2)]);

                // Its neighbours change places over it.
                click(`up-${origin[2]}`);
                expect(staged()).toEqual([
                    origin[2],
                    origin[1],
                    origin[0],
                    ...origin.slice(3),
                ]);
            });

            it('shows no list with nothing to put in order', () => {
                rails(
                    Object.fromEntries(
                        origin.slice(1).map((key) => [key, false])
                    )
                );
                expect(at('list')).toBeNull();

                rails({ [origin[1]]: true });
                expect(listed()).toEqual(origin.slice(0, 2));

                component.settingsForm.get('showDashboard')?.setValue(false);
                fixture.detectChanges();
                expect(at('list')).toBeNull();
            });
        });
    });

    describe('Unsaved-changes bar', () => {
        const unsavedBar = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="settings-unsaved-bar"]'
            );

        it('appears once an edit lands and survives a section switch', () => {
            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            expect(unsavedBar()).not.toBeNull();

            // The form lives on the page component, not the section pages —
            // moving to another section must not swallow the pending edit.
            setSettingsSection('playback');
            fixture.detectChanges();

            expect(unsavedBar()).not.toBeNull();
            expect(component.settingsForm.dirty).toBe(true);
        });

        it('stays hidden while the form is pristine, and hides again after a successful save', async () => {
            expect(unsavedBar()).toBeNull();
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const save = jest.spyOn(component.form, 'save');
            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            component.onSubmit();
            await save.mock.results[0].value;
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        it.each(['storage', 'backend'])(
            'keeps later edits dirty when the %s save completes',
            async (pendingStep) => {
                await fixture.whenStable();
                let finishSave!: () => void;
                const pending = new Promise<void>((resolve) => {
                    finishSave = resolve;
                });
                if (pendingStep === 'storage') {
                    settingsStore.updateSettings.mockReturnValueOnce(pending);
                } else {
                    jest.spyOn(
                        window.electron,
                        'updateSettings'
                    ).mockReturnValueOnce(pending);
                }
                component.settingsForm.patchValue({
                    detailTrailerBackdrop: true,
                    startupWindowMode: 'maximized',
                });
                component.settingsForm.markAsDirty();
                const save = jest.spyOn(component.form, 'save');
                component.onSubmit();
                await Promise.resolve();

                component.settingsForm.patchValue({
                    detailTrailerBackdrop: false,
                    startupWindowMode: 'normal',
                });
                component.settingsForm.markAsDirty();
                finishSave();
                await save.mock.results[0].value;
                await fixture.whenStable();

                expect(component.settingsForm.dirty).toBe(true);
                expect(component.form.changedPaths()).toEqual([
                    'detailTrailerBackdrop',
                    'startupWindowMode',
                ]);
                expect(restarts()).toEqual(['startupWindowMode']);
                expect(window.electron.updateSettings).toHaveBeenCalledWith(
                    expect.objectContaining({
                        detailTrailerBackdrop: true,
                        startupWindowMode: 'maximized',
                    })
                );
                component.settingsForm.patchValue({
                    detailTrailerBackdrop: true,
                    startupWindowMode: 'maximized',
                });
                expect(component.form.changedPaths()).toEqual([]);
            }
        );

        it.each([
            { pendingStep: 'storage', failed: false },
            { pendingStep: 'backend', failed: false },
            { pendingStep: 'storage', failed: true },
            { pendingStep: 'backend', failed: true },
        ])(
            'ignores an older $pendingStep save after a newer save (failed: $failed)',
            async ({ pendingStep, failed }) => {
                await fixture.whenStable();
                const changeLanguage = jest
                    .spyOn(TestBed.inject(AppDateLocaleService), 'use')
                    .mockResolvedValue(undefined);
                let finishOlderSave!: () => void;
                let failOlderSave!: (error: Error) => void;
                const pending = new Promise<void>((resolve, reject) => {
                    finishOlderSave = resolve;
                    failOlderSave = reject;
                });
                if (pendingStep === 'storage') {
                    settingsStore.updateSettings.mockReturnValueOnce(pending);
                } else {
                    jest.spyOn(
                        window.electron,
                        'updateSettings'
                    ).mockReturnValueOnce(pending);
                }
                component.settingsForm.patchValue({
                    language: Language.ENGLISH,
                    startupWindowMode: 'maximized',
                });
                component.settingsForm.markAsDirty();
                const older = component.form.save(() =>
                    component.applyChangedSettings()
                );
                await Promise.resolve();

                component.settingsForm.patchValue({
                    language: Language.FRENCH,
                    startupWindowMode: 'normal',
                });
                await component.form.save(() =>
                    component.applyChangedSettings()
                );
                expect(component.settingsForm.pristine).toBe(true);

                if (failed) failOlderSave(new Error('Superseded save failed'));
                else finishOlderSave();
                await older;
                await fixture.whenStable();

                expect(component.settingsForm.pristine).toBe(true);
                expect(component.form.changedPaths()).toEqual([]);
                expect(restarts()).toEqual([]);
                expect(changeLanguage).toHaveBeenLastCalledWith(
                    Language.FRENCH
                );
                expect(window.electron.updateSettings).toHaveBeenLastCalledWith(
                    expect.objectContaining({ language: Language.FRENCH })
                );
            }
        );

        it('keeps a newer staged look while applying only the submitted language', async () => {
            await fixture.whenStable();
            const changeLanguage = jest
                .spyOn(TestBed.inject(AppDateLocaleService), 'use')
                .mockResolvedValue(undefined);
            let finishUpdate!: () => void;
            const pending = new Promise<void>((resolve) => {
                finishUpdate = resolve;
            });
            jest.spyOn(window.electron, 'updateSettings').mockReturnValueOnce(
                pending
            );
            component.form.selectCoverSize('large');
            component.settingsForm.patchValue({ language: Language.FRENCH });
            const save = jest.spyOn(component.form, 'save');
            component.onSubmit();
            await Promise.resolve();

            component.form.selectCoverSize('small');
            component.settingsForm.patchValue({ language: Language.ENGLISH });
            finishUpdate();
            await save.mock.results[0].value;
            await fixture.whenStable();

            expect(changeLanguage).toHaveBeenLastCalledWith(Language.FRENCH);
            expect(component.settingsForm.value.coverSize).toBe('small');
            expect(component.form.savedLook().coverSize).toBe('large');
            expect(component.settingsForm.dirty).toBe(true);
            expect(component.form.changedPaths()).toEqual([
                'language',
                'coverSize',
            ]);
        });

        // The page owns the bar and is OnPush, and Save marks the form
        // pristine after an async store write, also on a page without a form
        // section. `pristine` and `valid` read the form's state signals, so
        // the page re-renders without a form subscription; no forced render
        // here, so a regression shows.
        it('hides after a save on a page without a form section', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const save = jest.spyOn(component.form, 'save');
            setSettingsSection('backup');
            fixture.autoDetectChanges();
            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            await fixture.whenStable();
            expect(unsavedBar()).not.toBeNull();

            component.onSubmit();
            await save.mock.results[0].value;
            await fixture.whenStable();
            // The render the form event scheduled runs in the next macrotask.
            await new Promise((resolve) => setTimeout(resolve));

            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        it('counts the staged changes and marks their pages in the navigation', () => {
            const settingsCtx = TestBed.inject(SettingsContextService);
            const message = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="settings-unsaved-message"]'
                )?.textContent;

            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            expect(component.changeCount()).toBe(1);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES_ONE'
            );
            expect(settingsCtx.dirtySections()).toEqual(
                new Set(['appearance'])
            );

            component.settingsForm
                .get('dashboardRails.hero')
                ?.setValue(!DEFAULT_DASHBOARD_RAILS.hero);
            component.settingsForm.get('showCaptions')?.setValue(true);
            fixture.detectChanges();

            expect(component.changeCount()).toBe(3);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES_COUNT'
            );
            expect(message()).toContain('SETTINGS.UNSAVED_CHANGES_COUNT');
            expect(settingsCtx.dirtySections()).toEqual(
                new Set(['appearance', 'dashboard', 'playback'])
            );

            // Put back by hand, nothing is left to save: the bar goes.
            component.settingsForm.get('coverSize')?.setValue('medium');
            component.settingsForm
                .get('dashboardRails.hero')
                ?.setValue(DEFAULT_DASHBOARD_RAILS.hero);
            component.settingsForm.get('showCaptions')?.setValue(false);
            fixture.detectChanges();

            expect(component.changeCount()).toBe(0);
            expect(settingsCtx.dirtySections().size).toBe(0);
            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        // 3R-REGLAGES-REMIS-COMME-AVANT-BARRE-RESTE-F4 (20 Dec 2026): a
        // switch turned off then on again left « Tu as des modifications non
        // enregistrées », and the question on leaving.
        it('goes with a source added then removed, not with a removed address', () => {
            component.form.addEpgSource();
            component.form.removeEpgSource(0);
            fixture.detectChanges();
            expect(unsavedBar()).toBeNull();

            // Its guide may be in the library already: the save cleans it.
            component.form.addEpgSource();
            component.form.epgUrl.at(0).setValue('https://epg.test/a.xml');
            component.form.removeEpgSource(0);
            fixture.detectChanges();
            expect(component.changeCount()).toBe(0);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES'
            );
            expect(unsavedBar()).not.toBeNull();
        });

        // The summary's « N changés » (mock-up reglages.html, frame 1): what
        // differs from the app's defaults, saved or not, per leaf.
        it('counts what differs from the defaults for the summary, saved or not', async () => {
            await fixture.whenStable();
            const changed = () =>
                [...component.form.defaultChangedPaths()].sort();
            settingsStore._setSettings(APP_DEFAULT_SETTINGS as never);
            component.form.hydrateFromStore();
            expect(changed()).toEqual([]);

            const hero = component.settingsForm.get('dashboardRails.hero');
            const otherHero = !hero?.value;
            component.settingsForm.get('coverSize')?.setValue('large');
            hero?.setValue(otherHero);
            expect(changed()).toEqual(['coverSize', 'dashboardRails.hero']);

            // Saved, they stay changed: the summary does not compare with
            // the last save like the save bar does.
            settingsStore._setSettings({
                ...APP_DEFAULT_SETTINGS,
                coverSize: 'large',
                dashboardRails: {
                    ...APP_DEFAULT_SETTINGS.dashboardRails,
                    hero: otherHero,
                },
            } as never);
            component.form.hydrateFromStore();
            expect(component.form.changedPaths()).toEqual([]);
            expect(changed()).toEqual(['coverSize', 'dashboardRails.hero']);

            // Put back to its default, a value stops counting at once.
            component.settingsForm
                .get('coverSize')
                ?.setValue(APP_DEFAULT_SETTINGS.coverSize);
            expect(changed()).toEqual(['dashboardRails.hero']);
        });

        it('saves on Ctrl/Cmd+S while valid and dirty, and swallows the browser save otherwise', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const press = (init: KeyboardEventInit) => {
                const event = new KeyboardEvent('keydown', {
                    key: 's',
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                document.dispatchEvent(event);
                return event;
            };

            // Nothing staged: the page still keeps the browser dialog away.
            expect(press({ ctrlKey: true }).defaultPrevented).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();

            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            // A plain "s" or a chord with Shift is not the shortcut.
            expect(press({}).defaultPrevented).toBe(false);
            expect(
                press({ metaKey: true, shiftKey: true }).defaultPrevented
            ).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();

            // The phone drawer makes the page inert: the chord is not ours.
            const host = fixture.nativeElement as HTMLElement;
            host.setAttribute('inert', '');
            expect(press({ metaKey: true }).defaultPrevented).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            host.removeAttribute('inert');

            // Nor while a dialog (the leave dialog) or a select panel is open.
            const backdrop = document.createElement('div');
            backdrop.className = 'cdk-overlay-backdrop';
            document.body.appendChild(backdrop);
            expect(press({ metaKey: true }).defaultPrevented).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            backdrop.remove();

            expect(press({ metaKey: true }).defaultPrevented).toBe(true);
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledTimes(1);
            expect(component.settingsForm.pristine).toBe(true);
        });

        it('notices a saved change that waits for a restart until dismissed', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const notice = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="settings-restart-notice"]'
                );

            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            // A live change says nothing about restarting.
            expect(notice()).toBeNull();

            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(restarts()).toEqual(['startupWindowMode']);
            expect(notice()).not.toBeNull();

            // Saving the launch value back withdraws the notice: nothing
            // waits for a restart any more.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(restarts()).toEqual([]);
            expect(notice()).toBeNull();

            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('fullscreen');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).not.toBeNull();

            (
                notice()?.querySelector(
                    '[data-test-id="settings-restart-later"]'
                ) as HTMLButtonElement
            ).click();
            fixture.detectChanges();

            expect(notice()).toBeNull();

            // Later holds: an unrelated save does not bring the reminder back.
            component.settingsForm.get('coverSize')?.setValue('small');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).toBeNull();

            // A different restart value is news again.
            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).not.toBeNull();
        });

        it('keeps the launch values across settings visits', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            settingsStore.updateSettings.mockImplementation((settings) => {
                settingsStore._setSettings(settings);
                return Promise.resolve(undefined);
            });
            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            expect(restarts()).toEqual(['startupWindowMode']);

            // Leave settings and come back: the page and its form are new,
            // but the app still runs with the launch value.
            await reopen();
            expect(restarts()).toEqual(['startupWindowMode']);

            // Saving the launch value back withdraws the notice here too.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            expect(restarts()).toEqual([]);
        });

        it('discard reverts a staged cover size (regression: eager persist made it stick)', () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const largeCoverButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector(
                '[data-test-id="cover-size-large"]'
            ) as HTMLButtonElement;
            largeCoverButton.click();
            fixture.detectChanges();
            expect(component.settingsForm.value.coverSize).toBe('large');

            component.discardChanges();

            expect(component.settingsForm.value.coverSize).toBe('medium');
            expect(component.settingsForm.pristine).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });

        it('discard reverts to the stored values and hides the bar', () => {
            const storedSize = component.settingsForm.value.coverSize;
            component.settingsForm.get('coverSize')?.setValue('large');
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            component.discardChanges();
            fixture.detectChanges();

            expect(component.settingsForm.value.coverSize).toBe(storedSize);
            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        // Mock-up reglages.html, frame 3 (T20 R3).
        it('on Appearance, a staged look is a trial in place of the bar; anything else keeps the bar', async () => {
            const root = fixture.nativeElement as HTMLElement;
            const trial = () =>
                root.querySelector('[data-test-id="settings-trial"]');
            setSettingsSection('appearance');
            fixture.detectChanges();
            expect(component.form.savedLook().coverSize).toBe('medium');

            (
                root.querySelector(
                    '[data-test-id="cover-size-large"]'
                ) as HTMLButtonElement
            ).click();
            fixture.detectChanges();
            expect(trial()).not.toBeNull();
            expect(unsavedBar()).toBeNull();

            // Another page shows the bar, and so does Appearance once a
            // setting of another page is staged too.
            setSettingsSection('playback');
            fixture.detectChanges();
            expect(trial()).toBeNull();
            expect(unsavedBar()).not.toBeNull();
            component.settingsForm
                .get('showCaptions')
                ?.setValue(!component.settingsForm.value.showCaptions);
            setSettingsSection('appearance');
            fixture.detectChanges();
            expect(trial()).toBeNull();
            expect(unsavedBar()).not.toBeNull();

            // Kept: the saved look follows the save, and the trial goes.
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const save = jest.spyOn(component.form, 'save');
            component.settingsForm
                .get('showCaptions')
                ?.setValue(!component.settingsForm.value.showCaptions);
            fixture.detectChanges();
            expect(trial()).not.toBeNull();
            component.onSubmit();
            await save.mock.results[0].value;
            await fixture.whenStable();
            fixture.detectChanges();
            expect(component.form.savedLook().coverSize).toBe('large');
            expect(trial()).toBeNull();
            expect(unsavedBar()).toBeNull();
        });
    });

    // The mobile app, 4.61: Android closes the app without asking.
    describe('in the phone app, closed by Android', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const DRAFT = 'aurora.settings.draft';

        const stage = (path: string, value: unknown) => {
            component.settingsForm.get(path)?.markAsDirty();
            component.settingsForm.get(path)?.setValue(value);
        };
        const captions = () => component.settingsForm.value.showCaptions;

        beforeEach(async () => {
            page.AuroraPhone = { tell: jest.fn() };
            await reopen();
        });

        afterEach(() => {
            delete page.AuroraPhone;
            localStorage.removeItem(DRAFT);
        });

        it('finds again what was changed and not saved', async () => {
            const changes = {
                showCaptions: !captions(),
                showDashboard: false,
                'dashboardRails.hero': false,
                'tmdb.apiKey': 'a-key',
            };
            for (const [path, value] of Object.entries(changes))
                stage(path, value);
            // A setting another version had.
            const kept = localStorage.getItem(DRAFT);
            localStorage.setItem(DRAFT, `{"gone.away":1,${kept?.slice(1)}`);

            await reopen();

            expect([...component.form.changedPaths()].sort()).toEqual(
                Object.keys(changes).sort()
            );
            for (const [path, value] of Object.entries(changes))
                expect(component.settingsForm.get(path)?.value).toBe(value);
            expect(component.settingsForm.dirty).toBe(true);
            expect(component.settingsForm.get('dashboardRails')?.disabled).toBe(
                true
            );

            // A browser has its own question on closing, and keeps nothing.
            delete page.AuroraPhone;
            await reopen();
            expect(component.settingsForm.pristine).toBe(true);
            localStorage.removeItem(DRAFT);
            stage('showCaptions', !captions());
            expect(localStorage.getItem(DRAFT)).toBeNull();
        });

        it('opens and counts on, whatever its storage does', async () => {
            localStorage.setItem(DRAFT, '{');
            await reopen();
            expect(component.settingsForm.pristine).toBe(true);

            const full = jest.spyOn(Storage.prototype, 'setItem');
            full.mockImplementation(() => {
                throw new Error('QuotaExceededError');
            });
            stage('showCaptions', !captions());
            full.mockRestore();
            expect(component.form.changedPaths()).toEqual(['showCaptions']);
        });

        it.each<[string, () => unknown]>([
            ['saved', () => component.onSubmit()],
            ['discarded', () => component.discardChanges()],
            ['put back by hand', () => stage('showCaptions', !captions())],
            [
                'saved just before the app closed',
                () =>
                    settingsStore._setSettings({ showCaptions: !!captions() }),
            ],
        ])('brings back nothing once %s', async (_, settle) => {
            stage('showCaptions', !captions());
            expect(localStorage.getItem(DRAFT)).not.toBeNull();

            settle();
            await fixture.whenStable();
            await reopen();

            expect(component.form.changedPaths()).toEqual([]);
            expect(component.settingsForm.pristine).toBe(true);
            expect(localStorage.getItem(DRAFT)).toBeNull();
        });
    });

    describe('Saving', () => {
        it('shows the save confirmation snackbar at the bottom center with the settings offset class', async () => {
            jest.spyOn(translate, 'instant').mockReturnValue('Settings saved');

            // The confirmation waits for the saved language (choice C81 A).
            await component.applyChangedSettings();

            expect(snackBar.open).toHaveBeenCalledWith(
                'Settings saved',
                undefined,
                {
                    duration: 2000,
                    horizontalPosition: 'center',
                    panelClass: ['settings-snackbar'],
                    verticalPosition: 'bottom',
                }
            );
        });

        describe('confirmation language', () => {
            const SAVED_IN = {
                en: 'Success! Configuration was saved.',
                fr: 'La configuration a été enregistrée avec succès.',
            };

            async function saveLanguage(language: Language): Promise<void> {
                translate.setTranslation(Language.ENGLISH, {
                    SETTINGS: { SETTINGS_SAVED: SAVED_IN.en },
                });
                translate.setTranslation(Language.FRENCH, {
                    SETTINGS: { SETTINGS_SAVED: SAVED_IN.fr },
                });
                translate.use(Language.ENGLISH);
                settingsStore.updateSettings.mockResolvedValue(undefined);
                component.settingsForm.patchValue({ language });
                component.settingsForm.markAsDirty();
                await component.form.save(() => undefined);
                snackBar.open.mockClear();
            }

            // Choice C81 A (Hugo, 19 Nov 2026): a save that switched the app
            // to French confirmed in English — the message was read before
            // French was active.
            it('confirms a save that switches the language in the language just saved', async () => {
                await saveLanguage(Language.FRENCH);

                await component.applyChangedSettings();

                expect(snackBar.open).toHaveBeenCalledTimes(1);
                expect(snackBar.open).toHaveBeenCalledWith(
                    SAVED_IN.fr,
                    undefined,
                    expect.objectContaining({
                        panelClass: ['settings-snackbar'],
                    })
                );
                expect(translate.currentLang).toBe(Language.FRENCH);
            });

            it('still confirms a save that keeps the language', async () => {
                await saveLanguage(Language.ENGLISH);

                await component.applyChangedSettings();

                expect(snackBar.open).toHaveBeenCalledTimes(1);
                expect(snackBar.open).toHaveBeenCalledWith(
                    SAVED_IN.en,
                    undefined,
                    expect.objectContaining({
                        panelClass: ['settings-snackbar'],
                    })
                );
                expect(translate.currentLang).toBe(Language.ENGLISH);
            });
        });

        it('should save settings on submit', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const updateSettings = jest.spyOn(
                window.electron,
                'updateSettings'
            );

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                {
                    ...component.settingsForm.value,
                    tmdb: { enabled: false },
                    trustedPrivateNetworkEpgUrls: [],
                    trustedInsecureTlsHosts: [],
                },
                { retryEpgCleanup: false }
            );
            expect(updateSettings).toHaveBeenCalledWith({
                ...component.settingsForm.value,
                trustedPrivateNetworkEpgUrls: [],
                trustedInsecureTlsHosts: [],
            });
        });

        it('saves a shared web controls opt-out on submit', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            component.settingsForm
                .get('webPlayerSharedControls')
                ?.setValue(false);

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    webPlayerSharedControls: false,
                }),
                { retryEpgCleanup: false }
            );
        });

        // 3R-LECTEURS-P18F-2-3: the MPV/VLC settings left with those players.
        // P18f E2: the bridge has no player-path setter any more (the preload
        // lock: main.preload.lifecycle.spec.ts), so only the saved settings
        // are left to check here.
        it('saves no MPV/VLC setting', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const updateSettings = jest.spyOn(
                window.electron,
                'updateSettings'
            );
            component.settingsForm.get('showCaptions')?.setValue(true);

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalled();
            expect(updateSettings).toHaveBeenCalled();
            const saved = [
                settingsStore.updateSettings.mock.calls.at(-1)?.[0],
                updateSettings.mock.calls.at(-1)?.[0],
            ];
            expect(saved[0]).toMatchObject({ showCaptions: true });
            for (const settings of saved) {
                for (const key of [
                    'mpvPlayerPath',
                    'mpvPlayerArguments',
                    'mpvReuseInstance',
                    'vlcPlayerPath',
                    'vlcPlayerArguments',
                    'vlcReuseInstance',
                ]) {
                    expect(settings).not.toHaveProperty(key);
                }
            }
        });

        it('preserves saved EPG settings when saving from the web settings form', async () => {
            fixture.destroy();
            (window as { electron?: typeof window.electron }).electron =
                undefined;

            settingsStore._setSettings({
                epgUrl: ['https://example.com/guide.xml'],
                preferUploadedEpgOverXtream: true,
            });
            settingsStore.updateSettings.mockResolvedValue(undefined);

            const webFixture = TestBed.createComponent(SettingsComponent);
            const webComponent = webFixture.componentInstance;
            const loadSettings = jest.spyOn(webComponent.form, 'loadSettings');
            webFixture.detectChanges();
            expect(loadSettings).toHaveBeenCalledTimes(1);
            // Await hydration before editing; Zone cannot track native awaits.
            await loadSettings.mock.results[0].value;
            await webFixture.whenStable();

            webComponent.settingsForm.patchValue({ coverSize: 'large' });
            webComponent.onSubmit();
            await webFixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    epgUrl: ['https://example.com/guide.xml'],
                    preferUploadedEpgOverXtream: true,
                    coverSize: 'large',
                }),
                { retryEpgCleanup: false }
            );

            webFixture.destroy();
        });

        it('saves the EPG display settings from the browser PWA form and keeps the stored XMLTV ones', async () => {
            fixture.destroy();
            (window as { electron?: typeof window.electron }).electron =
                undefined;
            // Without XMLTV import and data management the form has no
            // `epgUrl` array or Xtream preference, only the display controls.
            Object.assign(epgBridge, {
                supportsImport: false,
                supportsDataManagement: false,
            });

            settingsStore._setSettings({
                epgUrl: ['https://example.com/guide.xml'],
                preferUploadedEpgOverXtream: true,
            });
            settingsStore.updateSettings.mockResolvedValue(undefined);

            const pwaFixture = TestBed.createComponent(SettingsComponent);
            const pwaComponent = pwaFixture.componentInstance;
            const loadSettings = jest.spyOn(pwaComponent.form, 'loadSettings');
            pwaFixture.detectChanges();
            expect(loadSettings).toHaveBeenCalledTimes(1);
            await loadSettings.mock.results[0].value;
            await pwaFixture.whenStable();

            expect(pwaComponent.settingsForm.get('epgUrl')).toBeNull();
            pwaComponent.settingsForm.patchValue({ epgOffsetMinutes: 60 });
            pwaComponent.onSubmit();
            await pwaFixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    epgOffsetMinutes: 60,
                    epgUrl: ['https://example.com/guide.xml'],
                    preferUploadedEpgOverXtream: true,
                }),
                { retryEpgCleanup: false }
            );

            pwaFixture.destroy();
        });
    });
});
