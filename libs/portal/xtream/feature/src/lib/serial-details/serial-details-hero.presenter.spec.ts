import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    SettingsStore,
    type CrossPortalSimilarItem,
} from '@iptvnator/services';
import { TrailerDialogService } from '@iptvnator/ui/components';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { SerialDetailsHeroPresenter } from './serial-details-hero.presenter';
import { provideSheetCountriesNotRead } from '../xtream-sheet-countries.testing';

describe('SerialDetailsHeroPresenter', () => {
    // Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si
    // chaque option fait vraiment le truc demande »): Settings ▸ « Lire les
    // bandes-annonces en fond des détails » is the only thing that puts the
    // series trailer behind the hero; the Trailer button keeps it either way.
    it('plays the series trailer behind the hero only while its setting is on', () => {
        const backdrop = signal<boolean | undefined>(undefined);
        const dialog = { show: jest.fn(), prepare: jest.fn() };
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { detailTrailerBackdrop: backdrop },
                },
                {
                    provide: TrailerDialogService,
                    useValue: dialog,
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const kaamelott = (youtube_trailer: string) =>
            ({
                series_id: 7,
                info: {
                    name: 'Kaamelott',
                    releaseDate: '2005-01-03',
                    youtube_trailer,
                },
                episodes: {},
            }) as unknown as XtreamSerieDetailsView;
        const selectedItem = signal(kaamelott('dQw4w9WgXcQ'));
        presenter.bind({
            selectedItem,
            quickStart: signal(null),
            yearLabel: () => '2005',
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });
        const trailer = presenter.trailerEmbedUrl();
        expect(trailer).toContain('dQw4w9WgXcQ');

        // Off by default (unset), and off when unticked.
        expect(presenter.trailerBackdropUrl()).toBeNull();
        backdrop.set(false);
        expect(presenter.trailerBackdropUrl()).toBeNull();

        backdrop.set(true);
        expect(presenter.trailerBackdropUrl()).toBe(trailer);

        backdrop.set(false);
        expect(presenter.trailerBackdropUrl()).toBeNull();
        expect(presenter.trailerEmbedUrl()).toBe(trailer);

        // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026): the trailer made
        // ready is the one the button opens. 3.57: the button works with a
        // trailer, and without one.
        presenter.prepareTrailer();
        presenter.openTrailer();
        const said = { title: 'Kaamelott', year: '2005' };
        const asked = [{ embedUrl: trailer, ...said }];
        expect(dialog.prepare.mock.calls).toEqual([asked]);
        selectedItem.set(kaamelott(''));
        presenter.openTrailer();
        expect(dialog.show.mock.calls).toEqual([
            asked,
            [{ embedUrl: null, ...said }],
        ]);
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a poster of « Séries similaires » rested on, or pressed, asks
    // ahead for the series it opens; one from another portal asks nothing.
    it('asks ahead for the similar series a poster opens, never one of another portal', () => {
        const prefetch = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        presenter.bind({
            selectedItem: signal(null),
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([
                {
                    id: 12,
                    categoryId: '4',
                    title: 'Dark',
                    posterUrl: null,
                    year: 2017,
                },
            ]),
            similarInPortals: signal([
                {
                    title: '1899',
                    posterUrl: null,
                    year: 2022,
                    match: {
                        playlistId: 'p2',
                        xtreamId: 99,
                        playlistName: 'Other',
                    },
                } as unknown as CrossPortalSimilarItem,
            ]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });
        const [local, elsewhere] = presenter.similarRailItems();

        presenter.prefetchSimilarRailItem(local, false);
        presenter.prefetchSimilarRailItem(elsewhere, true);
        presenter.prefetchSimilarRailItem({ ...local, key: 'c404' }, true);

        expect(prefetch.mock.calls).toEqual([
            [{ kind: 'series', id: 12, categoryId: '4' }, false],
        ]);
    });

    // The old Aurora's series sheet (notes/ecrans-ancien/fiche-serie.md, § 0):
    // « ★ 8.5 » with one decimal like a movie's sheet, then « 3 saison(s) »,
    // absent while the episodes are on their way.
    it('words the rating and the season count of the old sheet', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const item = signal({
            series_id: 7,
            info: { name: 'Skyline Sentinels', rating: '8.456' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        presenter.bind({
            selectedItem: item,
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        expect(presenter.ratingChip()).toBe('8.5');
        expect(presenter.seasonCount()).toBeNull();

        item.set({
            series_id: 7,
            info: { name: 'Skyline Sentinels', rating: '0' },
            episodes: { '1': [{}], '2': [{}, {}], '3': [{}] },
        } as unknown as XtreamSerieDetailsView);
        expect(presenter.ratingChip()).toBeNull();
        expect(presenter.seasonCount()).toBe(3);
    });

    // Seen while checking TESTS.md (20 Nov 2026 at 12:09): a provider sends
    // `episode_run_time: "0"` for « Melania Rea », and the sheet wrote
    // « 0 min/ép. » although its episodes last 40 and 44 min. A run time is
    // a number of minutes above zero, or no chip at all.
    it('shows a run time per episode only when the provider gives one', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const item = signal({
            series_id: 7,
            info: { name: 'Melania Rea', episode_run_time: '0' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        presenter.bind({
            selectedItem: item,
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });
        const withRunTime = (value: unknown) =>
            item.set({
                series_id: 7,
                info: { name: 'Melania Rea', episode_run_time: value },
                episodes: {},
            } as unknown as XtreamSerieDetailsView);

        expect(presenter.episodeRunTime()).toBeNull();
        for (const empty of [0, '', 'N/A', '-5', null, undefined]) {
            withRunTime(empty);
            expect(presenter.episodeRunTime()).toBeNull();
        }
        withRunTime('44');
        expect(presenter.episodeRunTime()).toBe(44);
        withRunTime(60);
        expect(presenter.episodeRunTime()).toBe(60);
    });

    // Seen while checking TESTS.md (20 Nov 2026 at 12:09): the head read
    // « FR - Melania Rea (2026) (IT) (2026) ». As on a movie's sheet, the
    // provider's own tag of that same year goes; the « (2026) » beside the
    // title stays.
    it('shows the release year once, beside the title', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const item = signal({
            series_id: 7,
            info: {
                name: 'FR - Melania Rea (2026) (IT)',
                releaseDate: '2026-03-02',
            },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        presenter.bind({
            selectedItem: item,
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        // The old sheet: no « FR - » in the title, the language in a chip
        // (21 Nov 2026); no account's series read here, so its « (IT) » goes
        // too, as in the old app (D798).
        expect(presenter.hero.title()).toBe('Melania Rea');
        expect(presenter.languageChip()).toBe('FR');
        expect(presenter.hero.year()).toBe('2026');

        // No release date: no year beside the title, so the name keeps its own.
        item.set({
            series_id: 7,
            info: { name: 'FR - Melania Rea (2026) (IT)' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        expect(presenter.hero.title()).toBe('Melania Rea (2026)');
        expect(presenter.hero.year()).toBeNull();

        // No language tag: no chip.
        item.set({
            series_id: 7,
            info: { name: 'Kaamelott' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        expect(presenter.hero.title()).toBe('Kaamelott');
        expect(presenter.languageChip()).toBeNull();
    });

    // D1202, the old sheet's `langueDuTitre(nom, catégorie)`
    // (SeriesDetailPage.tsx:378): a series without a tag wears its category's.
    it("chips a series without a tag with its category's language", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const item = signal({
            series_id: 7,
            info: { name: 'Les Invincibles' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        const categoryName = signal<string | null>('SÉRIES | QC');
        presenter.bind({
            selectedItem: item,
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
            categoryName,
        });

        expect(presenter.hero.title()).toBe('Les Invincibles');
        expect(presenter.languageChip()).toBe('Québec');

        // The title's own tag first.
        item.set({
            series_id: 7,
            info: { name: 'FR - Les Invincibles' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        expect(presenter.languageChip()).toBe('FR');

        // A category that names no language, or none known: no chip.
        item.set({
            series_id: 7,
            info: { name: 'Les Invincibles' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        categoryName.set('SÉRIES | Comédie');
        expect(presenter.languageChip()).toBeNull();
        categoryName.set(null);
        expect(presenter.languageChip()).toBeNull();
    });

    // The old series sheet: `tmdb?.title ?? series.name`
    // (SeriesDetailPage.tsx:729); the name as the title's hint (Hugo, 21 Nov
    // 2026 at 23:00).
    it("titles an enriched series with TMDB's name, the provider's as the hint", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams: signal([]),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        const item = signal({
            series_id: 7,
            info: {
                name: 'FR - LA CASA DE PAPEL (2017)',
                releaseDate: '2017-05-02',
            },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        presenter.bind({
            selectedItem: item,
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
            categoryName: signal(null),
        });
        // Before enrichment: the provider's name, no hint.
        expect(presenter.hero.title()).toBe('LA CASA DE PAPEL');
        expect(presenter.titleHint()).toBeNull();

        item.set({
            series_id: 7,
            info: {
                name: 'FR - LA CASA DE PAPEL (2017)',
                releaseDate: '2017-05-02',
                tmdb_title: 'La Casa de Papel',
            },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        // Same words, another case: no hint.
        expect(presenter.hero.title()).toBe('La Casa de Papel');
        expect(presenter.titleHint()).toBeNull();
        expect(presenter.languageChip()).toBe('FR');

        item.set({
            series_id: 7,
            info: {
                name: 'FR - MONEY HEIST (2017)',
                releaseDate: '2017-05-02',
                tmdb_title: 'La Casa de Papel',
            },
            episodes: {},
        } as unknown as XtreamSerieDetailsView);
        expect(presenter.hero.title()).toBe('La Casa de Papel');
        expect(presenter.titleHint()).toBe('MONEY HEIST');
    });

    // D798 (21 Nov 2026): the closing country as the series' card writes it —
    // only where it tells two series of the account apart, then in full.
    it("keeps the closing country only where the account's series need it", () => {
        const serialStreams = signal<readonly object[]>([
            { name: 'FR - Melania Rea (2026) (IT)' },
        ]);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ name: 'Portal' }),
                        serialStreams,
                    },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.use('fr');
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        presenter.bind({
            selectedItem: signal({
                series_id: 7,
                info: {
                    name: 'FR - Melania Rea (2026) (IT)',
                    releaseDate: '2026-03-02',
                },
                episodes: {},
            } as unknown as XtreamSerieDetailsView),
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        expect(presenter.hero.title()).toBe('Melania Rea');
        expect(presenter.languageChip()).toBe('FR');

        serialStreams.set([
            { name: 'FR - Melania Rea (2026) (IT)' },
            { name: 'FR - Melania Rea (2026) (ES)' },
        ]);
        expect(presenter.hero.title()).toBe('Melania Rea (Italie)');
    });
});
