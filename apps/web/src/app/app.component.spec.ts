import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    Component,
    EventEmitter,
    input,
    NO_ERRORS_SCHEMA,
} from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import { Router } from '@angular/router';
import { Actions } from '@ngrx/effects';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import {
    DefaultLangChangeEvent,
    LangChangeEvent,
    TranslateService,
} from '@ngx-translate/core';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import {
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { MockProvider } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import {
    DataService,
    EpgSourceSettingsService,
    SettingsStore,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    AURORA_THEME_ADOPTED_KEY,
    Language,
    Settings,
    StartupBehavior,
    STORE_KEY,
    StreamFormat,
    Theme,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { AppComponent } from './app.component';
import { AppDateLocaleService } from './app-date-locales';
import { PREFERRED_LANGUAGE_STORAGE_KEY } from './app-language-preference';
import { ElectronServiceStub } from './services/electron.service.stub';
import { SettingsService } from './services/settings.service';

/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

jest.spyOn(global.console, 'error').mockImplementation(() => {
    // suppress console.error output during tests
});

class MockSettingsService {
    getValueFromLocalStorage = jest.fn().mockReturnValue(of(undefined));
    changeTheme = jest.fn();
}

@Component({ selector: 'app-startup-status', template: '' })
class StartupStatusStub {
    readonly routeReady = input(false);
    readonly complete = () => true;
}

const DEFAULT_SETTINGS: Settings = {
    player: VideoPlayer.Html5Player,
    epgUrl: [],
    streamFormat: StreamFormat.AutoStreamFormat,
    language: Language.ENGLISH,
    showCaptions: false,
    showDashboard: true,
    startupBehavior: StartupBehavior.FirstView,
    theme: Theme.SystemTheme,
    remoteControl: false,
    remoteControlPort: 8765,
    downloadFolder: '',
};

describe('AppComponent', () => {
    let component: AppComponent;
    let fixture: ComponentFixture<AppComponent>;
    let epgService: EpgService;
    let router: Router;
    let settingsService: MockSettingsService;
    let snackBar: LazySnackBar;
    let store: MockStore;
    let translateService: TranslateService;
    let runtimeCapabilities: Partial<RuntimeCapabilitiesService>;
    let epgBridge: EpgBridgeStub;

    beforeEach(waitForAsync(() => {
        runtimeCapabilities = {
            isElectron: true,
        };
        epgBridge = {
            checkFreshness: jest.fn().mockResolvedValue({
                freshUrls: [],
                staleUrls: [],
            }),
            supportsImport: true,
            supportsSourceFreshness: true,
        };

        TestBed.configureTestingModule({
            imports: [AppComponent],
            providers: [
                provideMockStore(),
                {
                    provide: Actions,
                    useValue: new Actions(EMPTY),
                },
                {
                    provide: DataService,
                    useClass: ElectronServiceStub,
                },
                {
                    provide: SettingsService,
                    useClass: MockSettingsService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities as RuntimeCapabilitiesService,
                },
                MockProvider(EpgService, {
                    fetchEpg: jest.fn(),
                }),
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
                MockProvider(Router, {
                    navigateByUrl: jest.fn(),
                }),
                {
                    // Root-provided in production; stubbed because the spec's
                    // Router mock has no `events` stream for the real service.
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { isOpen: () => false },
                },
                MockProvider(LazySnackBar, {
                    open: jest.fn().mockResolvedValue(null),
                }),
                MockProvider(TranslateService, {
                    instant: jest.fn((key: string) => key),
                    setDefaultLang: jest.fn(),
                    getDefaultLang: jest.fn(() => 'en'),
                    use: jest.fn(),
                    onLangChange: new EventEmitter<LangChangeEvent>(),
                    onDefaultLangChange:
                        new EventEmitter<DefaultLangChangeEvent>(),
                }),
                // The real service imports locale chunks; the language switch
                // is gated on it, so it must resolve deterministically here.
                MockProvider(AppDateLocaleService, {
                    use: jest.fn().mockResolvedValue(undefined),
                }),
                {
                    provide: WORKSPACE_SHELL_ACTIONS,
                    useValue: {
                        openAddPlaylistDialog: jest.fn(),
                        openGlobalRecent: jest.fn(),
                        openAccountInfo: jest.fn(),
                        openStalkerAccountInfo: jest.fn(),
                    },
                },
            ],
        })
            .overrideComponent(AppComponent, {
                set: {
                    imports: [StartupStatusStub],
                    schemas: [NO_ERRORS_SCHEMA],
                },
            })
            .compileComponents();
    }));

    beforeEach(() => {
        // A start after the Aurora preset shipped; its first start is tested
        // on its own below.
        localStorage.setItem(AURORA_THEME_ADOPTED_KEY, '1');
        fixture = TestBed.createComponent(AppComponent);
        epgService = TestBed.inject(EpgService);
        router = TestBed.inject(Router);
        settingsService = TestBed.inject(
            SettingsService
        ) as unknown as MockSettingsService;
        snackBar = TestBed.inject(LazySnackBar);
        store = TestBed.inject(MockStore);
        translateService = TestBed.inject(TranslateService);
        component = fixture.componentInstance;
    });

    it('should create the component', () => {
        expect(component).toBeTruthy();
    });

    it.each([
        { isElectron: true, sibling: 'nextElementSibling' as const },
        { isElectron: false, sibling: 'previousElementSibling' as const },
    ])(
        'keeps the server status outside the app viewport ($isElectron)',
        ({ isElectron, sibling }) => {
            Object.assign(runtimeCapabilities, { isElectron });
            fixture.detectChanges();

            const root = fixture.nativeElement as HTMLElement;
            const viewport = root.querySelector('.app-viewport');
            const statuses = root.querySelectorAll('app-source-sync-status');
            expect(statuses).toHaveLength(1);
            expect(viewport?.[sibling]).toBe(statuses[0]);
        }
    );

    it("shows the TV's bar in the desktop app and on the phone joined to the PC, never on a page joined to nothing (C249 b)", async () => {
        try {
            Object.assign(runtimeCapabilities, { isElectron: true });
            expect(component.showsTvBar).toBe(true);

            Object.assign(runtimeCapabilities, { isElectron: false });
            localStorage.removeItem('iptvnator:source-server');
            await prepareSourceConnection();
            expect(component.showsTvBar).toBe(false);

            localStorage.setItem(
                'iptvnator:source-server',
                JSON.stringify({
                    apiUrl: 'http://192.168.1.28:3000/api',
                    instanceId: 'pc-1',
                })
            );
            await prepareSourceConnection();
            expect(component.showsTvBar).toBe(true);
        } finally {
            localStorage.removeItem('iptvnator:source-server');
            await prepareSourceConnection();
        }
    });

    it('should init component', () => {
        const storeDispatchSpy = jest.spyOn(store, 'dispatch');
        jest.spyOn(translateService, 'setDefaultLang');
        jest.spyOn(component, 'initSettings');

        component.ngOnInit();
        expect(storeDispatchSpy).toHaveBeenCalledWith(
            PlaylistActions.loadPlaylists()
        );
        expect(translateService.setDefaultLang).toHaveBeenCalledWith(
            Language.ENGLISH
        );
        expect(component.initSettings).toHaveBeenCalledTimes(1);
    });

    it('should navigate to the provided route', () => {
        const route = '/add-playlists';
        jest.spyOn(router, 'navigateByUrl');

        component.navigateToRoute(route);

        expect(router.navigateByUrl).toHaveBeenCalledWith(route);
    });

    it('should apply the Aurora theme when no settings are stored', () => {
        jest.spyOn(settingsService, 'changeTheme');

        component.initSettings();

        expect(settingsService.getValueFromLocalStorage).toHaveBeenCalledWith(
            STORE_KEY.Settings
        );
        expect(settingsService.changeTheme).toHaveBeenCalledWith(
            Theme.AuroraTheme
        );
    });

    // Hugo's go of 17 Nov 2026: settings saved before the Aurora preset hold
    // IPTVnator's former default, System, which nobody picked.
    describe('the Aurora preset on the first start', () => {
        let settingsStore: InstanceType<typeof SettingsStore>;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

        beforeEach(() => {
            localStorage.removeItem(AURORA_THEME_ADOPTED_KEY);
            settingsStore = TestBed.inject(SettingsStore);
            jest.spyOn(settingsStore, 'loadSettings').mockResolvedValue(
                undefined
            );
            jest.spyOn(settingsStore, 'updateSettings').mockResolvedValue(
                undefined
            );
        });

        afterEach(() => localStorage.removeItem(AURORA_THEME_ADOPTED_KEY));

        it('switches a saved System to Aurora once and saves it', async () => {
            settingsService.getValueFromLocalStorage.mockReturnValue(
                of({ ...DEFAULT_SETTINGS, theme: Theme.SystemTheme })
            );

            component.initSettings();
            await settle();

            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.AuroraTheme
            );
            expect(settingsStore.updateSettings).toHaveBeenCalledWith({
                theme: Theme.AuroraTheme,
            });
            expect(localStorage.getItem(AURORA_THEME_ADOPTED_KEY)).toBe('1');
        });

        it('keeps a System chosen after that first start', async () => {
            localStorage.setItem(AURORA_THEME_ADOPTED_KEY, '1');
            settingsService.getValueFromLocalStorage.mockReturnValue(
                of({ ...DEFAULT_SETTINGS, theme: Theme.SystemTheme })
            );

            component.initSettings();
            await settle();

            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.SystemTheme
            );
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });

        it('never replaces a theme picked by hand', async () => {
            settingsService.getValueFromLocalStorage.mockReturnValue(
                of({ ...DEFAULT_SETTINGS, theme: Theme.DarkTheme })
            );

            component.initSettings();
            await settle();

            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.DarkTheme
            );
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            expect(localStorage.getItem(AURORA_THEME_ADOPTED_KEY)).toBe('1');
        });

        it('records a first start without settings, so a later System stays', () => {
            component.initSettings();

            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.AuroraTheme
            );
            expect(localStorage.getItem(AURORA_THEME_ADOPTED_KEY)).toBe('1');
        });
    });

    const guideUrl = 'https://example.test/epg.xml';

    it.each([
        { saved: [guideUrl], format: 'an array' },
        { saved: [null, guideUrl], format: 'an array with a null entry' },
        { saved: guideUrl, format: 'a legacy string' },
    ])(
        'applies saved settings and refreshes EPG stored as $format',
        async ({ saved }) => {
            const urls = [guideUrl];
            const settings = {
                ...DEFAULT_SETTINGS,
                epgUrl: saved,
                language: Language.FRENCH,
                theme: Theme.DarkTheme,
            };
            jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue(
                urls
            );
            epgBridge.checkFreshness = jest.fn().mockResolvedValue({
                freshUrls: [],
                staleUrls: urls,
            });
            settingsService.getValueFromLocalStorage.mockReturnValue(
                of(settings)
            );
            jest.spyOn(settingsService, 'changeTheme');
            const dateLocales = TestBed.inject(AppDateLocaleService);

            component.initSettings();
            await fixture.whenStable();

            expect(dateLocales.use).toHaveBeenCalledWith(Language.FRENCH);
            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.DarkTheme
            );
            expect(epgBridge.checkFreshness).toHaveBeenCalledWith(urls, 12);
            expect(epgService.fetchEpg).toHaveBeenCalledWith(urls);
            expect(snackBar.open).not.toHaveBeenCalled();
        }
    );

    it('says nothing at launch when every guide is already fresh (C387 A)', async () => {
        // Hugo, 7 Dec 2026 at 16:17: « quand je relance l'app quand j'ai mis
        // une source epg j'ai toujours la notif au lancemeent :epg a jour
        // aucune syncho necessaire » ; 16:32: « je veux pas la notif ».
        const urls = [guideUrl];
        jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue(
            urls
        );
        epgBridge.checkFreshness = jest.fn().mockResolvedValue({
            freshUrls: urls,
            staleUrls: [],
        });
        settingsService.getValueFromLocalStorage.mockReturnValue(
            of({ ...DEFAULT_SETTINGS, epgUrl: urls })
        );

        component.initSettings();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith(urls, 12);
        expect(epgService.fetchEpg).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('opens in French when the saved language is no longer shipped', () => {
        const settings: Settings = {
            ...DEFAULT_SETTINGS,
            language: 'pt' as Language,
        };
        settingsService.getValueFromLocalStorage.mockReturnValue(of(settings));

        component.initSettings();

        expect(TestBed.inject(AppDateLocaleService).use).toHaveBeenCalledWith(
            Language.FRENCH
        );
    });

    // Choice C33 A (Hugo, 16 Nov 2026): a first start shows French at once,
    // not the English key fallback, while the saved settings load.
    it('shows French on a first start before any settings exist', () => {
        localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
        const dateLocales = TestBed.inject(AppDateLocaleService);

        component.ngOnInit();

        expect(translateService.setDefaultLang).toHaveBeenCalledWith(
            Language.ENGLISH
        );
        expect(dateLocales.use).toHaveBeenCalledWith(Language.FRENCH);
    });

    it('shows the remembered language first on a later start', () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, Language.ENGLISH);
        const dateLocales = TestBed.inject(AppDateLocaleService);

        component.ngOnInit();

        expect(dateLocales.use).toHaveBeenNthCalledWith(1, Language.ENGLISH);
        localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    });

    it('does not reimport a deleted source from a late startup freshness response', async () => {
        const settingsStore = TestBed.inject(SettingsStore);
        await settingsStore.loadSettings();
        const urls = [guideUrl];
        jest.spyOn(settingsStore, 'epgUrl').mockReturnValue(urls);
        settingsService.getValueFromLocalStorage.mockReturnValue(
            of({ ...DEFAULT_SETTINGS, epgUrl: urls })
        );
        let finishFreshness!: (value: {
            freshUrls: string[];
            staleUrls: string[];
        }) => void;
        epgBridge.checkFreshness = jest.fn(
            () =>
                new Promise((resolve) => {
                    finishFreshness = resolve;
                })
        );
        component.initSettings();
        await Promise.resolve();
        expect(epgBridge.checkFreshness).toHaveBeenCalledWith(urls, 12);
        const sources = TestBed.inject(EpgSourceSettingsService);
        sources.revision.update((value) => value + 1);
        sources.changed$.next();
        finishFreshness({
            freshUrls: [],
            staleUrls: urls,
        });
        await fixture.whenStable();
        expect(epgService.fetchEpg).not.toHaveBeenCalledWith(urls);
    });

    it('does not fetch EPG settings when the EPG bridge cannot import EPG', async () => {
        const settings: Settings = {
            ...DEFAULT_SETTINGS,
            epgUrl: ['https://example.com/epg.xml'],
        };
        epgBridge.supportsImport = false;
        jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue(
            settings.epgUrl
        );
        settingsService.getValueFromLocalStorage.mockReturnValue(of(settings));

        component.initSettings();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).not.toHaveBeenCalled();
        expect(epgService.fetchEpg).not.toHaveBeenCalled();
    });

    describe('Ctrl/Cmd+R, the history', () => {
        function pressCtrlR(): void {
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'r',
                    ctrlKey: true,
                    cancelable: true,
                })
            );
        }

        function openGlobalRecent(): jest.Mock {
            return (
                TestBed.inject(WORKSPACE_SHELL_ACTIONS) as unknown as {
                    openGlobalRecent: jest.Mock;
                }
            ).openGlobalRecent;
        }

        it('opens the history', () => {
            pressCtrlR();

            expect(openGlobalRecent()).toHaveBeenCalledTimes(1);
        });

        // Under the loading screen it opened the history, and the loading
        // paused (29 Nov 2026, seen in the app). The listeners of the earlier
        // tests' components stay on the document, so only this one's action
        // is checked, not the event.
        it('does nothing while the loading screen holds the page', () => {
            const release = TestBed.inject(WorkspaceModalCoverService).hold();

            pressCtrlR();
            expect(openGlobalRecent()).not.toHaveBeenCalled();

            release();
            pressCtrlR();
            expect(openGlobalRecent()).toHaveBeenCalledTimes(1);
        });
    });
});

// 3R-TEL-VERTICAL-F5 (the start's bytes, app.md: « rouge : charger plus
// tard »): the window's drawn buttons only serve Linux's frameless window
// (Windows keeps its own title bar, C50 A; the web and the phone never draw
// them), so they leave the start, fetched right after it where they serve.
describe('AppComponent — what the start does not carry', () => {
    const html = readFileSync(
        resolve(process.cwd(), 'apps/web/src/app/app.component.html'),
        'utf8'
    );

    it('fetches the window controls right after the start, only where they are drawn', () => {
        expect(html).toMatch(
            /@if \(usesCustomWindowControls\) \{[\s\S]*?@defer \(on immediate\) \{\s*<app-window-controls \/>\s*\}\s*\}/
        );
        expect(html.match(/<app-window-controls/g)).toHaveLength(1);
    });
});
