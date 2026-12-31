import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    WorkspaceBackTarget,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    parseWorkspaceShellRoute,
    WorkspacePortalContext,
} from '@iptvnator/workspace/shell/util';
import { TOUCH_PHONE_MEDIA } from './helpers/touch-phone';
import { WorkspaceBarService } from './workspace-bar.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

// T-ENTETE, 2nd step (Hugo, 7 Dec 2026 at 19:53, #2170 ; 21:10, #2184): on a
// phone held upright, the screens off the bottom bar head the bar with Back
// and their name, as the mock-ups (`favoris.html`, `reglages.html`,
// `comptes.html`); the PC keeps its bar.

class FakeMediaQueryList extends EventTarget implements MediaQueryList {
    onchange: MediaQueryList['onchange'] = null;

    constructor(
        readonly media: string,
        readonly matches: boolean
    ) {
        super();
    }

    addListener(): void {
        // Deprecated: touchPhone() listens through addEventListener.
    }

    removeListener(): void {
        // Deprecated: touchPhone() listens through addEventListener.
    }
}

const XTREAM: WorkspacePortalContext = {
    provider: 'xtreams',
    playlistId: 'p1',
};

function backTarget(fromHistory: boolean): WorkspaceBackTarget {
    return {
        label: signal(null),
        escapeShortcut: signal(false),
        fromHistory,
        run: jest.fn(),
    };
}

describe('WorkspaceBarService on a phone held upright', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    const url = signal('/workspace/dashboard');
    const back = signal<WorkspaceBackTarget | null>(null);
    let navigateByUrl: jest.SpyInstance;

    function setUp(phone: boolean): WorkspaceBarService {
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string): MediaQueryList =>
                new FakeMediaQueryList(
                    query,
                    phone && query === TOUCH_PHONE_MEDIA
                ),
        });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                WorkspaceBarService,
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentUrl: url,
                        currentRoute: computed(() =>
                            parseWorkspaceShellRoute(url())
                        ),
                        railContext: signal(XTREAM),
                        noAccount: signal(false),
                        barOrder: signal(undefined),
                        restoresLastView: signal(false),
                        primaryContextLinks: signal([]),
                        secondaryContextLinks: signal([]),
                    },
                },
                {
                    provide: WorkspaceShellHeaderService,
                    useValue: { headerShortcut: signal(null) },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: signal(true) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDownloads: false, isElectron: false },
                },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { target: back },
                },
            ],
        });
        const service = TestBed.inject(WorkspaceBarService);
        navigateByUrl = jest
            .spyOn(TestBed.inject(Router), 'navigateByUrl')
            .mockResolvedValue(true);
        return service;
    }

    function labelOf(service: WorkspaceBarService, key: string): string {
        const tab = service.tabs().find((candidate) => candidate.key === key);
        expect(tab).toBeDefined();
        return (tab as NonNullable<typeof tab>).label;
    }

    beforeEach(() => {
        localStorage.clear();
        url.set('/workspace/dashboard');
        back.set(null);
    });

    afterEach(() => {
        if (original) {
            Object.defineProperty(globalThis, 'matchMedia', original);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
    });

    it('names Favoris, Historique, Comptes and the Settings summary', () => {
        const service = setUp(true);

        url.set('/workspace/global-favorites');
        expect(service.phoneTitle()).toBe(labelOf(service, 'favorites'));
        url.set('/workspace/global-recent');
        expect(service.phoneTitle()).toBe(labelOf(service, 'history'));
        url.set('/workspace/sources');
        expect(service.phoneTitle()).toBe(labelOf(service, 'accounts'));
        url.set('/workspace/settings');
        expect(service.phoneTitle()).toBe('WORKSPACE.SHELL.RAIL_SETTINGS');
        url.set('/workspace/settings?q=langue');
        expect(service.phoneTitle()).toBe('WORKSPACE.SHELL.RAIL_SETTINGS');
        // Where the app's routes land it (`app.routes.ts`, `redirectTo`).
        url.set('/workspace/settings/overview');
        expect(service.phoneTitle()).toBe('WORKSPACE.SHELL.RAIL_SETTINGS');
    });

    it('names nothing on the bottom bar, a Settings section, or under a page Back', () => {
        const service = setUp(true);

        for (const screen of [
            '/workspace/dashboard',
            '/workspace/xtreams/p1/vod',
            '/workspace/xtreams/p1/series',
            '/workspace/xtreams/p1/live',
            '/workspace/settings/general',
        ]) {
            url.set(screen);
            expect(service.phoneTitle()).toBeNull();
        }

        // A page stacked on Favoris has its own head.
        url.set('/workspace/global-favorites');
        back.set(backTarget(false));
        expect(service.phoneTitle()).toBeNull();
        // The history's Back keeps the name.
        back.set(backTarget(true));
        expect(service.phoneTitle()).toBe(labelOf(service, 'favorites'));
    });

    it("keeps « Réglages » with the Settings' own Back, which the bar draws", () => {
        const service = setUp(true);
        // The Settings register their Back (`settings-navigation.facade.ts`):
        // from the summary it leaves them.
        const own = backTarget(false);
        back.set(own);

        url.set('/workspace/settings/overview');
        expect(service.phoneTitle()).toBe('WORKSPACE.SHELL.RAIL_SETTINGS');
        expect(service.pageBack()).toBe(own);
        expect(service.runPhoneParentBack()).toBe(false);

        // A section: no name, its Back leads to the summary.
        url.set('/workspace/settings/appearance');
        expect(service.phoneTitle()).toBeNull();
        expect(service.pageBack()).toBe(own);
    });

    it('always draws Back on a titled screen: the history one, else its parent', () => {
        const service = setUp(true);

        url.set('/workspace/global-favorites');
        const history = backTarget(true);
        back.set(history);
        expect(service.pageBack()).toBe(history);
        expect(service.runPhoneParentBack()).toBe(false);
        expect(navigateByUrl).not.toHaveBeenCalled();

        // Opened first (a reload, a link): Back leads to Accueil.
        back.set(null);
        const parent = service.pageBack();
        expect(parent).not.toBeNull();
        expect(parent?.fromHistory).toBeUndefined();
        // It leaves the drawer button beside it (Comptes, several accounts).
        expect(parent?.phoneDrawerToggle).toBe('yield');
        expect(service.runPhoneParentBack()).toBe(true);
        expect(navigateByUrl).toHaveBeenCalledWith('/workspace/dashboard', {
            replaceUrl: true,
        });

        // From Comptes, Back leads to Réglages (`comptes.html`).
        navigateByUrl.mockClear();
        url.set('/workspace/sources');
        expect(service.runPhoneParentBack()).toBe(true);
        expect(navigateByUrl).toHaveBeenCalledWith('/workspace/settings', {
            replaceUrl: true,
        });

        // Off the titled screens, nothing to run.
        navigateByUrl.mockClear();
        url.set('/workspace/xtreams/p1/vod');
        expect(service.pageBack()).toBeNull();
        expect(service.runPhoneParentBack()).toBe(false);
        expect(navigateByUrl).not.toHaveBeenCalled();
    });

    // T-TEL-HISTORIQUE: « Tout vider » in the bar of « ‹ Historique »
    // (`historique.html:51`), only while the bar names the screen.
    it("hands a page's phone action to the bar only on a titled screen", () => {
        const service = setUp(true);
        const header = TestBed.inject(WorkspaceHeaderContextService);
        const action = {
            id: 'history-clear-all',
            icon: 'delete',
            labelKey: 'WORKSPACE.HISTORY.CLEAR_ALL',
            danger: true,
            run: jest.fn(),
        };
        header.setPhoneAction(action);

        url.set('/workspace/global-recent');
        expect(service.phoneAction()).toBe(action);
        url.set('/workspace/xtreams/p1/vod');
        expect(service.phoneAction()).toBeNull();

        // Another page's id leaves it; its own id clears it.
        url.set('/workspace/global-recent');
        header.clearPhoneAction('other');
        expect(service.phoneAction()).toBe(action);
        header.clearPhoneAction('history-clear-all');
        expect(service.phoneAction()).toBeNull();
    });

    it('leaves the PC as it was: no name, the history Back hidden on Favoris', () => {
        const service = setUp(false);

        url.set('/workspace/global-favorites');
        back.set(backTarget(true));
        expect(service.phoneTitle()).toBeNull();
        expect(service.pageBack()).toBeNull();
        // Nor any page action in its bar.
        TestBed.inject(WorkspaceHeaderContextService).setPhoneAction({
            id: 'history-clear-all',
            icon: 'delete',
            labelKey: 'WORKSPACE.HISTORY.CLEAR_ALL',
            run: jest.fn(),
        });
        url.set('/workspace/global-recent');
        expect(service.phoneAction()).toBeNull();
        url.set('/workspace/global-favorites');

        url.set('/workspace/settings');
        expect(service.phoneTitle()).toBeNull();
        expect(service.pageBack()).toBe(back());

        back.set(null);
        expect(service.pageBack()).toBeNull();
        expect(service.runPhoneParentBack()).toBe(false);
    });

    // 3R-TEL-LOUPE-DROITE: the phone's magnifier opens an account's search
    // page, whose bar holds Back and the field alone. The page takes its
    // query from that field, so the bar names nothing (the page names
    // itself under it), and its own Back stays the bar's.
    it("knows an account's search page on the phone, and keeps its Back", () => {
        const service = setUp(true);
        const pageOwn = backTarget(false);

        url.set('/workspace/xtreams/p1/search');
        back.set(pageOwn);
        expect(service.phoneSearchScreen()).toBe(true);
        expect(service.phoneTitle()).toBeNull();
        expect(service.pageBack()).toBe(pageOwn);
        expect(service.runPhoneParentBack()).toBe(false);

        url.set('/workspace/stalker/p2/search');
        expect(service.phoneSearchScreen()).toBe(true);

        for (const other of [
            '/workspace/dashboard',
            '/workspace/xtreams/p1/vod',
            '/workspace/global-favorites',
            '/workspace/settings',
        ]) {
            url.set(other);
            expect(service.phoneSearchScreen()).toBe(false);
        }
    });

    it("leaves the PC's search page as it was", () => {
        const service = setUp(false);

        url.set('/workspace/xtreams/p1/search');
        expect(service.phoneSearchScreen()).toBe(false);
        expect(service.phoneTitle()).toBeNull();
    });
});
