import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    PORTAL_PLAYER,
    PORTAL_SHEET_PREFETCH,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import { TrailerDialogService } from '@iptvnator/ui/components';
import { VodDetailsHeroPresenter } from './vod-details-hero.presenter';
import { provideSheetCountriesNotRead } from '../xtream-sheet-countries.testing';

/** The player « Reprendre » opens: MPV or VLC unless a case says embedded. */
const playerIsEmbedded = (embedded: () => boolean = () => false) => ({
    provide: PORTAL_PLAYER,
    useValue: { isEmbeddedPlayer: embedded },
});

describe('VodDetailsHeroPresenter', () => {
    it('re-words the hero labels after a runtime language switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Movie' } },
            XTREAM: { PLAY: 'Play' },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Фильм' } },
            XTREAM: { PLAY: 'Смотреть' },
        });
        translate.use('en');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);

        expect(presenter.kindLabel()).toBe('Movie · Portal');
        expect(presenter.primaryAction().label).toBe('Play');

        translate.use('ru');

        expect(presenter.kindLabel()).toBe('Фильм · Portal');
        expect(presenter.primaryAction().label).toBe('Смотреть');
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a poster of « Titres similaires » rested on, or pressed, asks
    // ahead for the film it opens; one from another portal asks nothing.
    it('asks ahead for the similar film a poster opens, never one of another portal', () => {
        const prefetch = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
            ],
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        presenter.bind({
            info: signal(null),
            similarItems: signal([
                {
                    id: 21,
                    categoryId: '3',
                    title: 'Zodiac',
                    posterUrl: null,
                    year: 2007,
                },
            ]),
            similarInPortals: signal([
                {
                    title: 'Se7en',
                    posterUrl: null,
                    year: 1995,
                    match: {
                        playlistId: 'p2',
                        xtreamId: 98,
                        playlistName: 'Other',
                    },
                },
            ]),
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);
        const [local, elsewhere] = presenter.similarRailItems();

        presenter.prefetchSimilarRailItem(local, true);
        presenter.prefetchSimilarRailItem(elsewhere, false);
        presenter.prefetchSimilarRailItem({ ...local, key: 'c404' }, true);

        expect(prefetch.mock.calls).toEqual([
            [{ kind: 'vod', id: 21, categoryId: '3' }, true],
        ]);
    });

    // D798 (21 Nov 2026): the closing country as the film's card writes it —
    // only where it tells two films of the account apart, then in full; and
    // never compared with another account's films.
    it("keeps the closing country only where the account's films need it", () => {
        const vodStreams = signal<readonly object[]>([
            { name: 'FR - Love Island (US) (2019)' },
            { name: 'FR - Love Island (GB) (2019)' },
            { name: 'FR - Wild Cards (CA) (2024)' },
        ]);
        const vodStreamsPlaylistId = signal<string | null>('p1');
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        vodStreams,
                        vodStreamsPlaylistId,
                    },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.use('fr');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);

        expect(presenter.heading('FR - Love Island (US) (2019)')).toEqual({
            title: 'Love Island (États-Unis) (2019)',
            language: 'FR',
        });
        expect(presenter.heading('FR - Wild Cards (CA) (2024)').title).toBe(
            'Wild Cards (2024)'
        );

        // The store still holds another account's films: as in the old app
        // while the list is not read, every closing country goes.
        vodStreamsPlaylistId.set('p0');
        expect(presenter.heading('FR - Love Island (US) (2019)').title).toBe(
            'Love Island (2019)'
        );
    });

    // D1202, the old sheet's `langueDuTitre(nom, catégorie)`
    // (MovieDetailPage.tsx:277): a film without a tag wears its category's.
    it("chips a film without a tag with its category's language", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        vodStreams: signal([]),
                        vodStreamsPlaylistId: signal('p1'),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        // Before the route binds: the title alone, as before.
        expect(presenter.heading('Les Boys').language).toBeNull();

        const categoryName = signal<string | null>('VOD | QC | Films');
        presenter.bind({
            info: signal(null),
            categoryName,
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);

        expect(presenter.heading('Les Boys')).toEqual({
            title: 'Les Boys',
            language: 'Québec',
        });
        // The title's own tag first.
        expect(presenter.heading('FR - Les Boys').language).toBe('FR');
        categoryName.set('VOD | Action');
        expect(presenter.heading('Les Boys').language).toBeNull();
    });

    // S2-16: « Reality » on a sheet of the French app (the exe, 23 Nov 2026).
    it('names the genres in the app language, and again after a switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        vodStreams: signal([]),
                        vodStreamsPlaylistId: signal('p1'),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.setTranslation('en', {});
        translate.use('fr');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const info = signal<Record<string, unknown> | null>({
            genre: 'Reality',
            tmdb_genres: [{ id: 10_764, name: 'Reality' }],
        });
        presenter.bind({
            info,
            categoryName: signal(null),
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);
        const labels = () => presenter.genreChips().map((chip) => chip.label);

        expect(labels()).toEqual(['Téléréalité']);
        expect(presenter.genreChips()[0].facet).toEqual({
            id: 10_764,
            name: 'Reality',
        });
        translate.use('en');
        expect(labels()).toEqual(['Reality']);

        info.set({ genre: 'Drama, Comedy / Drama' });
        expect(labels()).toEqual(['Drama', 'Comedy']);
        translate.use('fr');
        expect(labels()).toEqual(['Drame', 'Comédie']);
    });

    // The old sheet: `tmdb?.title ?? m.name` (MovieDetailPage.tsx:275); the
    // name as the title's hint (Hugo, 21 Nov 2026 at 23:00).
    it("titles an enriched film with TMDB's title, the provider's as the hint", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        vodStreams: signal([]),
                        vodStreamsPlaylistId: signal('p1'),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const info = signal<Record<string, unknown> | null>({
            name: 'FR - THE GODFATHER (1972)',
            releasedate: '1972-03-14',
        });
        presenter.bind({
            info,
            categoryName: signal(null),
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);

        // Before enrichment: the provider's name, no hint.
        expect(presenter.heading('FR - THE GODFATHER (1972)')).toEqual({
            title: 'THE GODFATHER',
            language: 'FR',
        });
        info.set({
            name: 'FR - THE GODFATHER (1972)',
            releasedate: '1972-03-14',
            tmdb_title: 'Le Parrain',
        });
        expect(presenter.heading('FR - THE GODFATHER (1972)')).toEqual({
            title: 'Le Parrain',
            language: 'FR',
            providerTitle: 'THE GODFATHER',
        });
    });

    // Seen in the exe on 23 Nov 2026: the card « Avengers Endgame Encore
    // (2026) », its sheet « Avengers Endgame Encore 2026 (1970) ».
    it("heads the sheet with the list's name when the detail's states another year", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        vodStreams: signal([]),
                        vodStreamsPlaylistId: signal('p1'),
                    },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        presenter.bind({
            info: signal({ name: 'Avengers Endgame Encore 2026 (1970)' }),
            categoryName: signal(null),
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);

        expect(
            presenter.heading(
                'Avengers Endgame Encore 2026 (1970)',
                'FR - Avengers Endgame Encore (2026)'
            )
        ).toEqual({ title: 'Avengers Endgame Encore (2026)', language: 'FR' });
        // Same year on both sides: the detail's name, as before.
        expect(
            presenter.heading('Movie (2015)', 'FR - Movie (2015)').title
        ).toBe('Movie (2015)');
        // H26 4-1: Hugo's provider names the detail without the list's tag;
        // with no category read (a sheet opened from the home page), the
        // « FR » chip still comes from the list's name, from the first frame.
        expect(
            presenter.heading('Un bon avocat', 'FR - Un bon avocat (2026)')
        ).toEqual({ title: 'Un bon avocat', language: 'FR' });
    });

    // #16, seen in the exe on 20 Nov 2026: « Italy » in the French app.
    it('names the countries in the app language, and again after a switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.setTranslation('en', {});
        translate.use('fr');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const info = signal({
            name: 'La Dolce Vita',
            tmdb_countries: [{ code: 'IT', name: 'Italy' }],
        } as never);
        presenter.bind({
            info,
            position: signal(null),
            hasPlaybackPosition: signal(false),
            isOfflinePrimary: signal(false),
            externalLabel: signal(null),
            externalIcon: signal('play_arrow'),
            externalState: signal('idle' as never),
            formatPosition: () => '',
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });
        const labels = () => presenter.countryChips().map((chip) => chip.label);

        expect(labels()).toEqual(['Italie']);

        translate.use('en');
        expect(labels()).toEqual(['Italy']);

        info.set({ name: 'Metropolis', country: 'Germany' } as never);
        translate.use('fr');
        expect(labels()).toEqual(['Allemagne']);
    });

    it('words the chips as the old sheet did: « ★ 8.2 », « 1 h 54 »', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: {
                DETAIL: {
                    DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
                    DURATION_MINUTES: '{{minutes}} min',
                },
            },
        });
        translate.use('fr');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const info = signal({
            name: 'Black Harbor',
            duration_secs: 6840,
            rating_imdb: '8.2',
        } as never);
        presenter.bind({
            info,
            position: signal(null),
            hasPlaybackPosition: signal(false),
            isOfflinePrimary: signal(false),
            externalLabel: signal(null),
            externalIcon: signal('play_arrow'),
            externalState: signal('idle' as never),
            formatPosition: () => '',
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        expect(presenter.durationChip()).toBe('1 h 54');
        expect(presenter.ratingChip()).toBe('8.2');
        expect(presenter.fileExtensionChip('mkv')).toBe('.mkv');

        info.set({ name: 'Short', duration: '45 min' } as never);
        expect(presenter.durationChip()).toBe('45 min');
        expect(presenter.ratingChip()).toBeNull();

        // S1-11, Hugo's provider read in the exe on 25 Nov 2026: its detail
        // gives `rating` (« 7.3 ») and no `rating_imdb`. The chip went blank
        // when the detail came, and for good where TMDB knows no match; the
        // old sheet showed the provider's (MovieDetailPage.tsx:266).
        info.set({ name: 'Heart of the Beast', rating: '7.3' } as never);
        expect(presenter.ratingChip()).toBe('7.3');
        info.set({ name: 'Noir', rating_imdb: '', rating: 6.6 } as never);
        expect(presenter.ratingChip()).toBe('6.6');
        // After TMDB's merge, rating_imdb holds what IPTVnator chose: as before.
        info.set({ name: 'Merged', rating_imdb: '7.7', rating: 7.7 } as never);
        expect(presenter.ratingChip()).toBe('7.7');
        info.set({ name: 'Zero', rating_imdb: '0', rating: '0' } as never);
        expect(presenter.ratingChip()).toBeNull();

        // Hugo's provider, read by the app on 22 Nov 2026: the seconds as
        // text, and a film's minutes sent as its seconds.
        info.set({
            name: 'Bury the Devil',
            duration_secs: '5040',
            duration: '01:24:00',
        } as never);
        expect(presenter.durationChip()).toBe('1 h 24');
        info.set({
            name: 'Un bon avocat (2026)',
            duration_secs: '121',
            duration: '02:01:00',
            episode_run_time: 121,
        } as never);
        expect(presenter.durationChip()).toBe('2 h 01');
    });

    // The old sheet's button reads « Lire » alone (fiche-film.md:82): the
    // duration is already the « 1 h 54 » chip. A resume keeps IPTVnator's
    // time left under « Continue ».
    it('says « Play » alone for a fresh play, and keeps the time left on a resume', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            XTREAM: { PLAY: 'Play' },
            WORKSPACE: { DASHBOARD: { HERO_CONTINUE: 'Continue' } },
        });
        translate.use('en');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const hasPlaybackPosition = signal(false);
        const position = signal<never | null>(null);
        presenter.bind({
            info: signal({
                name: 'Black Harbor',
                duration_secs: 6840,
            } as never),
            position,
            hasPlaybackPosition,
            isOfflinePrimary: signal(false),
            externalLabel: signal(null),
            externalIcon: signal('play_arrow'),
            externalState: signal('idle' as never),
            formatPosition: () => '0:10:00',
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        expect(presenter.primaryAction()).toEqual(
            expect.objectContaining({ label: 'Play', meta: null })
        );

        position.set({
            contentXtreamId: 1,
            contentType: 'vod',
            positionSeconds: 600,
            durationSeconds: 6840,
        } as never);
        hasPlaybackPosition.set(true);
        const resume = presenter.primaryAction();
        expect(resume.label).toBe('Continue');
        expect(resume.meta).toBeTruthy();
    });

    // 4.3 (fiche-film.md:411-412, MovieDetailPage.tsx:511-515): the old
    // « Reprendre » said where it resumes, in the duration chip's words, and
    // how to start over. With MPV or VLC the restart is « ⋯ » › « Recommencer »
    // (`vod-details-menu.service.ts`); S1-5 (C143 a): an embedded player
    // offers it itself after the resume, and the hint says so.
    it('hints where « Reprendre » resumes and how to start over, per player; « Lire » has no hint', () => {
        const embedded = signal(false);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                playerIsEmbedded(() => embedded()),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            XTREAM: {
                PLAY: 'Lire',
                RESUME_TOOLTIP:
                    'Reprend à {{time}} — pour repartir du début : « ⋯ », puis « Recommencer »',
                RESUME_TOOLTIP_INLINE:
                    'Reprend à {{time}} — le lecteur propose aussi de repartir du début',
            },
            WORKSPACE: { DASHBOARD: { HERO_CONTINUE: 'Reprendre' } },
            PORTALS: {
                DETAIL: {
                    DURATION_MINUTES: '{{minutes}} min',
                    DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
                },
            },
        });
        translate.use('fr');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const hasPlaybackPosition = signal(false);
        const position = signal<never | null>(null);
        presenter.bind({
            info: signal({
                name: 'Black Harbor',
                duration_secs: 6840,
            } as never),
            position,
            hasPlaybackPosition,
            isOfflinePrimary: signal(false),
            externalLabel: signal(null),
            externalIcon: signal('play_arrow'),
            externalState: signal('idle' as never),
            formatPosition: () => '01:02:15',
            similarItems: signal([]),
            similarInPortals: signal([]),
            openSimilar: jest.fn(),
            openSimilarInPortals: jest.fn(),
        });

        expect(presenter.primaryAction().tooltip).toBeNull();

        const at = (positionSeconds: number) =>
            ({
                contentXtreamId: 1,
                contentType: 'vod',
                positionSeconds,
                durationSeconds: 6840,
            }) as never;
        position.set(at(3735));
        hasPlaybackPosition.set(true);
        expect(presenter.primaryAction().tooltip).toBe(
            'Reprend à 1 h 02 — pour repartir du début : « ⋯ », puis « Recommencer »'
        );
        position.set(at(600));
        expect(presenter.primaryAction().tooltip).toBe(
            'Reprend à 10 min — pour repartir du début : « ⋯ », puis « Recommencer »'
        );

        // Settings › an embedded player: the hint follows without a reload.
        embedded.set(true);
        expect(presenter.primaryAction().tooltip).toBe(
            'Reprend à 10 min — le lecteur propose aussi de repartir du début'
        );
        position.set(at(3735));
        expect(presenter.primaryAction().tooltip).toBe(
            'Reprend à 1 h 02 — le lecteur propose aussi de repartir du début'
        );
        embedded.set(false);
        expect(presenter.primaryAction().tooltip).toBe(
            'Reprend à 1 h 02 — pour repartir du début : « ⋯ », puis « Recommencer »'
        );
    });

    // Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si
    // chaque option fait vraiment le truc demande »): Settings ▸ « Lire les
    // bandes-annonces en fond des détails » is the only thing that puts the
    // trailer behind the hero; the Trailer button keeps it either way.
    it('plays the trailer behind the hero only while its setting is on', () => {
        const backdrop = signal<boolean | undefined>(undefined);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                provideSheetCountriesNotRead(),
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                {
                    provide: SettingsStore,
                    useValue: { detailTrailerBackdrop: backdrop },
                },
                playerIsEmbedded(),
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        presenter.bind({
            info: signal({
                name: 'Le Prénom',
                youtube_trailer: 'dQw4w9WgXcQ',
            } as never),
            position: signal(null),
            hasPlaybackPosition: signal(false),
            isOfflinePrimary: signal(false),
            externalLabel: signal(null),
            externalIcon: signal('play_arrow'),
            externalState: signal('idle' as never),
            formatPosition: () => '',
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
    });
});
