import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { ChannelLogoOutlines } from '@iptvnator/pipes';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    DashboardDataService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    AccountCategoryNamesService,
    AccountTitleCountriesService,
    CATALOG_LIST_SEARCH,
    RECENT_SEARCHES_STORAGE_KEY,
} from '@iptvnator/portal/shared/util';
import {
    WAITED_SEARCHES_STORAGE_KEY,
    WaitedSearchesService,
} from '@iptvnator/portal/shared/data-access';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { SearchBeforeTypingComponent } from './search-before-typing.component';
import type { TonightChannel } from './tonight-on-favorites.model';
import {
    tonightChannelId,
    TonightOnFavoritesService,
} from './tonight-on-favorites.service';

/**
 * The Bibliothèque's count comes with its page's code, which the Search
 * imports on demand, as the app's routes do.
 */
async function diskCountLoaded(): Promise<void> {
    await import('@iptvnator/portal/downloads/feature');
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The PC's sheet, as the browser gets it. */
function pcSheet(): string {
    const { compile } = createRequire(
        resolve('node_modules/@angular/build/package.json')
    )('sass') as { compile(path: string): { css: string } };
    return compile(
        resolve(
            'apps/web/src/app/search-before-typing/search-before-typing.component.scss'
        )
    ).css;
}

/** 20 Nov 2026 at hh:mm, local time. */
function at(hours: number, minutes = 0): number {
    return new Date(2026, 10, 20, hours, minutes).getTime();
}

function favourite(
    id: number,
    title: string,
    logo?: string
): DashboardFavoriteItem {
    return {
        id,
        title,
        type: 'live',
        playlist_id: 'acc-1',
        category_id: 7,
        xtream_id: id,
        poster_url: logo,
        source: 'xtream',
        added_at: '2026-11-19T20:00:00.000Z',
    } as DashboardFavoriteItem;
}

async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) {
        await Promise.resolve();
    }
}

function recentItem(
    id: number,
    title: string,
    type: GlobalRecentItem['type']
): GlobalRecentItem {
    return {
        id,
        title,
        type,
        playlist_id: 'acc-1',
        category_id: 3,
        xtream_id: id,
        poster_url: `https://img.example.test/${id}.jpg`,
        viewed_at: `2026-11-20T1${id}:00:00.000Z`,
    } as GlobalRecentItem;
}

describe('SearchBeforeTypingComponent', () => {
    let fixture: ComponentFixture<SearchBeforeTypingComponent>;
    const continueWatching = signal<GlobalRecentItem[]>([]);
    const activePlaylist = signal<{ _id: string } | null>({ _id: 'acc-1' });
    const activeProvider = signal<'xtreams' | 'stalker' | 'playlists' | null>(
        'xtreams'
    );
    const downloads = signal<unknown[]>([]);
    const runtime = {
        supportsDownloads: true,
        supportsXtreamSqliteDataSource: false,
    };
    /** The account's search, for « Tu attends » (idea 15). */
    const dataSource = { searchContent: jest.fn() };
    const positions = new Map<number, PlaybackPositionData>();
    const favouriteChannels = signal<DashboardFavoriteItem[]>([]);
    /** The bar's loupe, lent by the shell. */
    const barSearch = { query: signal(''), input: jest.fn() };
    const tonightGuides = {
        known: jest.fn<TonightChannel[], [unknown]>(),
        load: jest.fn<Promise<TonightChannel[]>, [unknown]>(),
        offsetMinutes: () => 0,
    };
    /** Réglages' « Supprimer le préfixe du pays », off by default. */
    const settings = { stripCountryPrefix: signal(false) };
    /** D798: the titles the account tells apart by their country. */
    const countriesApart = jest.fn<ReadonlySet<string> | null, unknown[]>(
        () => null
    );
    /** D1202: the account's categories, read for a title with no language. */
    const categoryNames = jest.fn<
        ReadonlyMap<string, string> | null,
        unknown[]
    >(() => null);
    const data = {
        playlists: signal([
            { _id: 'acc-1', serverUrl: 'http://x', importDate: 1 },
        ]),
        continueWatchingItems: continueWatching,
        globalRecentVodItems: signal([]),
        globalFavoriteLiveItems: favouriteChannels,
        getGlobalFavoriteLink: () => ['/workspace', 'global-favorites'],
        getGlobalFavoriteNavigationState: () => undefined,
        reloadGlobalFavorites: jest.fn().mockResolvedValue(undefined),
        getPlaybackPositionForItem: (item: GlobalRecentItem) =>
            positions.get(Number(item.id)) ?? null,
        getRecentItemLink: (item: GlobalRecentItem) => [
            '/workspace',
            'xtreams',
            'acc-1',
            item.type === 'series' ? 'series' : 'vod',
            '3',
            String(item.id),
        ],
        getRecentItemDetailNavigationState: () => undefined,
        reloadGlobalRecentItems: jest.fn().mockResolvedValue(undefined),
        reloadPlaybackPositions: jest.fn().mockResolvedValue(undefined),
    };

    function render(): HTMLElement {
        fixture = TestBed.createComponent(SearchBeforeTypingComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function texts(host: HTMLElement, selector: string): string[] {
        return Array.from(host.querySelectorAll(selector)).map((node) =>
            (node.textContent ?? '').replace(/\s+/g, ' ').trim()
        );
    }

    beforeEach(() => {
        jest.clearAllMocks();
        localStorage.clear();
        continueWatching.set([]);
        activePlaylist.set({ _id: 'acc-1' });
        activeProvider.set('xtreams');
        downloads.set([]);
        runtime.supportsDownloads = true;
        runtime.supportsXtreamSqliteDataSource = false;
        dataSource.searchContent.mockResolvedValue([]);
        positions.clear();
        favouriteChannels.set([]);
        tonightGuides.known.mockReturnValue([]);
        tonightGuides.load.mockResolvedValue([]);
        countriesApart.mockReturnValue(null);
        categoryNames.mockReturnValue(null);
        settings.stripCountryPrefix.set(false);

        TestBed.configureTestingModule({
            imports: [SearchBeforeTypingComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: DashboardDataService, useValue: data },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist, activeProvider },
                },
                { provide: DownloadsService, useValue: { downloads } },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: TonightOnFavoritesService, useValue: tonightGuides },
                { provide: SettingsStore, useValue: settings },
                { provide: CATALOG_LIST_SEARCH, useValue: barSearch },
                {
                    provide: AccountTitleCountriesService,
                    useValue: { apart: countriesApart },
                },
                {
                    provide: AccountCategoryNamesService,
                    useValue: { names: categoryNames },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: {
                SEARCH_VIEW: {
                    BEFORE_TYPING: {
                        RECENT_TITLE: 'Tes dernières recherches',
                        RECENT_CLEAR: 'Effacer',
                        RECENT_REMOVE: 'Retirer « {{term}} »',
                        RESUME_TITLE: 'À reprendre',
                        DOOR_MOVIES: 'Films',
                        DOOR_SERIES: 'Séries',
                        DOOR_LIVE: 'Chaînes et guide',
                        DOOR_DISK: 'Sur le disque',
                        DOOR_PROVIDER: 'chez ton fournisseur',
                        DOOR_LIVE_HINT: 'le direct et ce soir',
                        DOOR_DISK_EMPTY: 'rien encore',
                        REMAINING_MINUTES: 'reste {{minutes}} min',
                        TITLE_EPISODE: '{{title}} · S{{season}} E{{episode}}',
                        TONIGHT_TITLE: 'Ce soir à la télé, de tes favoris',
                        TONIGHT_CHANNEL: '{{channel}} · dans tes favoris',
                        TONIGHT_IN_MINUTES: 'dans {{minutes}} min',
                        TONIGHT_IN_HOURS: 'dans {{hours}} h',
                        TONIGHT_IN_HOURS_MINUTES:
                            'dans {{hours}} h {{minutes}}',
                    },
                    WAIT: {
                        TITLE: 'Tu attends',
                        TERM: '« {{term}} »',
                        SINCE: 'depuis le {{day}}',
                        ARRIVED_BADGE: 'Arrivé',
                        STOP: 'Ne plus attendre',
                        STOP_LABEL: 'Ne plus attendre « {{term}} »',
                    },
                },
            },
        });
        translate.use('fr');
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('« Ce soir à la télé, de tes favoris »', () => {
        const rivage = favourite(11, 'FR - CINÉ RIVAGE HD');
        const onde = favourite(
            12,
            'FR - ONDE 7 HEVC',
            'https://logo.example.test/onde7.png'
        );
        let guides: TonightChannel[];

        beforeEach(() => {
            guides = [
                {
                    id: tonightChannelId(rivage),
                    name: rivage.title,
                    logo: null,
                    programmes: [
                        { title: 'Le Bal des Lucioles', startMs: at(23, 15) },
                        { title: 'Trois Lunes', startMs: at(21, 5) },
                    ],
                },
                {
                    id: tonightChannelId(onde),
                    name: onde.title,
                    logo: 'https://logo.example.test/onde7.png',
                    programmes: [
                        { title: 'Les Cartographes', startMs: at(22, 40) },
                    ],
                },
            ];
            jest.useFakeTimers({ now: at(19, 5) });
            favouriteChannels.set([rivage, onde]);
            tonightGuides.load.mockResolvedValue(guides);
        });

        it('lists the programmes to come on the favourite channels beside « À reprendre », and opens the channel as the Accueil does', async () => {
            continueWatching.set([recentItem(1, 'Sous la Glace', 'movie')]);
            const host = render();
            await settle();
            fixture.detectChanges();

            expect(data.reloadGlobalFavorites).toHaveBeenCalledTimes(1);
            expect(tonightGuides.load).toHaveBeenCalledWith([rivage, onde]);
            expect(host.querySelector('.colonne--reprendre')).not.toBeNull();
            expect(texts(host, '.colonne--soir .rang')).toEqual([
                'Ce soir à la télé, de tes favoris 3',
            ]);
            const rows = host.querySelectorAll<HTMLAnchorElement>(
                '[data-test-id="search-tonight-row"]'
            );
            expect(texts(host, '.colonne--soir .ligne__titre')).toEqual([
                'Trois Lunes',
                'Les Cartographes',
                'Le Bal des Lucioles',
            ]);
            expect(texts(host, '.colonne--soir .ligne__texte .meta')).toEqual([
                'FR - CINÉ RIVAGE HD · dans tes favoris',
                'FR - ONDE 7 HEVC · dans tes favoris',
                'FR - CINÉ RIVAGE HD · dans tes favoris',
            ]);
            expect(texts(host, '.soir__heure')).toEqual([
                '21:05',
                '22:40',
                '23:15',
            ]);
            expect(texts(host, '.soir__quand .meta')).toEqual([
                'dans 2 h',
                'dans 3 h 35',
                'dans 4 h 10',
            ]);
            // Direct's letters in the slot; the logo over them when there is one.
            expect(texts(host, '.logo-chaine')).toEqual(['CI', 'ON7', 'CI']);
            expect(
                rows[1].querySelector('.logo-chaine img')?.getAttribute('src')
            ).toBe('https://logo.example.test/onde7.png');
            expect(rows[0].querySelector('.logo-chaine img')).toBeNull();
            expect(
                Array.from(rows).map((row) => row.getAttribute('href'))
            ).toEqual(Array(3).fill('/workspace/global-favorites'));

            // A minute later, the page still open.
            jest.advanceTimersByTime(60_000);
            fixture.detectChanges();
            expect(texts(host, '.soir__quand .meta')[0]).toBe('dans 1 h 59');
        });

        it('writes each channel as Direct does: its frames off, and its country head off when Réglages ask it (R3-noms-ce-soir)', async () => {
            // Seen on 30 Nov 2026 at 01:14: « FR - FRANCE 3 FHD ◉ ».
            const france3 = favourite(13, 'FR - FRANCE 3 FHD ◉');
            favouriteChannels.set([france3, onde]);
            tonightGuides.load.mockResolvedValue([
                {
                    id: tonightChannelId(france3),
                    name: france3.title,
                    logo: null,
                    programmes: [{ title: 'Le Journal', startMs: at(20) }],
                },
                guides[1],
            ]);
            const host = render();
            await settle();
            fixture.detectChanges();

            expect(texts(host, '.colonne--soir .ligne__texte .meta')).toEqual([
                'FR - FRANCE 3 FHD · dans tes favoris',
                'FR - ONDE 7 HEVC · dans tes favoris',
            ]);

            settings.stripCountryPrefix.set(true);
            fixture.detectChanges();
            expect(texts(host, '.colonne--soir .ligne__texte .meta')).toEqual([
                'FRANCE 3 FHD · dans tes favoris',
                'ONDE 7 HEVC · dans tes favoris',
            ]);
            // Direct's letters: read on the name without its frames, the
            // country head kept (`channel-list-item`).
            expect(texts(host, '.logo-chaine')[1]).toBe('ON7');
        });

        // DEFAUT-LOGOS-SOMBRES-CASE-NOIRE (24 Dec 2026, C674 D): the logo's own
        // fill hid the letters under it; a line around it would frame the slot.
        it('draws a logo’s own shape, a thin light line around it, over letters that show until it has painted', async () => {
            const css = pcSheet();
            const own = css
                .split('}')
                .find((block) =>
                    block.split('{')[0].trim().endsWith('.logo-chaine img')
                );
            expect(own).toContain('object-fit: contain');
            expect(own).not.toContain('background');
            const outline = jest
                .spyOn(TestBed.inject(ChannelLogoOutlines), 'of')
                .mockResolvedValue(null);

            const sheet = document.createElement('style');
            sheet.textContent = css;
            document.head.append(sheet);
            const slot = async () => {
                const host = render();
                await settle();
                fixture.detectChanges();
                const one = host.querySelectorAll('.logo-chaine')[1];
                const logo = one.querySelector('img') as HTMLImageElement;
                const letters = one.querySelector('span') as HTMLElement;
                expect(letters.textContent?.trim()).toBe('ON7');
                expect(getComputedStyle(letters).visibility).toBe('visible');
                return { logo, letters };
            };

            const painted = await slot();
            painted.logo.dispatchEvent(new Event('load'));
            expect(getComputedStyle(painted.letters).visibility).toBe('hidden');
            // Its slot is 34 wide.
            expect(outline.mock.calls).toEqual([[painted.logo.src, 34]]);

            const broken = await slot();
            broken.logo.dispatchEvent(new Event('error'));
            expect(getComputedStyle(broken.logo).display).toBe('none');
            expect(getComputedStyle(broken.letters).visibility).toBe('visible');
            sheet.remove();
        });

        it('shows what was last read from the first picture, the guides asked again behind (5-RECHERCHE-CE-SOIR-REVENUE-VIDE-F3)', async () => {
            tonightGuides.known.mockReturnValue(guides.slice(1));
            const host = render();
            const titles = () => texts(host, '.colonne--soir .ligne__titre');

            expect(tonightGuides.known).toHaveBeenCalledWith([rivage, onde]);
            expect(titles()).toEqual(['Les Cartographes']);

            await settle();
            fixture.detectChanges();
            expect(titles()).toEqual([
                'Trois Lunes',
                'Les Cartographes',
                'Le Bal des Lucioles',
            ]);
        });

        it('stands alone when nothing was begun', async () => {
            const host = render();
            await settle();
            fixture.detectChanges();

            expect(host.querySelector('.colonne--reprendre')).toBeNull();
            expect(
                host.querySelectorAll('[data-test-id="search-tonight-row"]')
            ).toHaveLength(3);
        });

        it('says nothing when no programme starts tonight', async () => {
            tonightGuides.load.mockResolvedValue([
                {
                    ...guides[0],
                    programmes: [{ title: 'Hier', startMs: at(18) }],
                },
            ]);
            continueWatching.set([recentItem(1, 'Sous la Glace', 'movie')]);
            const host = render();
            await settle();
            fixture.detectChanges();

            expect(host.querySelector('.colonne--soir')).toBeNull();
            expect(host.querySelector('.colonne--reprendre')).not.toBeNull();
        });
    });

    it('shows the last searches as pills: one relaunches its search, its × removes it, « Effacer » empties them all', () => {
        localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify(['orbite', 'cendre'])
        );
        const host = render();
        const relaunched: string[] = [];
        fixture.componentInstance.relaunch.subscribe((term) =>
            relaunched.push(term)
        );

        expect(texts(host, '#search-recent-title')).toEqual([
            'Tes dernières recherches',
        ]);
        expect(texts(host, '[data-test-id="recent-search"]')).toEqual([
            'orbite',
            'cendre',
        ]);
        expect(
            host
                .querySelector('[data-test-id="recent-search-remove"]')
                ?.getAttribute('aria-label')
        ).toBe('Retirer « orbite »');

        host.querySelector<HTMLButtonElement>('.recente__terme')?.click();
        expect(relaunched).toEqual(['orbite']);

        host.querySelector<HTMLButtonElement>(
            '[data-test-id="recent-search-remove"]'
        )?.click();
        fixture.detectChanges();
        expect(texts(host, '[data-test-id="recent-search"]')).toEqual([
            'cendre',
        ]);

        host.querySelector<HTMLButtonElement>(
            '[data-test-id="recent-searches-clear"]'
        )?.click();
        fixture.detectChanges();
        expect(host.querySelector('.bloc--recentes')).toBeNull();
        expect(localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY)).toBe('[]');
        // The global Search types it in its own field, never in the bar's.
        expect(barSearch.input).not.toHaveBeenCalled();
    });

    it('types a last search in the bar’s loupe on the account’s search page (C218 a)', () => {
        localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify(['orbite', 'cendre'])
        );
        fixture = TestBed.createComponent(SearchBeforeTypingComponent);
        fixture.componentRef.setInput('typesInBar', true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const relaunched: string[] = [];
        fixture.componentInstance.relaunch.subscribe((term) =>
            relaunched.push(term)
        );

        host.querySelectorAll<HTMLButtonElement>('.recente__terme')[1]?.click();

        expect(barSearch.input.mock.calls).toEqual([['cendre']]);
        expect(relaunched).toEqual([]);
    });

    describe('« Tu attends » (4-15, idea 15)', () => {
        function waits(): void {
            localStorage.setItem(
                WAITED_SEARCHES_STORAGE_KEY,
                JSON.stringify([
                    {
                        term: 'dune',
                        playlistId: 'acc-1',
                        types: ['movie'],
                        excludeHidden: false,
                        since: at(9),
                        arrived: { at: at(10), title: 'Dune 2', count: 1 },
                        seen: false,
                    },
                    {
                        term: 'orbite',
                        playlistId: 'acc-1',
                        types: ['movie', 'series'],
                        excludeHidden: true,
                        since: at(8),
                    },
                    {
                        term: 'autre',
                        playlistId: 'acc-2',
                        types: ['movie'],
                        excludeHidden: false,
                        since: at(7),
                    },
                ])
            );
        }

        it('lists the account’s waited searches with their day, « Arrivé » and the title for one that arrived', () => {
            waits();
            const host = render();

            expect(texts(host, '#search-waited-title')).toEqual(['Tu attends']);
            expect(texts(host, '[data-test-id="search-waited-open"]')).toEqual([
                'Arrivé Dune 2',
                '« orbite » depuis le 20 nov.',
            ]);
            expect(
                host
                    .querySelector('[data-test-id="search-waited-remove"]')
                    ?.getAttribute('aria-label')
            ).toBe('Ne plus attendre « dune »');
        });

        it('a line searches its term again — an arrival then seen —, its × stops waiting', () => {
            waits();
            const host = render();
            const relaunched: string[] = [];
            fixture.componentInstance.relaunch.subscribe((term) =>
                relaunched.push(term)
            );
            const waited = TestBed.inject(WaitedSearchesService);

            host.querySelector<HTMLButtonElement>(
                '[data-test-id="search-waited-open"]'
            )?.click();
            expect(relaunched).toEqual(['dune']);
            expect(waited.find('acc-1', 'dune')?.seen).toBe(true);

            host.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="search-waited-remove"]'
            )[1]?.click();
            fixture.detectChanges();
            expect(texts(host, '[data-test-id="search-waited-row"]')).toEqual([
                'Arrivé Dune 2',
            ]);
            expect(waited.find('acc-1', 'orbite')).toBeUndefined();
            expect(waited.find('acc-2', 'autre')).toBeDefined();
        });

        it('nothing waited on this account: no « Tu attends »', () => {
            const host = render();
            expect(
                host.querySelector('[data-test-id="search-waited"]')
            ).toBeNull();
        });

        it('on the PC, the search opened runs the account’s waited searches again, as they were made', async () => {
            runtime.supportsXtreamSqliteDataSource = true;
            waits();
            dataSource.searchContent.mockResolvedValue([
                { title: 'Orbite', type: 'movie' },
            ]);
            const host = render();
            await settle();
            fixture.detectChanges();

            expect(dataSource.searchContent.mock.calls).toEqual([
                ['acc-1', 'orbite', ['movie', 'series'], true],
            ]);
            expect(texts(host, '[data-test-id="search-waited-open"]')).toEqual([
                'Arrivé Dune 2',
                'Arrivé Orbite',
            ]);
        });

        it('off the PC, nothing runs', async () => {
            waits();
            render();
            await settle();
            expect(dataSource.searchContent).not.toHaveBeenCalled();
        });
    });

    it('lists what was begun, three at most, with its track and the time left, and no count beside the title', () => {
        continueWatching.set([
            recentItem(1, 'Sous la Glace', 'movie'),
            recentItem(2, 'Les Gardiens du Phare', 'series'),
            recentItem(3, 'Une chaîne', 'live'),
            recentItem(4, 'Orbite Basse', 'movie'),
            recentItem(5, 'Cendre', 'movie'),
        ]);
        positions.set(1, {
            contentXtreamId: 1,
            contentType: 'vod',
            playlistId: 'acc-1',
            positionSeconds: 4860,
            durationSeconds: 6000,
        } as PlaybackPositionData);
        positions.set(2, {
            contentXtreamId: 2,
            contentType: 'episode',
            playlistId: 'acc-1',
            seasonNumber: 1,
            episodeNumber: 2,
            positionSeconds: 600,
            durationSeconds: 2400,
        } as PlaybackPositionData);
        const host = render();

        const rows = host.querySelectorAll<HTMLAnchorElement>(
            '[data-test-id="search-resume-row"]'
        );
        expect(Array.from(rows).map((row) => row.getAttribute('href'))).toEqual(
            [
                '/workspace/xtreams/acc-1/vod/3/1',
                '/workspace/xtreams/acc-1/series/3/2',
                '/workspace/xtreams/acc-1/vod/3/4',
            ]
        );
        expect(texts(host, '.ligne__titre')).toEqual([
            'Sous la Glace',
            'Les Gardiens du Phare · S1 E2',
            'Orbite Basse',
        ]);
        expect(texts(host, '.ligne__reste')).toEqual([
            'reste 19 min',
            'reste 30 min',
        ]);
        expect(
            (rows[0].querySelector('.piste > span') as HTMLElement).style.width
        ).toBe('81%');
        // C90 A: no number of what was begun or watched.
        expect(texts(host, '.colonne--reprendre .rang')[0]).toBe('À reprendre');
        expect(data.reloadGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.reloadPlaybackPositions).toHaveBeenCalled();
    });

    // 3R-RECHERCHE-A-REPRENDRE-IMAGE-CASSEE-F6: the sheet gave the poster a
    // `display`, which won over the `hidden` a failed one gets.
    it('leaves the slot bare when a poster does not come, never the browser’s broken image', () => {
        const sheet = document.createElement('style');
        sheet.textContent = pcSheet();
        document.head.append(sheet);
        continueWatching.set([recentItem(1, 'Sous la Glace', 'movie')]);
        const poster = render().querySelector('.ligne__affiche img') as Element;

        expect(getComputedStyle(poster).display).toBe('block');
        poster.dispatchEvent(new Event('error'));
        expect(getComputedStyle(poster).display).toBe('none');
        sheet.remove();
    });

    // 5-AFFICHES-TAILLE-RECHERCHE-F8: a 600x900 picture for a 38px line, at
    // another address than its card and the sheet the line opens.
    it('asks for a line’s poster at the address its card asks', () => {
        const tmdb = (size: string) =>
            `https://image.tmdb.org/t/p/${size}/glace.jpg`;
        continueWatching.set([
            {
                ...recentItem(1, 'Sous la Glace', 'movie'),
                poster_url: tmdb('w600_and_h900_bestv2'),
            },
        ]);
        const poster = render().querySelector('.ligne__affiche img');

        expect(poster?.getAttribute('src')).toBe(tmdb('w342'));
    });

    // R3-noms-reprendre (seen on 30 Nov 2026 at 01:14 in the exe: « FR -
    // Claws (2017) (US) · S1 E3 »): a line says the name the Accueil's
    // « Reprendre » card says, never the provider's raw one.
    it('writes what was begun as the Accueil’s card does: its language framed on the poster, its year kept, its country only where its account needs it', () => {
        // The account tells no title apart by its country.
        countriesApart.mockReturnValue(new Set<string>());
        categoryNames.mockReturnValue(new Map([['3', 'FR - Policier']]));
        continueWatching.set([
            recentItem(1, 'FR - Claws (2017) (US)', 'series'),
            recentItem(2, 'Le Samouraï', 'movie'),
            recentItem(4, 'DE - Das Boot (1981)', 'movie'),
        ]);
        positions.set(1, {
            contentXtreamId: 1,
            contentType: 'episode',
            playlistId: 'acc-1',
            seasonNumber: 1,
            episodeNumber: 3,
            positionSeconds: 600,
            durationSeconds: 2400,
        } as PlaybackPositionData);
        const host = render();

        expect(texts(host, '.ligne__titre')).toEqual([
            'Claws (2017) · S1 E3',
            'Le Samouraï',
            'Das Boot (1981)',
        ]);
        const rows = host.querySelectorAll(
            '[data-test-id="search-resume-row"]'
        );
        // Its own language, or the one its category names (D1202).
        expect(
            Array.from(rows).map(
                (row) =>
                    row.querySelector(
                        '.ligne__affiche [data-test-id="search-resume-language"]'
                    )?.textContent ?? null
            )
        ).toEqual(['FR', 'FR', 'DE']);
        expect(countriesApart).toHaveBeenCalledWith(
            'acc-1',
            expect.any(String),
            'series'
        );
    });

    it('frames no language a title and its category do not tell, and keeps the country where the account is not known', () => {
        continueWatching.set([
            recentItem(1, 'Sous la Glace', 'movie'),
            recentItem(2, 'Claws (2017) (US)', 'series'),
        ]);
        const host = render();

        expect(texts(host, '.ligne__titre')).toEqual([
            'Sous la Glace',
            'Claws (2017) (US)',
        ]);
        expect(
            host.querySelector('[data-test-id="search-resume-language"]')
        ).toBeNull();
    });

    it('hides « À reprendre » while nothing was begun', () => {
        continueWatching.set([recentItem(3, 'Une chaîne', 'live')]);
        const host = render();

        expect(host.querySelector('.colonne--reprendre')).toBeNull();
    });

    it('opens one door per family of the active account, then « Sur le disque »', async () => {
        const host = render();
        // Before the disk's count: its line, empty, never « rien encore ».
        expect(texts(host, '.famille--disk .meta')).toEqual(['']);

        await diskCountLoaded();
        fixture.detectChanges();

        const doors = host.querySelectorAll<HTMLAnchorElement>('.famille');
        expect(
            Array.from(doors).map((door) => door.getAttribute('href'))
        ).toEqual([
            '/workspace/xtreams/acc-1/vod',
            '/workspace/xtreams/acc-1/series',
            '/workspace/xtreams/acc-1/live',
            '/workspace/downloads?view=disk',
        ]);
        expect(texts(host, '.famille__titre')).toEqual([
            'Films',
            'Séries',
            'Chaînes et guide',
            'Sur le disque',
        ]);
        expect(texts(host, '.famille .meta')).toEqual([
            'chez ton fournisseur',
            'chez ton fournisseur',
            'le direct et ce soir',
            'rien encore',
        ]);
    });

    it('keeps only the channels for an M3U list in the browser, and no door without an account', () => {
        activeProvider.set('playlists');
        runtime.supportsDownloads = false;
        let host = render();

        expect(
            Array.from(host.querySelectorAll('.famille')).map((door) =>
                door.getAttribute('href')
            )
        ).toEqual(['/workspace/playlists/acc-1/all']);

        fixture.destroy();
        activePlaylist.set(null);
        activeProvider.set(null);
        host = render();
        expect(host.querySelector('.portes')).toBeNull();
    });
});
