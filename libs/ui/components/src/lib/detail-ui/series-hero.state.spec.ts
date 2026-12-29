import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
} from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { injectTranslationTick } from '@iptvnator/services';
import type {
    TmdbCountryFacet,
    TmdbGenreFacet,
} from '@iptvnator/shared/interfaces';
import {
    buildSeasonWatchedAction,
    buildSeriesDownloadSections,
    buildSeriesMenuSections,
    createSeriesHeroState,
    SERIES_MENU_ACTION,
    type SeriesHeroQuickStart,
} from './series-hero.state';

const BASE = {
    seriesMenuVisible: true,
    seriesFullyWatched: false,
    seriesEligibleCount: 3,
    seriesCountKnown: true,
    seriesActionDisabled: false,
    hasProgress: true,
    playbackActive: false,
    watchBatchRunning: false,
    sourcesCount: 0,
    copyUrlEpisodeCode: null,
    downloadVisible: false,
    downloadCount: 0,
    downloadDisabled: false,
    downloadBusy: false,
    categoryName: null,
    inContinueWatching: false,
};

function row(input: Partial<typeof BASE>, id: string) {
    return buildSeriesMenuSections({ ...BASE, ...input })
        .flatMap((section) => section.items)
        .find((item) => item.id === id);
}

function resetRow(input: Partial<typeof BASE>) {
    return row(input, SERIES_MENU_ACTION.ResetProgress);
}

describe('buildSeriesMenuSections', () => {
    it('offers the progress reset while nothing plays', () => {
        expect(resetRow({})?.disabled).toBeFalsy();
    });

    it('disables the progress reset while an episode plays', () => {
        // The running player would write the position right back.
        expect(resetRow({ playbackActive: true })?.disabled).toBe(true);
        // Independent of the bulk watched action's own state.
        expect(resetRow({ seriesActionDisabled: true })?.disabled).toBeFalsy();
    });

    it('disables the progress reset while a watched batch persists', () => {
        // The hosts refuse the reset request meanwhile; an enabled row
        // would close the menu and do nothing.
        expect(resetRow({ watchBatchRunning: true })?.disabled).toBe(true);
    });

    it('hides the reset once every episode is watched', () => {
        expect(resetRow({ seriesFullyWatched: true })).toBeUndefined();
    });

    it('never offers an external player, beside the rows that stay (3R-LECTEURS-HTML5-SEUL-F5)', () => {
        const ids = buildSeriesMenuSections({
            ...BASE,
            sourcesCount: 3,
            copyUrlEpisodeCode: 'S01E01',
        })
            .flatMap((section) => section.items)
            .map((item) => item.id);
        expect(ids).not.toContain('external-player');
        // The two rows the old one sat between are still offered.
        expect(ids).toContain(SERIES_MENU_ACTION.Sources);
        expect(ids).toContain(SERIES_MENU_ACTION.CopyUrl);
    });

    // 3R-LECTEURS-P18F-2-3: the action itself is gone from the menu's ids, so
    // no page can build an « external player » row again.
    it('has no external-player action left among the series menu ids (3R-LECTEURS-P18F-2-3)', () => {
        expect(Object.values(SERIES_MENU_ACTION)).not.toContain(
            'external-player'
        );
    });

    it('leaves the season’s watched toggle to its own button (H26 4-5)', () => {
        // « ✓ Saison vue » sits beside « ⋯ »; the whole series stays in it.
        expect(row({}, SERIES_MENU_ACTION.SeasonWatched)).toBeUndefined();
        expect(row({}, SERIES_MENU_ACTION.SeriesWatched)?.testId).toBe(
            'toggle-series-watched'
        );
    });
});

describe('buildSeasonWatchedAction (H26 4-5)', () => {
    const SEASON = {
        seasonWatchVisible: true,
        seasonFullyWatched: false,
        seasonEligibleCount: 8,
        seasonActionDisabled: false,
    };

    it('marks the season, naming how many episodes', () => {
        expect(buildSeasonWatchedAction(SEASON)).toEqual({
            id: SERIES_MENU_ACTION.SeasonWatched,
            active: false,
            disabled: false,
            hintKey: 'XTREAM.MARK_SEASON_WATCHED',
            hintParams: { count: 8 },
        });
    });

    it('is on, and unmarks, once the season is watched', () => {
        const action = buildSeasonWatchedAction({
            ...SEASON,
            seasonFullyWatched: true,
        });
        expect(action?.active).toBe(true);
        expect(action?.hintKey).toBe('XTREAM.MARK_SEASON_UNWATCHED');
    });

    it('holds while its host refuses it', () => {
        expect(
            buildSeasonWatchedAction({ ...SEASON, seasonActionDisabled: true })
                ?.disabled
        ).toBe(true);
    });

    it('is not there where the provider’s seasons cannot be marked', () => {
        expect(
            buildSeasonWatchedAction({ ...SEASON, seasonWatchVisible: false })
        ).toBeNull();
    });
});

describe('buildSeriesDownloadSections', () => {
    const DOWNLOAD = {
        downloadVisible: true,
        downloadCount: 6,
        downloadDisabled: false,
        downloadBusy: false,
    };

    it('words the old « Télécharger ▾ » list: the whole season and its count', () => {
        expect(buildSeriesDownloadSections(DOWNLOAD)).toEqual([
            {
                items: [
                    {
                        id: SERIES_MENU_ACTION.DownloadSeason,
                        labelKey: 'DOWNLOADS.WHOLE_SEASON',
                        labelParams: { count: 6 },
                        icon: 'download',
                        disabled: false,
                        testId: 'download-season',
                    },
                ],
            },
        ]);
    });

    it('says the queue is filling, and greys out as the old row did', () => {
        const [busy] = buildSeriesDownloadSections({
            ...DOWNLOAD,
            downloadBusy: true,
            downloadDisabled: true,
        });
        expect(busy.items[0].labelKey).toBe('DOWNLOADS.ADDING_TO_QUEUE');
        expect(busy.items[0].disabled).toBe(true);
    });

    // Ideas 133 and 141: what each row weighs, and the series under it.
    describe('with the whole series', () => {
        const SERIES = {
            count: 62,
            size: 'about 70 GB' as string | null,
            disabled: false,
            busy: false,
        };
        const rows = (
            state: Partial<typeof DOWNLOAD> = {},
            series: Partial<typeof SERIES> = {}
        ) =>
            buildSeriesDownloadSections({
                ...DOWNLOAD,
                ...state,
                downloadSize: 'about 12 GB',
                series: { ...SERIES, ...series },
            })[0].items;
        const said = (items: ReturnType<typeof rows>) =>
            items.map(({ labelKey, hint }) => [labelKey, hint]);

        it('lists it under the season, each with its size', () => {
            expect(said(rows())).toEqual([
                ['DOWNLOADS.WHOLE_SEASON', 'about 12 GB'],
                ['DOWNLOADS.WHOLE_SERIES', 'about 70 GB'],
            ]);
            expect(rows()[1]).toMatchObject({
                id: SERIES_MENU_ACTION.DownloadSeries,
                labelParams: { count: 62 },
                disabled: false,
                testId: 'download-series',
            });
            expect(rows({}, { size: null })[1].hint).toBeUndefined();
        });

        it('says the queue is filling on the row pressed only', () => {
            const busy = { downloadBusy: true, downloadDisabled: true };
            expect(said(rows(busy, { disabled: true }))).toEqual([
                ['DOWNLOADS.ADDING_TO_QUEUE', undefined],
                ['DOWNLOADS.WHOLE_SERIES', 'about 70 GB'],
            ]);
            expect(said(rows(busy, { disabled: true, busy: true }))).toEqual([
                ['DOWNLOADS.WHOLE_SEASON', 'about 12 GB'],
                ['DOWNLOADS.ADDING_TO_QUEUE', undefined],
            ]);
        });
    });
});

// C262 (Hugo, 1 Dec 2026, 03:36-03:41): « Retélécharger » and « Supprimer
// du disque » for the selected season's episodes on the disk.
describe('buildSeriesDownloadSections — the season on the disk (C262)', () => {
    const DOWNLOAD = {
        downloadVisible: true,
        downloadCount: 0,
        // Every episode is on the disk: nothing left to queue.
        downloadDisabled: true,
        downloadBusy: false,
        diskCount: 5,
        diskBusy: false,
    };

    it('adds a second group, its rows naming how many episodes', () => {
        const sections = buildSeriesDownloadSections(DOWNLOAD);
        // The season's own row stays first, as before.
        expect(sections).toHaveLength(2);
        expect(sections[0].items.map((item) => item.id)).toEqual([
            SERIES_MENU_ACTION.DownloadSeason,
        ]);
        expect(sections[1]).toEqual({
            items: [
                {
                    id: SERIES_MENU_ACTION.SeasonRedownload,
                    labelKey: 'PORTALS.DETAIL.DISK.SEASON_REDOWNLOAD',
                    labelParams: { count: 5 },
                    icon: 'refresh',
                    tooltipKey: 'PORTALS.DETAIL.DISK.SEASON_REDOWNLOAD_HINT',
                    disabled: false,
                    testId: 'season-redownload',
                },
                {
                    id: SERIES_MENU_ACTION.SeasonRemoveFromDisk,
                    labelKey: 'PORTALS.DETAIL.DISK.SEASON_REMOVE',
                    labelParams: { count: 5 },
                    icon: 'delete_outline',
                    tone: 'danger',
                    disabled: false,
                    testId: 'season-remove-from-disk',
                },
            ],
        });
    });

    it('keeps the list when every episode is on the disk', () => {
        // « Télécharger la saison » greyed, the disk rows still there: the
        // « Télécharger ▾ » button does not go away.
        const [season] = buildSeriesDownloadSections(DOWNLOAD);
        expect(season.items[0].disabled).toBe(true);
    });

    it('has no second group without an episode on the disk', () => {
        expect(
            buildSeriesDownloadSections({ ...DOWNLOAD, diskCount: 0 })
        ).toHaveLength(1);
        // A host that gives no disk count, as before C262.
        expect(
            buildSeriesDownloadSections({
                downloadVisible: true,
                downloadCount: 0,
                downloadDisabled: true,
                downloadBusy: false,
            })
        ).toHaveLength(1);
    });

    it.each<[string, Partial<typeof DOWNLOAD>]>([
        ['a disk action runs', { diskBusy: true }],
        ['the season is being queued', { downloadBusy: true }],
    ])('greys both rows while %s', (_what, state) => {
        const [, disk] = buildSeriesDownloadSections({ ...DOWNLOAD, ...state });
        expect(disk.items.map((item) => item.disabled)).toEqual([true, true]);
    });

    it.each<[string, Partial<typeof DOWNLOAD>]>([
        ['files on the disk', {}],
        [
            'episodes left to queue',
            { downloadCount: 6, downloadDisabled: false, diskCount: 0 },
        ],
    ])('offers nothing where downloads are not shown, %s', (_what, state) => {
        expect(
            buildSeriesDownloadSections({
                ...DOWNLOAD,
                ...state,
                downloadVisible: false,
            })
        ).toEqual([]);
    });
});

const EN = {
    WORKSPACE: { DASHBOARD: { TYPE_SERIES: 'Series' } },
    XTREAM: { PLAY: 'Play' },
};

const PLAY_FIRST: SeriesHeroQuickStart = {
    labelKey: 'XTREAM.PLAY',
    episodeLabel: 'S01E01',
    icon: 'play_arrow',
    disabled: false,
    kind: null,
    position: null,
    episodeCode: 'S01E01',
};

function createHero(
    loader: TranslateLoader,
    defaultLanguage?: string,
    quickStart = signal<SeriesHeroQuickStart | null>(PLAY_FIRST),
    countries: {
        tmdb?: WritableSignal<readonly TmdbCountryFacet[] | undefined>;
        provider?: WritableSignal<string | undefined>;
        tmdbGenres?: WritableSignal<readonly TmdbGenreFacet[] | undefined>;
        genre?: WritableSignal<string | undefined>;
    } = {}
) {
    TestBed.configureTestingModule({
        imports: [
            TranslateModule.forRoot({
                defaultLanguage,
                loader: { provide: TranslateLoader, useValue: loader },
            }),
        ],
    });
    const translate = TestBed.inject(TranslateService);
    const language = TestBed.runInInjectionContext(() =>
        injectTranslationTick()
    );
    const hero = createSeriesHeroState({
        title: signal('Show'),
        sourceLabel: signal('Portal'),
        status: signal(null),
        year: signal(null),
        tmdbGenres: countries.tmdbGenres ?? signal(undefined),
        genre: countries.genre ?? signal(undefined),
        tmdbCountries: countries.tmdb ?? signal(undefined),
        country: countries.provider,
        tmdbCast: signal(undefined),
        cast: signal(undefined),
        tmdbDirectors: signal(undefined),
        director: signal(undefined),
        quickStart,
        translate,
        language,
    });
    return { translate, hero };
}

describe('createSeriesHeroState', () => {
    it('re-words its labels after a runtime language switch', () => {
        const { translate, hero } = createHero({
            getTranslation: () => of({}),
        });
        translate.setTranslation('en', EN);
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_SERIES: 'Сериал' } },
            XTREAM: { PLAY: 'Смотреть' },
        });
        translate.use('en');

        expect(hero.kindLabel()).toBe('Series · Portal');
        expect(hero.primaryAction()?.label).toBe('Play');

        translate.use('ru');

        expect(hero.kindLabel()).toBe('Сериал · Portal');
        expect(hero.primaryAction()?.label).toBe('Смотреть');
    });

    // #16, seen in the exe on 20 Nov 2026: « Italy » on Melania Rea's sheet
    // in the French app (TMDB's names are English).
    it('names the countries in the app language, and again after a switch', () => {
        const tmdb = signal<readonly TmdbCountryFacet[] | undefined>([
            { code: 'IT', name: 'Italy' },
        ]);
        const provider = signal<string | undefined>('Germany');
        const { translate, hero } = createHero(
            { getTranslation: () => of({}) },
            undefined,
            undefined,
            { tmdb, provider }
        );
        const labels = () => hero.countryChips().map((chip) => chip.label);

        translate.use('fr');
        expect(labels()).toEqual(['Italie']);

        translate.use('en');
        expect(labels()).toEqual(['Italy']);

        tmdb.set(undefined);
        expect(labels()).toEqual(['Germany']);

        translate.use('fr');
        expect(labels()).toEqual(['Allemagne']);
    });

    // S2-16, seen in the exe on 23 Nov 2026: « Reality » on a series' sheet
    // in the French app (TMDB leaves it in English; providers write theirs).
    it('names the genres in the app language, and again after a switch', () => {
        const tmdbGenres = signal<readonly TmdbGenreFacet[] | undefined>([
            { id: 10_764, name: 'Reality' },
            { id: 99, name: 'Documentaire' },
        ]);
        const genre = signal<string | undefined>('Drama, Kids / Drama');
        const { translate, hero } = createHero(
            { getTranslation: () => of({}) },
            undefined,
            undefined,
            { tmdbGenres, genre }
        );
        const labels = () => hero.genreChips().map((chip) => chip.label);

        translate.use('fr');
        expect(labels()).toEqual(['Téléréalité', 'Documentaire']);
        expect(hero.genreChips()[0].facet).toEqual({
            id: 10_764,
            name: 'Reality',
        });

        translate.use('en');
        expect(labels()).toEqual(['Reality', 'Documentaire']);

        tmdbGenres.set(undefined);
        expect(labels()).toEqual(['Drama', 'Kids']);

        translate.use('fr');
        expect(labels()).toEqual(['Drame', 'Enfants']);
    });

    it('replaces raw keys once a start-up dictionary lands without use()', () => {
        // No saved language: the app never calls use(), so the default
        // language's dictionary arriving is the only event.
        const dictionary = new Subject<Record<string, unknown>>();
        const { hero } = createHero(
            {
                getTranslation: (): Observable<Record<string, unknown>> =>
                    dictionary,
            },
            'en'
        );

        expect(hero.kindLabel()).toBe(
            'WORKSPACE.DASHBOARD.TYPE_SERIES · Portal'
        );

        dictionary.next(EN);
        dictionary.complete();

        expect(hero.kindLabel()).toBe('Series · Portal');
        expect(hero.primaryAction()?.label).toBe('Play');
    });

    it('words the old one-line button under the seasons', () => {
        // « Reprendre E04 » on the old sheet: one line, here naming the
        // season too; the episode's title moves to the tooltip.
        const quickStart = signal<SeriesHeroQuickStart | null>({
            ...PLAY_FIRST,
            kind: 'play-first',
            episodeLabel: 'S01E01 · The Dawn Shift',
        });
        const { translate, hero } = createHero(
            { getTranslation: () => of({}) },
            undefined,
            quickStart
        );
        translate.setTranslation('fr', {
            PORTALS: {
                DETAIL: {
                    PLAY_EPISODE_CODE: 'Lire {{code}}',
                    RESUME_EPISODE_CODE: 'Reprendre {{code}}',
                },
            },
            XTREAM: { SERIES_WATCHED: 'Série vue' },
        });
        translate.use('fr');

        expect(hero.primaryActionLine()).toEqual({
            label: 'Lire S01E01',
            tooltip: 'S01E01 · The Dawn Shift',
            icon: 'play_arrow',
            disabled: false,
        });

        quickStart.set({
            ...PLAY_FIRST,
            kind: 'resume',
            episodeCode: 'S02E04',
            episodeLabel: 'S02E04 · Rooftops',
        });
        expect(hero.primaryActionLine()?.label).toBe('Reprendre S02E04');

        // A watched series keeps its own words, and cannot start.
        quickStart.set({
            ...PLAY_FIRST,
            labelKey: 'XTREAM.SERIES_WATCHED',
            icon: 'check_circle',
            kind: 'completed',
            episodeCode: 'S03E06',
            episodeLabel: 'S03E06 · Last Light',
        });
        expect(hero.primaryActionLine()).toEqual({
            label: 'Série vue',
            tooltip: 'S03E06 · Last Light',
            icon: 'check_circle',
            disabled: true,
        });

        quickStart.set(null);
        expect(hero.primaryActionLine()).toBeNull();
    });
});
