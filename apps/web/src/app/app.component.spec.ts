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
import { MockProvider } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import {
    DataService,
    EpgSourceSettingsService,
    SettingsStore,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    Language,
    Settings,
    StartupBehavior,
    STORE_KEY,
    StreamFormat,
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
    syncNativeTitleBar = jest.fn();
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
            onProgress: jest.fn(),
            supportsImport: true,
            supportsProgress: true,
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

    // Hugo, 19 Dec 2026 at 01:13: « la notif EPG import, faut pas la faire
    // montrer ». A guide that fails at the launch must still be known when
    // Réglages ▸ EPG is opened later: the app listens from its start.
    it('draws no import panel, and listens to the guide from the start', () => {
        fixture.detectChanges();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                'app-epg-progress-panel'
            )
        ).toBeNull();
        expect(epgBridge.onProgress).toHaveBeenCalledTimes(1);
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

    // Who gets it, the PC, the phone, a page joined to nothing (C249 b):
    // services/tv-bar-watch.spec.ts.
    it('carries no TV bar at the start: it comes once the TV plays (5-LANCEMENT-COMPTEURS-REMONTES-F2)', async () => {
        const host = window as { electron?: unknown };
        const before = host.electron;
        let tell: (status: { state: string }) => void = () => undefined;
        host.electron = {
            ...(before as object | undefined),
            castState: async () => null,
            onCastStatus: (listener: typeof tell) => {
                tell = listener;
                return () => undefined;
            },
        };
        try {
            const started = TestBed.createComponent(AppComponent);
            const bar = () =>
                (started.nativeElement as HTMLElement).querySelector(
                    'app-tv-cast-bar'
                );
            started.detectChanges();
            await started.whenStable();
            expect(bar()).toBeNull();

            tell({ state: 'playing' });
            started.detectChanges();
            await started.whenStable();
            started.detectChanges();
            expect(bar()).not.toBeNull();
            started.destroy();
        } finally {
            host.electron = before;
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
        // 5-LANCEMENT-ANGLAIS-LU-POUR-RIEN-F8: a second language set here is
        // a second 188 KB file read at each launch, for no text shown.
        expect(translateService.setDefaultLang).not.toHaveBeenCalled();
        expect(component.initSettings).toHaveBeenCalledTimes(1);
    });

    // C50 A: Windows' own title bar is dark, as Aurora, the app's only theme
    // (C99 A); told at once, whatever an older version saved.
    it("tells the title bar Aurora's colour at the start, saved settings or not", () => {
        component.initSettings();

        expect(settingsService.getValueFromLocalStorage).toHaveBeenCalledWith(
            STORE_KEY.Settings
        );
        expect(settingsService.syncNativeTitleBar).toHaveBeenCalledTimes(1);

        settingsService.getValueFromLocalStorage.mockReturnValue(
            of({ ...DEFAULT_SETTINGS, theme: 'LIGHT_THEME' })
        );
        component.initSettings();

        expect(settingsService.syncNativeTitleBar).toHaveBeenCalledTimes(2);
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
            const dateLocales = TestBed.inject(AppDateLocaleService);

            component.initSettings();
            await fixture.whenStable();

            expect(dateLocales.use).toHaveBeenCalledWith(Language.FRENCH);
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

    it('looks at the age of the guide again while the app stays open', async () => {
        const minute = 60_000;
        const urls = [guideUrl, 'https://example.test/playlist.xml'];
        jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue([
            guideUrl,
        ]);
        // The settings' guides and those of the M3U playlists.
        jest.spyOn(
            TestBed.inject(EpgSourceSettingsService),
            'getFetchableSourceUrls'
        ).mockReturnValue(urls);
        const checkFreshness = jest
            .fn()
            .mockResolvedValue({ freshUrls: [], staleUrls: urls });
        epgBridge.checkFreshness = checkFreshness;
        jest.useFakeTimers();
        try {
            const open = TestBed.createComponent(AppComponent);
            await jest.advanceTimersByTimeAsync(59 * minute);
            expect(checkFreshness).not.toHaveBeenCalled();

            await jest.advanceTimersByTimeAsync(5 * minute);
            expect(checkFreshness).toHaveBeenCalledTimes(1);
            expect(checkFreshness).toHaveBeenCalledWith(urls, 12);
            expect(epgService.fetchEpg).toHaveBeenCalledWith(urls);

            // The PC slept all night: seen soon after it wakes.
            jest.setSystemTime(Date.now() + 8 * 60 * minute);
            await jest.advanceTimersByTimeAsync(6 * minute);
            expect(checkFreshness).toHaveBeenCalledTimes(2);

            open.destroy();
            await jest.advanceTimersByTimeAsync(180 * minute);
            expect(checkFreshness).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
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

    // Hugo, 18 Dec 2026 at 23:19: « Moi, c'est les fonctions qui me servent
    // pas.: […] CTRL R. » — the shortcut that opened the history left the app
    // (3R-ENLEVER-CTRL-R-F4). The History tab stays; the app component
    // listens to no key any more, so it takes none from the page.
    describe('Ctrl/Cmd+R, gone with its shortcut', () => {
        it.each([{ ctrlKey: true }, { metaKey: true }])(
            'leaves the key press alone (%o)',
            (modifier) => {
                const event = new KeyboardEvent('keydown', {
                    key: 'r',
                    cancelable: true,
                    ...modifier,
                });

                document.dispatchEvent(event);

                expect(event.defaultPrevented).toBe(false);
            }
        );
    });
});

// The PC app is built for Windows alone (C571 A, Hugo, 18 Dec 2026 at 13:48),
// whose title bar and buttons are the system's (C50 A): the buttons IPTVnator
// drew for Linux's frameless window left the app with their styles.
describe('AppComponent — what the start does not carry', () => {
    const html = readFileSync(
        resolve(process.cwd(), 'apps/web/src/app/app.component.html'),
        'utf8'
    );

    it('draws no window buttons of its own, nor keeps room for them', () => {
        const styles = readFileSync(
            resolve(process.cwd(), 'apps/web/src/styles.scss'),
            'utf8'
        );
        expect(html).not.toContain('app-window-controls');
        expect(styles).not.toContain('frameless-platform');
    });
});
