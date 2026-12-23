import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PortalRailLink,
    WorkspaceBackTarget,
    WorkspaceHeaderAction,
} from '@iptvnator/portal/shared/util';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    BAR_SCREEN_DEFAULT_ORDER,
    type BarScreenKey,
} from '@iptvnator/shared/interfaces';
import {
    parseWorkspaceShellRoute,
    readStartupBar,
    WorkspacePortalContext,
    WorkspaceScrollMemoryService,
} from '@iptvnator/workspace/shell/util';
import type { WorkspaceBarTabKey } from './helpers/workspace-bar-tabs';
import { WorkspaceBarService } from './workspace-bar.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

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

describe('WorkspaceBarService', () => {
    let service: WorkspaceBarService;
    let router: Router;
    let navigate: jest.SpyInstance;
    let toTop: jest.SpyInstance;
    const url = signal('/workspace/dashboard');
    const context = signal<WorkspacePortalContext | null>(XTREAM);
    const primary = signal<PortalRailLink[]>([]);
    const secondary = signal<PortalRailLink[]>([]);
    const shortcut = signal<WorkspaceHeaderAction | null>(null);
    const back = signal<WorkspaceBackTarget | null>(null);
    const noAccount = signal(false);
    const barOrder = signal<BarScreenKey[]>([...BAR_SCREEN_DEFAULT_ORDER]);
    const restoresLastView = signal(false);
    const runtime = { supportsDownloads: true, isElectron: false };
    let sourcesView: SourcesViewStateService;

    function guideAction(active: boolean, disabled = false) {
        const run = jest.fn();
        shortcut.set({
            id: 'xtream-epg-guide',
            icon: 'grid_view',
            tooltipKey: 'k',
            ariaLabelKey: 'k',
            active: () => active,
            disabled: () => disabled,
            run,
        });
        return run;
    }

    beforeEach(() => {
        localStorage.clear();
        url.set('/workspace/dashboard');
        context.set(XTREAM);
        primary.set([]);
        secondary.set([]);
        shortcut.set(null);
        back.set(null);
        noAccount.set(false);
        barOrder.set([...BAR_SCREEN_DEFAULT_ORDER]);
        restoresLastView.set(false);
        runtime.supportsDownloads = true;
        runtime.isElectron = false;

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
                        railContext: context,
                        showDashboard: signal(true),
                        noAccount,
                        barOrder,
                        restoresLastView,
                        primaryContextLinks: primary,
                        secondaryContextLinks: secondary,
                    },
                },
                {
                    provide: WorkspaceShellHeaderService,
                    useValue: { headerShortcut: shortcut },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { target: back },
                },
            ],
        });
        service = TestBed.inject(WorkspaceBarService);
        router = TestBed.inject(Router);
        sourcesView = TestBed.inject(SourcesViewStateService);
        navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
        toTop = jest
            .spyOn(TestBed.inject(WorkspaceScrollMemoryService), 'toTop')
            .mockImplementation();
    });

    // « Guide TV » is gone from the bar: the guide has no screen of its own
    // (Hugo, 18 Nov 2026 at 02:34: « sup guide tv en haut car il n'y a pas
    // d'ecrna dedie a lui »).
    it('lists the screens of the old bar, in its order, without « Guide TV »', () => {
        expect(service.tabs().map((tab) => tab.key)).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
            'history',
            'accounts',
            'm3u',
        ]);
        // « Playlists M3U » is listed under « ⋯ » only (3B-COMPTES-VISIBLE).
        expect(
            service
                .tabs()
                .filter((tab) => tab.moreOnly === true)
                .map((tab) => tab.key)
        ).toEqual(['m3u']);
    });

    // 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »):
    // the bar follows the order saved in Settings ▸ Appearance at once;
    // « Comptes » ends it, « Playlists M3U » stays under « ⋯ ».
    it('follows the order saved in Settings, « Comptes » last', () => {
        barOrder.set([
            'live',
            'history',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
        ]);
        expect(service.tabs().map((tab) => tab.key)).toEqual([
            'live',
            'history',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
            'accounts',
            'm3u',
        ]);
        // Without an account, the same screens keep the same places.
        context.set(null);
        noAccount.set(true);
        expect(service.tabs().map((tab) => tab.key)).toEqual([
            'live',
            'home',
            'movies',
            'series',
            'downloads',
        ]);
    });

    // C588 B (Hugo, 19 Dec 2026, « 57B , 58B »): the next start draws these
    // tabs before any setting is read, so they have to be the last ones seen.
    it('keeps its tabs for the next start, without the ones of « ⋯ »', () => {
        TestBed.tick();
        expect(readStartupBar().tabs).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
            'history',
            'accounts',
        ]);

        barOrder.set([
            'live',
            'history',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
        ]);
        TestBed.tick();
        expect(readStartupBar().tabs).toEqual([
            'live',
            'history',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
            'accounts',
        ]);
    });

    it('keeps whether the next start restores the last view', () => {
        localStorage.setItem(
            'workspace-last-restorable-route-v1',
            '/workspace/downloads'
        );
        TestBed.tick();
        expect(readStartupBar().opensHome).toBe(true);

        restoresLastView.set(true);
        TestBed.tick();
        expect(readStartupBar().opensHome).toBe(false);
    });

    it.each([
        ['/workspace/dashboard', 'home'],
        ['/workspace/xtreams/p1/vod', 'movies'],
        ['/workspace/xtreams/p1/series', 'series'],
        ['/workspace/xtreams/p1/live', 'live'],
        ['/workspace/global-favorites', 'favorites'],
        ['/workspace/global-recent', 'history'],
        ['/workspace/downloads', 'downloads'],
        // C125: the gone recordings' old address stays under « Téléchargements »,
        // like the Films and Séries chips of the page.
        ['/workspace/downloads?filter=recording', 'downloads'],
        // R3c: no « Bibliothèque » tab left; its old address opens « Sur le
        // disque », a tab of « Téléchargements ».
        ['/workspace/downloads?view=library', 'downloads'],
        ['/workspace/downloads?view=disk', 'downloads'],
        ['/workspace/downloads?filter=movie', 'downloads'],
        ['/workspace/sources', 'accounts'],
        ['/workspace/settings', null],
    ])('marks the open screen: %s → %s', (path, key) => {
        url.set(path);
        expect(service.activeTab()).toBe(key);
    });

    it('keeps « Direct » marked while the guide is docked on the live page', () => {
        url.set('/workspace/xtreams/p1/live');
        guideAction(true);
        expect(service.activeTab()).toBe('live');
    });

    it('marks "Playlists M3U" while the Sources page shows M3U only', () => {
        url.set('/workspace/sources');
        sourcesView.setType('m3u');
        expect(service.activeTab()).toBe('m3u');
    });

    it('opens a screen by its path and query', () => {
        service.open('downloads');
        expect(navigate).toHaveBeenCalledWith(['/workspace/downloads'], {
            queryParams: undefined,
        });
        service.open('movies');
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'xtreams', 'p1', 'vod'],
            { queryParams: undefined }
        );
    });

    // Idea 106: « tu es loin dans la liste des films, tu recliques sur
    // « Films » : la page remonte tout en haut ».
    it.each<[string, string, WorkspaceBarTabKey, boolean]>([
        ['Films already open', '/workspace/xtreams/p1/vod', 'movies', true],
        ['the home', '/workspace/dashboard', 'home', true],
        ['Comptes', '/workspace/sources', 'accounts', true],
        ['another screen', '/workspace/xtreams/p1/vod', 'series', false],
        ['a category', '/workspace/xtreams/p1/vod/12', 'movies', false],
        ['a typed word', '/workspace/downloads?q=neo', 'downloads', false],
        // Direct keeps its own click (the guide).
        ['Direct', '/workspace/xtreams/p1/live', 'live', false],
    ])('brings the page of its own tab to the top: %s', (_, path, key, top) => {
        url.set(path);
        back.set(backTarget(true));
        service.open(key);
        expect(toTop).toHaveBeenCalledTimes(top ? 1 : 0);
        // The router still hears each click (`setupListOnSameTab`).
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('leaves the list where it was under a title opened in its place', () => {
        url.set('/workspace/global-recent');
        back.set(backTarget(false));
        service.open('history');
        expect(toTop).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    // 3B-BIENVENUE-MAQUETTE: with no account, the greyed tabs lead nowhere;
    // Downloads still opens.
    it('opens no greyed tab while there is no account, Downloads still', () => {
        context.set(null);
        noAccount.set(true);
        expect(service.tabs().map((tab) => tab.key)).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'downloads',
        ]);
        service.open('home');
        service.open('movies');
        service.open('live');
        service.open('accounts');
        service.open('m3u');
        expect(navigate).not.toHaveBeenCalled();
        service.open('downloads');
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith(['/workspace/downloads'], {
            queryParams: undefined,
        });
    });

    it('takes the guide away with the live tab, and leaves a closed one', () => {
        url.set('/workspace/xtreams/p1/live');
        const open = guideAction(true);
        service.open('live');
        expect(open).toHaveBeenCalledTimes(1);

        const closed = guideAction(false);
        service.open('live');
        expect(closed).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('never runs a disabled guide', () => {
        url.set('/workspace/xtreams/p1/live');
        const run = guideAction(true, true);
        service.open('live');
        expect(run).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('opens the live page from elsewhere with the live tab', () => {
        url.set('/workspace/xtreams/p1/vod');
        guideAction(false);
        service.open('live');
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'p1', 'live'],
            { queryParams: undefined }
        );
    });

    it('sets the Sources type for "Playlists M3U", and clears it for "Comptes"', () => {
        service.open('m3u');
        expect(sourcesView.type()).toBe('m3u');
        service.open('accounts');
        expect(sourcesView.type()).toBe('all');
        expect(navigate).toHaveBeenCalledTimes(2);
    });

    it('hides the history Back on the bar screens, never a page Back', () => {
        back.set(backTarget(true));
        url.set('/workspace/xtreams/p1/vod');
        expect(service.pageBack()).toBeNull();

        url.set('/workspace/settings');
        expect(service.pageBack()).toBe(back());

        const own = backTarget(false);
        back.set(own);
        url.set('/workspace/xtreams/p1/vod');
        expect(service.pageBack()).toBe(own);
    });

    // S2-3a (Hugo, 28 Nov 2026 at 20:32): a bar screen's own step (a channel
    // playing in Direct) runs from the mouse and Alt+← only — no pill under
    // the bar, as on every bar screen; off the bar, it shows as a page Back.
    it('hides a gestures-only Back on the bar screens, and shows it off them', () => {
        const step: WorkspaceBackTarget = {
            ...backTarget(false),
            gesturesOnly: true,
        };
        back.set(step);
        url.set('/workspace/xtreams/p1/live');
        expect(service.pageBack()).toBeNull();

        url.set('/workspace/settings');
        expect(service.pageBack()).toBe(step);
    });

    it('lists under "More" the account pages without a tab', () => {
        primary.set([
            {
                icon: 'tv',
                tooltip: 'All channels',
                path: ['all'],
                section: 'all',
            },
            {
                icon: 'folder',
                tooltip: 'Groups',
                path: ['groups'],
                section: 'groups',
            },
        ]);
        expect(service.moreLinks().map((link) => link.tooltip)).toEqual([
            'Groups',
        ]);
    });

    // Hugo, 29 Nov 2026 at 19:47 and 20:42 (C206 a, C215 a): the global
    // search left « ⋯ » for good, in the app as on the web.
    it.each([false, true])(
        'offers no door to the global search (Electron: %s)',
        (isElectron) => {
            runtime.isElectron = isElectron;
            primary.set([
                {
                    icon: 'movie',
                    tooltip: 'Movies',
                    path: ['vod'],
                    section: 'vod',
                },
            ]);
            expect(
                service
                    .moreLinks()
                    .some((link) => link.path.join('/').includes('search'))
            ).toBe(false);
        }
    );
});
