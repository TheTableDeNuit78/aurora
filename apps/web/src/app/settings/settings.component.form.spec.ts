import { FormArray, FormControl } from '@angular/forms';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    Language,
    StartupBehavior,
    Theme,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { DEFAULT_SETTINGS as APP_DEFAULT_SETTINGS } from '@iptvnator/services';
import { TranslateService } from '@ngx-translate/core';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsStore } from '../services/settings-store.service';
import { SettingsService } from '../services/settings.service';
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
    stubSettingsSideEffects,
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
        stubSettingsSideEffects(component);
        fixture.detectChanges();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    // C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora is the only
    // theme. Appearance keeps the cover size and the titles, and offers no
    // theme to pick — no row, no vignette, no button for any saved value.
    it('offers no theme to pick in Appearance', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        expect(
            [...page.querySelectorAll('[data-setting-id]')].map((row) =>
                row.getAttribute('data-setting-id')
            )
        ).toEqual(['cover-size', 'cover-titles']);
        expect(page.querySelector('[data-test-id="select-theme"]')).toBeNull();
        expect(page.querySelector('[data-theme-preview]')).toBeNull();
        for (const value of Object.values(Theme)) {
            expect(page.querySelector(`[data-test-id="${value}"]`)).toBeNull();
        }
    });

    it('updates the saved key in the open form without saving an unrelated draft', async () => {
        await fixture.whenStable();
        const form = component.settingsForm;
        form.controls.showCaptions.setValue(!form.controls.showCaptions.value);
        form.markAsDirty();
        settingsStore._setSettings({
            ...DEFAULT_SETTINGS,
            tmdb: { enabled: false, apiKey: 'synthetic-received-key' },
        });

        component.form.applyTransferredTmdbKey();

        expect(form.controls.tmdb.controls.apiKey.value).toBe(
            'synthetic-received-key'
        );
        expect(component.form.changedPaths()).toEqual(['showCaptions']);
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.TMDB_TRANSFER.SAVED',
            undefined,
            expect.anything()
        );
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

        await component.form.save(() => undefined);

        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ showCoverTitles: false }),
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

    describe('Get and set settings on component init', () => {
        const settings = {
            language: Language.FRENCH,
            player: VideoPlayer.Html5Player,
            theme: Theme.DarkTheme,
        };

        it('should init default settings if previous config was not saved', async () => {
            await component.ngOnInit();

            expect(component.settingsForm.value).toEqual(DEFAULT_SETTINGS);
        });

        it('should get and apply custom settings', () => {
            settingsStore._setSettings({
                ...DEFAULT_SETTINGS,
                ...settings,
            });

            component.form.hydrateFromStore();

            expect(component.settingsForm.value).toEqual({
                ...DEFAULT_SETTINGS,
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
        it('stages cover size without writing to the store until Save', () => {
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
            expect(component.settingsForm.dirty).toBe(true);
            // An eager write here would make Discard unable to revert it
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });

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

        it('stages the EPG view mode without writing to the store until Save', () => {
            setSettingsSection('epg');
            fixture.detectChanges();

            const listButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector(
                '[data-test-id="epg-view-mode-list"]'
            ) as HTMLButtonElement;

            listButton.click();
            fixture.detectChanges();

            expect(component.settingsForm.value.epgViewMode).toBe('list');
            expect(component.settingsForm.dirty).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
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
    });

    describe('Unsaved-changes bar', () => {
        const unsavedBar = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="settings-unsaved-bar"]'
            );

        it('stays hidden while the form is pristine', () => {
            expect(unsavedBar()).toBeNull();
        });

        it('appears once an edit lands and survives a section switch', () => {
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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

        it('hides again after a successful save', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const save = jest.spyOn(component.form, 'save');
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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
                    playerAmbientMode: true,
                    startupWindowMode: 'maximized',
                });
                component.settingsForm.markAsDirty();
                const save = jest.spyOn(component.form, 'save');
                component.onSubmit();
                await Promise.resolve();

                component.settingsForm.patchValue({
                    playerAmbientMode: false,
                    startupWindowMode: 'normal',
                });
                component.settingsForm.markAsDirty();
                finishSave();
                await save.mock.results[0].value;
                await fixture.whenStable();

                expect(component.settingsForm.dirty).toBe(true);
                expect(component.form.changedPaths()).toEqual([
                    'playerAmbientMode',
                    'startupWindowMode',
                ]);
                expect(component.form.restartPendingControls()).toEqual([
                    'startupWindowMode',
                ]);
                expect(window.electron.updateSettings).toHaveBeenCalledWith(
                    expect.objectContaining({
                        playerAmbientMode: true,
                        startupWindowMode: 'maximized',
                    })
                );
                component.settingsForm.patchValue({
                    playerAmbientMode: true,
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
                expect(component.form.restartPendingControls()).toEqual([]);
                expect(changeLanguage).toHaveBeenLastCalledWith(
                    Language.FRENCH
                );
                expect(window.electron.updateSettings).toHaveBeenLastCalledWith(
                    expect.objectContaining({ language: Language.FRENCH })
                );
            }
        );

        it('preserves a newer theme preview while applying only the submitted language', async () => {
            await fixture.whenStable();
            const changeTheme = jest.spyOn(
                TestBed.inject(SettingsService),
                'changeTheme'
            );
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
            component.form.selectTheme(Theme.DarkTheme);
            component.settingsForm.patchValue({ language: Language.FRENCH });
            const save = jest.spyOn(component.form, 'save');
            component.onSubmit();
            await Promise.resolve();

            component.form.selectTheme(Theme.LightTheme);
            component.settingsForm.patchValue({ language: Language.ENGLISH });
            finishUpdate();
            await save.mock.results[0].value;
            await fixture.whenStable();

            expect(changeTheme).toHaveBeenLastCalledWith(Theme.LightTheme);
            expect(changeLanguage).toHaveBeenLastCalledWith(Language.FRENCH);
            expect(component.settingsForm.value.theme).toBe(Theme.LightTheme);
            expect(component.settingsForm.dirty).toBe(true);
            expect(component.form.changedPaths()).toEqual([
                'language',
                'theme',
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
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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

            // Reverting by hand leaves the form dirty but counts nothing.
            component.settingsForm.get('theme')?.setValue(Theme.SystemTheme);
            component.settingsForm
                .get('dashboardRails.hero')
                ?.setValue(DEFAULT_DASHBOARD_RAILS.hero);
            component.settingsForm.get('showCaptions')?.setValue(false);
            fixture.detectChanges();

            expect(component.changeCount()).toBe(0);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES'
            );
            expect(settingsCtx.dirtySections().size).toBe(0);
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

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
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

            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);
            expect(notice()).not.toBeNull();

            // Saving the launch value back withdraws the notice: nothing
            // waits for a restart any more.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.form.restartPendingControls()).toEqual([]);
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
            component.settingsForm.get('theme')?.setValue(Theme.LightTheme);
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
            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);

            // Leave settings and come back: the page and its form are new,
            // but the app still runs with the launch value.
            fixture.destroy();
            fixture = TestBed.createComponent(SettingsComponent);
            component = fixture.componentInstance;
            stubSettingsSideEffects(component);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);

            // Saving the launch value back withdraws the notice here too.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('compares the frame-copy opt-in against the engine the app runs', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            // Stored true, but the engine could not honour it at launch.
            component.form.setRunningValue('embeddedMpvFrameCopy', false);
            component.settingsForm.get('embeddedMpvFrameCopy')?.setValue(true);
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();

            expect(component.form.restartPendingControls()).toEqual([
                'embeddedMpvFrameCopy',
            ]);

            // A staged, unsaved edit back to the launch value changes nothing:
            // the saved setting still needs the restart.
            component.settingsForm.get('embeddedMpvFrameCopy')?.setValue(false);
            component.form.setRunningValue('embeddedMpvFrameCopy', false);
            expect(component.form.restartPendingControls()).toEqual([
                'embeddedMpvFrameCopy',
            ]);

            // The engine catches up (a later probe reports frame copy): the
            // notice goes without another save.
            component.form.setRunningValue('embeddedMpvFrameCopy', true);
            expect(component.form.restartPendingControls()).toEqual([]);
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
            const storedTheme = component.settingsForm.value.theme;
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            component.discardChanges();
            fixture.detectChanges();

            expect(component.settingsForm.value.theme).toBe(storedTheme);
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

        it('clears external player paths in Electron when saved as empty', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const setMpvPlayerPath = jest.spyOn(
                window.electron,
                'setMpvPlayerPath'
            );
            const setVlcPlayerPath = jest.spyOn(
                window.electron,
                'setVlcPlayerPath'
            );

            component.settingsForm.patchValue({
                mpvPlayerPath: '',
                vlcPlayerPath: '',
            });

            component.onSubmit();
            await fixture.whenStable();

            expect(setMpvPlayerPath).toHaveBeenCalledWith('');
            expect(setVlcPlayerPath).toHaveBeenCalledWith('');
        });

        it('saves external player command-line arguments with the settings payload', async () => {
            settingsStore.updateSettings.mockResolvedValue(undefined);
            const updateSettings = jest.spyOn(
                window.electron,
                'updateSettings'
            );

            component.settingsForm.patchValue({
                mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
            });

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                    vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
                }),
                { retryEpgCleanup: false }
            );
            expect(updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                    vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
                })
            );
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
            stubSettingsSideEffects(webComponent);
            const loadSettings = jest.spyOn(webComponent.form, 'loadSettings');
            webFixture.detectChanges();
            expect(loadSettings).toHaveBeenCalledTimes(1);
            // Await hydration before editing; Zone cannot track native awaits.
            await loadSettings.mock.results[0].value;
            await webFixture.whenStable();

            webComponent.settingsForm.patchValue({ theme: Theme.DarkTheme });
            webComponent.onSubmit();
            await webFixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    epgUrl: ['https://example.com/guide.xml'],
                    preferUploadedEpgOverXtream: true,
                    theme: Theme.DarkTheme,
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
            stubSettingsSideEffects(pwaComponent);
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
