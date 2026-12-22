import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, EMPTY } from 'rxjs';
import { DialogService } from '@iptvnator/ui/components';
import {
    CollectionScope,
    ScopeToggleService,
} from '@iptvnator/portal/shared/util';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import {
    StubUnifiedGridTabComponent,
    StubUnifiedLiveTabComponent,
} from './testing/unified-collection-tab-stubs';

/**
 * T14, the end of Favourites (Hugo, 17 Nov 2026 at 17:12, « si oui fait
 * les »; `notes/ecrans-1322/SUIVI.md`, block « T14 F1 », gaps 1 and 2), as
 * the old app drew them (`FavoritesPage.tsx:36-60, 125, 195-202`):
 * (a) the empty screen names the active account's real sizes, grouped as the
 * language writes them; (b) « Ce compte / Tous les comptes » is not drawn
 * with a single account. The real French texts.
 */
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

function account(id: string): PlaylistMeta {
    return {
        _id: id,
        title: id,
        count: 0,
        importDate: '2026-11-19T21:00:00.000Z',
        autoRefresh: false,
        favorites: [],
    } as PlaylistMeta;
}

function text(element: Element | null | undefined): string {
    return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('UnifiedCollectionPageComponent — the end of T14 Favourites', () => {
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;
    const playlistsLoaded = signal(true);
    const playlists = signal<PlaylistMeta[]>([]);
    const favoritesData = {
        getFavorites: jest.fn().mockResolvedValue([]),
        isXtreamFavorite: jest.fn(),
        addFavorite: jest.fn(),
        clearFavorites: jest.fn(),
        removeFavorite: jest.fn(),
        reorder: jest.fn(),
    };
    const recentData = {
        getRecentItems: jest.fn().mockResolvedValue([]),
        removeRecentItem: jest.fn(),
        removeRecentItemsBatch: jest.fn(),
        clearRecentItems: jest.fn(),
    };

    /** The testing module every test renders the page in, compiled. */
    async function configure(): Promise<void> {
        const params = convertToParamMap({ id: 'playlist-1' });
        const query = convertToParamMap({});
        const route = {
            snapshot: {
                paramMap: params,
                queryParamMap: query,
                queryParams: {},
                params: { id: 'playlist-1' },
                data: {},
                parent: null,
            },
            paramMap: new BehaviorSubject(params).asObservable(),
            queryParamMap: new BehaviorSubject(query).asObservable(),
            pathFromRoot: [],
        };
        await TestBed.configureTestingModule({
            imports: [
                UnifiedCollectionPageComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: ActivatedRoute, useValue: route },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn().mockResolvedValue(true),
                        url: '/workspace/global-favorites',
                        events: EMPTY,
                    },
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectAllPlaylistsMeta
                                ? playlists
                                : selector === selectPlaylistsLoadingFlag
                                  ? playlistsLoaded
                                  : signal(null),
                    },
                },
                {
                    provide: ScopeToggleService,
                    useValue: {
                        getScope: () => signal<CollectionScope>('all'),
                        setScope: jest.fn(),
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: favoritesData,
                },
                { provide: UnifiedRecentDataService, useValue: recentData },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: jest.fn() },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: false },
                },
            ],
        })
            .overrideComponent(UnifiedCollectionPageComponent, {
                remove: {
                    imports: [UnifiedGridTabComponent, UnifiedLiveTabComponent],
                },
                add: {
                    imports: [
                        StubUnifiedGridTabComponent,
                        StubUnifiedLiveTabComponent,
                    ],
                },
            })
            .compileComponents();
    }

    /**
     * The page's component tree, compiled once before the tests. The first
     * `compileComponents` of the file compiles it, with the Material and
     * shared components it draws: 815 ms of the first test's 995 ms alone on
     * a cold transform cache, then 2 ms for each next test; beside the other
     * suites of the night's run it went past the 5 s of a test
     * (3O-LOTS-OUTILS-JEST-C-9-SUITES-F2). Compiling is not what these tests
     * check, so it gets a wider budget here; then the module is reset, as
     * between two tests. A real hang still fails.
     */
    const COMPILE_BUDGET_MS = 30_000;
    beforeAll(async () => {
        await configure();
        TestBed.resetTestingModule();
    }, COMPILE_BUDGET_MS);

    async function render(
        mode: 'favorites' | 'recent',
        accounts: PlaylistMeta[],
        loaded = true
    ): Promise<HTMLElement> {
        playlists.set(accounts);
        playlistsLoaded.set(loaded);
        await configure();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        window.history.replaceState({}, document.title);
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', mode);
        fixture.componentRef.setInput('portalType', 'xtream');
        fixture.componentRef.setInput('defaultScope', 'playlist');
        await settle();
        return fixture.nativeElement;
    }

    /** Until the collection has loaded: the loading header draws placeholders. */
    async function settle(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        for (let i = 0; i < 5 && fixture.componentInstance.isLoading(); i++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            await fixture.whenStable();
            fixture.detectChanges();
        }
        expect(fixture.componentInstance.isLoading()).toBe(false);
    }

    beforeEach(() => {
        jest.clearAllMocks();
        favoritesData.getFavorites.mockResolvedValue([]);
        recentData.getRecentItems.mockResolvedValue([]);
    });

    it('(a) names the active account’s films and channels in French, and « tout le catalogue » without them', async () => {
        const host = await render('favorites', [account('playlist-1')]);
        const sentence = () => text(host.querySelector('.fav-empty__sentence'));
        expect(sentence()).toBe(
            'Une étoile sur une chaîne, un film ou une série la met ici. C’est le raccourci vers ce que tu regardes vraiment, au milieu de tout le catalogue.'
        );

        fixture.componentRef.setInput('catalogSizes', {
            movies: 106174,
            channels: 21738,
        });
        fixture.detectChanges();
        expect(sentence()).toMatch(
            /^Une étoile sur une chaîne, un film ou une série la met ici\. C’est le raccourci vers ce que tu regardes vraiment, au milieu de 106\s174 films et 21\s738 chaînes\.$/u
        );

        fixture.componentRef.setInput('catalogSizes', {
            movies: 1,
            channels: 1,
        });
        fixture.detectChanges();
        expect(sentence()).toMatch(/au milieu de 1 film et 1 chaîne\.$/u);
    });

    it('(b) draws no « Ce compte / Tous les comptes » with one account, keeps its scope, and says so on the header', async () => {
        const host = await render('favorites', [account('playlist-1')]);
        const header = () => host.querySelector('.collection-header');
        expect(host.querySelector('.scope-toggle')).toBeNull();
        expect(header()?.getAttribute('data-scope-switch')).toBe(
            'single-account'
        );
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'xtream'
        );

        playlists.set([account('playlist-1'), account('playlist-2')]);
        await settle();
        const scope = host.querySelector(
            '.scope-toggle:not(.toggle-placeholder)'
        );
        expect(
            Array.from(scope?.querySelectorAll('mat-button-toggle') ?? []).map(
                (toggle) => text(toggle)
            )
        ).toEqual(['Ce compte', 'Tous les comptes']);
        expect(header()?.getAttribute('data-scope-switch')).toBe(
            'multi-account'
        );
    });

    it('(b) draws no switch in Favourites until the account list is read', async () => {
        const host = await render('favorites', [], false);
        expect(host.querySelector('.scope-toggle')).toBeNull();
        expect(
            host
                .querySelector('.collection-header')
                ?.getAttribute('data-scope-switch')
        ).toBeNull();
    });

    it('(b) hides the history’s switch with one account too (T16)', async () => {
        const host = await render('recent', [account('playlist-1')]);
        expect(host.querySelector('.scope-toggle')).toBeNull();
        expect(
            host
                .querySelector('.collection-header')
                ?.getAttribute('data-scope-switch')
        ).toBe('single-account');
        expect(recentData.getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'xtream'
        );
    });
});
