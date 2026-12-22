import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { DEFAULT_SETTINGS as APP_DEFAULT_SETTINGS } from '@iptvnator/services';
import { SettingsStore } from '../services/settings-store.service';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    EmbeddedMpvSupport,
    PlaylistMeta,
    Theme,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { MockStore } from '@ngrx/store/testing';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsComponent } from './settings.component';
import { createSettingsFromFormValue } from './settings-form.utils';
import {
    configureSettingsComponentTestBed,
    createElectronStub,
    createEpgBridgeStub,
    createPlaylistMeta,
    DEFAULT_SETTINGS,
    MockRouter,
    MockSettingsStore,
    setSettingsSearchQuery,
    setSettingsSection,
    stubSettingsSideEffects,
} from './test-stubs/settings-test-harness.stub';

/**
 * Page-shell behaviour: chrome, the `:section` page routing, the facade
 * lifecycle and the runtime capabilities that decide which sections and
 * players are offered. Form editing and saving live in
 * `settings.component.form.spec.ts`, and the per-section behaviour in the
 * matching `*.facade.spec.ts` files.
 */
/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

describe('SettingsComponent', () => {
    let component: SettingsComponent;
    let fixture: ComponentFixture<SettingsComponent>;
    let router: Router;
    let mockStore: MockStore;
    let epgBridge: EpgBridgeStub;
    const originalElectron = window.electron;

    beforeEach(waitForAsync(() => {
        epgBridge = createEpgBridgeStub();
        configureSettingsComponentTestBed(epgBridge);
    }));

    beforeEach(() => {
        window.electron = createElectronStub();

        fixture = TestBed.createComponent(SettingsComponent);
        router = TestBed.inject(Router);
        mockStore = TestBed.inject(MockStore);

        component = fixture.componentInstance;
        stubSettingsSideEffects(component);
        fixture.detectChanges();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    function setPlaylists(playlists: PlaylistMeta[]): void {
        mockStore.overrideSelector(selectAllPlaylistsMeta, playlists);
        mockStore.refreshState();
        fixture.detectChanges();
    }

    it('keeps settings visible but disables backup actions without sources', async () => {
        mockStore.overrideSelector(selectPlaylistsLoadingFlag, false);
        mockStore.refreshState();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="settings-library-unavailable"]'
            )
        ).not.toBeNull();
        setSettingsSection('backup');
        fixture.detectChanges();
        await fixture.whenStable();
        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll('#backup button')
        ) as HTMLButtonElement[];
        expect(buttons.length).toBeGreaterThan(1);
        expect(buttons.every((button) => button.disabled)).toBe(true);
    });

    it('should create and init component', () => {
        expect(component).toBeTruthy();
    });

    /**
     * The facades own the behaviour, but only the component knows when to
     * start and stop them — so the seam itself needs coverage here.
     */
    it('drives the page lifecycle without update or version calls', async () => {
        fixture.destroy();

        const lifecycleFixture = TestBed.createComponent(SettingsComponent);
        const lifecycleComponent = lifecycleFixture.componentInstance;
        stubSettingsSideEffects(lifecycleComponent);
        const loadSettings = jest.spyOn(
            lifecycleComponent.form,
            'loadSettings'
        );
        const embeddedMpvLoad = jest.spyOn(
            lifecycleComponent.embeddedMpv,
            'load'
        );
        const contextReset = jest.spyOn(
            TestBed.inject(SettingsContextService),
            'reset'
        );
        // The root install service subscribed once, with the first page of
        // this spec; only what this page's own lifecycle asks counts here.
        const bridgeCalls = () =>
            [
                window.electron.getAppUpdateStatus,
                window.electron.onAppUpdateStatusChange,
                window.electron.getAppVersion,
            ].map((fn) => (fn as jest.Mock).mock.calls.length);
        const callsBefore = bridgeCalls();

        lifecycleFixture.detectChanges();
        expect(loadSettings).toHaveBeenCalledTimes(1);
        // Let ngOnInit resume after its native promise, which Zone cannot track.
        await loadSettings.mock.results[0].value;
        await lifecycleFixture.whenStable();

        expect(embeddedMpvLoad).toHaveBeenCalled();
        expect(
            lifecycleComponent.remoteControl.fetchLocalIpAddresses
        ).toHaveBeenCalled();
        // Aurora has no automatic updates (Hugo #434) and shows no app
        // version (17 Nov 2026 at 03:51): the page never asks the desktop
        // bridge for either, even when one offers them.
        expect(
            (lifecycleComponent as unknown as Record<string, unknown>)[
                'appUpdate'
            ]
        ).toBeUndefined();
        expect(window.electron.getAppUpdateStatus).not.toHaveBeenCalled();
        expect(bridgeCalls()).toEqual(callsBefore);

        lifecycleFixture.destroy();

        expect(contextReset).toHaveBeenCalledTimes(1);
    });

    it('should render the hidden page header hook', () => {
        const nativeElement = fixture.nativeElement as HTMLElement;

        expect(
            nativeElement.querySelector('[data-test-id="settings-page-header"]')
        ).not.toBeNull();
        expect(nativeElement.querySelector('.settings-intro')).toBeNull();
    });

    describe('Section pages', () => {
        it('renders only the section named by the route param', () => {
            const nativeElement = fixture.nativeElement as HTMLElement;

            expect(
                nativeElement.querySelector('app-settings-general-section')
            ).not.toBeNull();
            expect(
                nativeElement.querySelector('app-settings-playback-section')
            ).toBeNull();

            setSettingsSection('playback');
            fixture.detectChanges();

            expect(
                nativeElement.querySelector('app-settings-general-section')
            ).toBeNull();
            expect(
                nativeElement.querySelector('app-settings-playback-section')
            ).not.toBeNull();
        });

        it('falls back to the general page and rewrites unknown section URLs', () => {
            const navigate = (router as unknown as MockRouter).navigate;

            setSettingsSection('nonsense');
            fixture.detectChanges();

            expect(component.activeSection()).toBe('general');
            expect(navigate).toHaveBeenCalledWith(
                ['/workspace/settings', 'general'],
                { replaceUrl: true }
            );
            expect(
                (fixture.nativeElement as HTMLElement).querySelector(
                    'app-settings-general-section'
                )
            ).not.toBeNull();
        });

        it('hides the About page: no link to it, and its old URL opens General (Hugo, 17 Nov 2026 at 02:42)', () => {
            const navigate = (router as unknown as MockRouter).navigate;

            expect(component.sectionNav.map((s) => s.id)).not.toContain(
                'about'
            );

            setSettingsSection('about');
            fixture.detectChanges();

            const page = fixture.nativeElement as HTMLElement;
            expect(component.activeSection()).toBe('general');
            expect(navigate).toHaveBeenCalledWith(
                ['/workspace/settings', 'general'],
                { replaceUrl: true }
            );
            expect(page.querySelector('app-settings-about-section')).toBeNull();
            expect(
                page.querySelector('app-settings-general-section')
            ).not.toBeNull();
        });
    });

    // The settings open on a summary, and each page shows the pills of every
    // section (mock-up reglages.html, ideas 2 and 3, validated by Hugo on
    // 17 Nov 2026 at 13:22). They replace the side panel.
    describe('Summary and section pills (reglages.html)', () => {
        const page = () => fixture.nativeElement as HTMLElement;
        const byTestId = (id: string) =>
            page().querySelector(
                `[data-test-id="${id}"]`
            ) as HTMLElement | null;
        const navigate = () => (router as unknown as MockRouter).navigate;

        it('opens on a summary: its count, then a card per offered section', () => {
            setSettingsSection('overview');
            fixture.detectChanges();

            expect(component.isOverview()).toBe(true);
            expect(
                page().querySelector('app-settings-general-section')
            ).toBeNull();
            expect(byTestId('settings-page-header')?.tagName).toBe('H1');
            expect(
                byTestId('settings-overview-summary')?.textContent
            ).toContain('SETTINGS.OVERVIEW_COUNT');
            const cards = Array.from(
                page().querySelectorAll('.settings-overview__card')
            );
            expect(
                cards.map((card) => card.getAttribute('data-test-id'))
            ).toEqual(
                component.sectionNav.map((s) => `settings-section-${s.id}`)
            );
            // No pills on the summary: its cards lead to the pages.
            expect(page().querySelector('.settings-pills')).toBeNull();

            (
                byTestId('settings-section-playback') as HTMLButtonElement
            ).click();
            expect(navigate()).toHaveBeenLastCalledWith(
                ['/workspace/settings', 'playback'],
                { replaceUrl: true }
            );
        });

        it('marks what differs from the defaults on the summary', async () => {
            await fixture.whenStable();
            (
                TestBed.inject(SettingsStore) as unknown as MockSettingsStore
            )._setSettings(APP_DEFAULT_SETTINGS as never);
            component.form.hydrateFromStore();
            setSettingsSection('overview');
            fixture.detectChanges();
            expect(byTestId('settings-section-changed-appearance')).toBeNull();
            expect(
                byTestId('settings-overview-summary')?.textContent
            ).not.toContain('SETTINGS.OVERVIEW_CHANGED');

            component.settingsForm.get('coverSize')?.setValue('large');
            fixture.detectChanges();

            expect(
                byTestId('settings-section-changed-appearance')?.textContent
            ).toContain('SETTINGS.OVERVIEW_CHANGED_ONE');
            expect(
                byTestId('settings-overview-summary')?.textContent
            ).toContain('SETTINGS.OVERVIEW_CHANGED_ONE');
        });

        it('shows the pills of every section on a page, the shown one chosen', () => {
            setSettingsSection('appearance');
            fixture.detectChanges();

            const pills = Array.from(
                page().querySelectorAll(
                    '.settings-pills .settings-section-item'
                )
            );
            expect(pills).toHaveLength(component.sectionNav.length);
            const chosen = page().querySelector(
                '.settings-pills .settings-section-item.active'
            );
            expect(chosen?.getAttribute('data-test-id')).toBe(
                'settings-section-appearance'
            );
            expect(chosen?.getAttribute('aria-current')).toBe('page');
            expect(chosen?.querySelector('.nav-item-label')).not.toBeNull();

            // A staged edit marks its page, as the side panel did.
            component.settingsForm.get('showCaptions')?.setValue(true);
            fixture.detectChanges();
            expect(byTestId('settings-section-dirty-playback')).not.toBeNull();

            (
                byTestId('settings-section-playback') as HTMLButtonElement
            ).click();
            expect(navigate()).toHaveBeenLastCalledWith(
                ['/workspace/settings', 'playback'],
                { replaceUrl: true }
            );
        });

        it('counts the matches per pill while searching', () => {
            setSettingsSection('general');
            setSettingsSearchQuery('subtitles');
            fixture.detectChanges();

            expect(
                page().querySelector('app-settings-search-results')
            ).not.toBeNull();
            expect(
                byTestId('settings-section-matches-playback')
            ).not.toBeNull();
            expect(
                byTestId('settings-section-matches-general')?.textContent
            ).toBe('0');
        });

        it('writes what its search fields type to the q of the URL', () => {
            for (const section of ['overview', 'appearance']) {
                setSettingsSection(section);
                fixture.detectChanges();
                const field = page().querySelector(
                    'input[data-test-id="settings-page-search"]'
                ) as HTMLInputElement;
                field.value = 'theme ';
                field.dispatchEvent(new Event('input'));

                expect(navigate()).toHaveBeenLastCalledWith([], {
                    relativeTo: TestBed.inject(ActivatedRoute),
                    queryParams: { q: 'theme' },
                    queryParamsHandling: 'merge',
                    replaceUrl: true,
                });
            }
        });

        it('goes back to the summary from a page, and leaves from the summary', () => {
            const back = TestBed.inject(WorkspaceBackNavigationService);
            const register = back.register as jest.Mock;
            expect(register).toHaveBeenCalledWith(
                expect.objectContaining({ phoneDrawerToggle: undefined })
            );
            const target = register.mock.calls[0][0];
            expect(target.escapeShortcut()).toBe(true);

            setSettingsSection('playback');
            fixture.detectChanges();
            target.run();
            expect(navigate()).toHaveBeenLastCalledWith(
                ['/workspace/settings', 'overview'],
                { replaceUrl: true }
            );
            expect(back.back).not.toHaveBeenCalled();

            setSettingsSection('overview');
            fixture.detectChanges();
            target.run();
            expect(back.back).toHaveBeenCalledTimes(1);
        });

        it('runs Back on Escape, but not while typing or with a modifier', () => {
            const back = TestBed.inject(WorkspaceBackNavigationService);
            setSettingsSection('overview');
            fixture.detectChanges();
            const press = (
                target: EventTarget,
                init: KeyboardEventInit = {}
            ) => {
                const event = new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                target.dispatchEvent(event);
                return event;
            };

            // Any other text field keeps its Escape.
            const field = document.createElement('input');
            page().querySelector('form')?.appendChild(field);
            expect(press(field).defaultPrevented).toBe(false);
            field.remove();
            expect(press(document, { shiftKey: true }).defaultPrevented).toBe(
                false
            );
            expect(back.back).not.toHaveBeenCalled();

            expect(press(document).defaultPrevented).toBe(true);
            expect(back.back).toHaveBeenCalledTimes(1);
        });

        it('puts the cursor in the summary field; Escape there clears it, then goes back', () => {
            const back = TestBed.inject(WorkspaceBackNavigationService);
            setSettingsSection('overview');
            fixture.detectChanges();
            const field = page().querySelector(
                'input[data-test-id="settings-page-search"]'
            ) as HTMLInputElement;
            // « le curseur déjà dedans » (frame 1 of the mock-up).
            expect(document.activeElement).toBe(field);

            const escape = () => {
                const event = new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                });
                field.dispatchEvent(event);
                return event;
            };

            setSettingsSearchQuery('theme');
            fixture.detectChanges();
            expect(field.value).toBe('theme');
            expect(escape().defaultPrevented).toBe(true);
            expect(field.value).toBe('');
            expect(navigate()).toHaveBeenLastCalledWith(
                [],
                expect.objectContaining({ queryParams: { q: null } })
            );
            expect(back.back).not.toHaveBeenCalled();

            expect(escape().defaultPrevented).toBe(true);
            expect(back.back).toHaveBeenCalledTimes(1);
        });
    });

    describe('Leaving with unsaved changes', () => {
        const answerDialogWith = (
            choice: 'save' | 'discard' | undefined
        ): jest.Mock => {
            const open = TestBed.inject(MatDialog).open as jest.Mock;
            open.mockReturnValue({ afterClosed: () => of(choice) });
            return open;
        };

        it('lets a pristine form leave without asking', async () => {
            const open = answerDialogWith(undefined);

            await expect(
                component.confirmLeaveWithUnsavedChanges()
            ).resolves.toBe(true);
            expect(open).not.toHaveBeenCalled();
        });

        it('stays when the dialog is dismissed', async () => {
            component.settingsForm.markAsDirty();
            answerDialogWith(undefined);

            await expect(
                component.confirmLeaveWithUnsavedChanges()
            ).resolves.toBe(false);
            expect(component.settingsForm.dirty).toBe(true);
        });

        it('discard-and-leave reverts the staged edits', async () => {
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            answerDialogWith('discard');

            await expect(
                component.confirmLeaveWithUnsavedChanges()
            ).resolves.toBe(true);
            expect(component.settingsForm.pristine).toBe(true);
        });

        it('save-and-leave persists before allowing the navigation', async () => {
            component.settingsForm.markAsDirty();
            jest.spyOn(
                component.epg,
                'fetchConfiguredEpg'
            ).mockImplementation();
            answerDialogWith('save');

            await expect(
                component.confirmLeaveWithUnsavedChanges()
            ).resolves.toBe(true);
            expect(component.settingsForm.pristine).toBe(true);
        });

        it('offers save-and-leave only while the form is valid', async () => {
            component.settingsForm.markAsDirty();
            component.settingsForm.setErrors({ invalid: true });
            const open = answerDialogWith(undefined);

            await component.confirmLeaveWithUnsavedChanges();

            expect(open).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    data: { canSave: false },
                })
            );
        });
    });

    it('enables the global wipe action only once a playlist exists', () => {
        setSettingsSection('backup');
        fixture.detectChanges();

        const deleteButton = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.danger-zone__button'
            ) as HTMLButtonElement | null;

        setPlaylists([]);

        expect(component.playlistReset.canRemoveAll()).toBe(false);
        expect(deleteButton()?.disabled).toBe(true);

        setPlaylists([createPlaylistMeta({ _id: 'm3u-1' })]);

        expect(component.playlistReset.canRemoveAll()).toBe(true);
        expect(deleteButton()?.disabled).toBe(false);
    });

    describe('Runtime capabilities', () => {
        it('hides the embedded mpv option when the desktop support probe reports unsupported', async () => {
            window.electron = {
                ...window.electron,
                getEmbeddedMpvSupport: jest.fn().mockResolvedValue({
                    supported: false,
                    platform: 'darwin',
                    reason: 'hidden harness',
                }),
            } as unknown as typeof window.electron;

            await component.ngOnInit();
            await fixture.whenStable();

            expect(
                component
                    .players()
                    .some((player) => player.id === VideoPlayer.EmbeddedMpv)
            ).toBe(false);
        });

        it.each(['darwin', 'win32', 'linux'] as const)(
            'shows the embedded mpv option when the %s desktop support probe reports supported',
            async (platform) => {
                window.electron = {
                    ...window.electron,
                    getEmbeddedMpvSupport: jest.fn().mockResolvedValue({
                        supported: true,
                        platform,
                    }),
                } as unknown as typeof window.electron;

                await component.ngOnInit();
                await fixture.whenStable();

                expect(
                    component
                        .players()
                        .some((player) => player.id === VideoPlayer.EmbeddedMpv)
                ).toBe(true);
            }
        );

        it('does not block settings initialization while embedded mpv support is pending', async () => {
            let resolveSupport:
                ((value: EmbeddedMpvSupport) => void) | undefined;
            window.electron = {
                ...window.electron,
                getEmbeddedMpvSupport: jest.fn(
                    () =>
                        new Promise((resolve) => {
                            resolveSupport = resolve;
                        })
                ),
            } as unknown as typeof window.electron;

            await expect(component.ngOnInit()).resolves.toBeUndefined();

            expect(component.settingsForm.value).toEqual(DEFAULT_SETTINGS);
            expect(window.electron.getEmbeddedMpvSupport).toHaveBeenCalled();
            expect(
                component
                    .players()
                    .some((player) => player.id === VideoPlayer.EmbeddedMpv)
            ).toBe(false);

            if (!resolveSupport) {
                throw new Error('Expected embedded MPV support probe to start');
            }

            resolveSupport({
                supported: true,
                platform: 'darwin',
            });
            await fixture.whenStable();

            expect(
                component
                    .players()
                    .some((player) => player.id === VideoPlayer.EmbeddedMpv)
            ).toBe(true);
        });

        it('hides external player path settings when the Electron bridge is incomplete', () => {
            fixture.destroy();
            epgBridge.supportsImport = false;
            window.electron = {
                getAppVersion: jest.fn().mockResolvedValue('1.0.0'),
                platform: 'linux',
                updateSettings: jest.fn().mockResolvedValue(undefined),
            } as unknown as typeof window.electron;

            const partialBridgeFixture =
                TestBed.createComponent(SettingsComponent);
            const partialBridgeComponent =
                partialBridgeFixture.componentInstance;
            stubSettingsSideEffects(partialBridgeComponent);
            partialBridgeFixture.detectChanges();

            expect(partialBridgeComponent.isDesktop).toBe(true);
            expect(partialBridgeComponent.supportsManagedExternalPlayers).toBe(
                false
            );
            expect(
                partialBridgeComponent.supportsExternalPlayerPathSettings
            ).toBe(false);
            expect(partialBridgeComponent.supportsEpg).toBe(false);
            expect(partialBridgeComponent.supportsRemoteControl).toBe(false);
            expect(
                partialBridgeComponent.settingsForm.get('epgUrl')
            ).toBeNull();
            expect(
                partialBridgeComponent.sectionNav.find(
                    (section) => section.id === 'epg'
                )
            ).toBeUndefined();
            expect(
                partialBridgeComponent.sectionNav.find(
                    (section) => section.id === 'remote-control'
                )
            ).toBeUndefined();
            expect(
                partialBridgeComponent
                    .players()
                    .some((player) => player.id === VideoPlayer.MPV)
            ).toBe(false);
            expect(
                partialBridgeComponent
                    .players()
                    .some((player) => player.id === VideoPlayer.VLC)
            ).toBe(false);
        });

        it('shows the EPG page with only its display settings in the browser PWA', () => {
            fixture.destroy();
            epgBridge.supportsImport = false;
            epgBridge.supportsDataManagement = false;
            window.electron = undefined as unknown as typeof window.electron;

            const pwaFixture = TestBed.createComponent(SettingsComponent);
            const pwaComponent = pwaFixture.componentInstance;
            stubSettingsSideEffects(pwaComponent);
            pwaFixture.detectChanges();
            // The page itself must render without an `epgUrl` array.
            setSettingsSection('epg');
            pwaFixture.detectChanges();

            const pwaPage = pwaFixture.nativeElement as HTMLElement;
            for (const id of ['epg-view-mode', 'epg-offset']) {
                expect(
                    pwaPage.querySelector(`[data-setting-id="${id}"]`)
                ).not.toBeNull();
            }
            for (const id of [
                'epg-sources',
                'prefer-uploaded-epg',
                'epg-clear-data',
            ]) {
                expect(
                    pwaPage.querySelector(`[data-setting-id="${id}"]`)
                ).toBeNull();
            }
            expect(pwaComponent.supportsEpg).toBe(false);
            expect(pwaComponent.form.supportsEpgDisplay).toBe(true);
            expect(
                pwaComponent.sectionNav.map((section) => section.id)
            ).toContain('epg');
            expect(
                pwaComponent.settingsForm.get('epgOffsetMinutes')
            ).not.toBeNull();
            expect(pwaComponent.settingsForm.get('epgViewMode')).not.toBeNull();
            expect(pwaComponent.settingsForm.get('epgUrl')).toBeNull();
            expect(
                pwaComponent.settingsForm.get('preferUploadedEpgOverXtream')
            ).toBeNull();
        });

        it('keeps external player choices when launch support exists without path settings', () => {
            fixture.destroy();
            window.electron = {
                getAppVersion: jest.fn().mockResolvedValue('1.0.0'),
                openInMpv: jest.fn(),
                openInVlc: jest.fn(),
                platform: 'linux',
                updateSettings: jest.fn().mockResolvedValue(undefined),
            } as unknown as typeof window.electron;

            const launchOnlyBridgeFixture =
                TestBed.createComponent(SettingsComponent);
            const launchOnlyBridgeComponent =
                launchOnlyBridgeFixture.componentInstance;
            stubSettingsSideEffects(launchOnlyBridgeComponent);
            launchOnlyBridgeFixture.detectChanges();

            expect(
                launchOnlyBridgeComponent.supportsManagedExternalPlayers
            ).toBe(true);
            expect(
                launchOnlyBridgeComponent.supportsExternalPlayerPathSettings
            ).toBe(false);
            expect(
                launchOnlyBridgeComponent
                    .players()
                    .some((player) => player.id === VideoPlayer.MPV)
            ).toBe(true);
            expect(
                launchOnlyBridgeComponent
                    .players()
                    .some((player) => player.id === VideoPlayer.VLC)
            ).toBe(true);
        });

        // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
        // supprimer »): the recordings left Aurora. No control, picker or
        // saved value names a recording folder, even when an old desktop
        // bridge still offers its picker.
        it('offers no recording folder, even with a desktop folder picker', async () => {
            const selectFolder = jest.fn().mockResolvedValue('/tmp/recordings');
            window.electron = {
                ...window.electron,
                selectEmbeddedMpvRecordingFolder: selectFolder,
            } as unknown as typeof window.electron;
            setSettingsSection('playback');
            fixture.detectChanges();
            await fixture.whenStable();

            expect(component.isDesktop).toBe(true);
            expect(
                fixture.nativeElement.querySelector(
                    '[data-setting-id="show-external-playback-bar"]'
                )
            ).not.toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-setting-id="recording-folder"], #recordingFolder'
                )
            ).toBeNull();
            expect(component.settingsForm.contains('recordingFolder')).toBe(
                false
            );
            expect('selectRecordingFolder' in component).toBe(false);
            expect(
                createSettingsFromFormValue(
                    component.settingsForm,
                    APP_DEFAULT_SETTINGS
                )
            ).not.toHaveProperty('recordingFolder');
            expect(selectFolder).not.toHaveBeenCalled();
        });
    });
});
