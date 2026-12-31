import { afterEveryRender, Injector, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import {
    type DownloadItem,
    DownloadsService,
    type DownloadStartInput,
    TmdbEnrichmentService,
    TvCastService,
} from '@iptvnator/services';
import {
    CastCrewRowComponent,
    ContentHeroComponent,
    SERIES_MENU_ACTION,
    type DetailActionButtonComponent,
} from '@iptvnator/ui/components';
import { PLAYER_DOWNLOAD } from '@iptvnator/ui/playback';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { SerialDetailsComponent } from './serial-details.component';
import { SerialDetailsMenuService } from './serial-details-menu.service';
import { SerialDetailsPlaybackService } from './serial-details-playback.service';
import { SerialDetailsSeasonsService } from './serial-details-seasons.service';
import { SerialDetailsTvCastService } from './serial-details-tv-cast.service';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { OpenedSheetsService } from '@iptvnator/portal/shared/util';
import {
    XtreamPositionsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    configureSerialDetailsTestBed,
    createSerialDetailsStubs,
    resetSerialDetailsStubs,
} from './serial-details.harness';
import {
    StubPortalInlinePlayerComponent,
    StubSeasonContainerComponent,
} from './serial-details.test-stubs';

// The actor's page, loaded with the person asked ahead.
jest.mock('../actor/xtream-actor-route.component', () => ({}));

/**
 * The one-line quick start (« Lire S01E01 ») keeps the episode's code and
 * title in its tooltip.
 */
function quickStartTooltip(
    fixture: ComponentFixture<SerialDetailsComponent>
): string | null {
    const button = fixture.debugElement.query(
        By.css('[data-testid="series-quick-start"]')
    );
    const action = button?.parent?.componentInstance as
        DetailActionButtonComponent | undefined;
    return action?.tooltip() ?? null;
}

describe('SerialDetailsComponent', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const app = globalThis as { AuroraPhone?: unknown };
    const stubs = createSerialDetailsStubs();
    const {
        selectedItem,
        currentPlaylist,
        fetchSerialDetailsWithMetadata,
        cancelDetailsRequest,
        checkFavoriteStatus,
        constructEpisodeStreamUrl,
        addRecentItem,
        savePlaybackPosition,
        getSeriesPlaybackPositions,
        seriesResumeTarget,
        routeParams,
    } = stubs;

    beforeEach(async () => {
        window.history.replaceState({}, '', window.location.href);
        resetSerialDetailsStubs(stubs);
        await configureSerialDetailsTestBed(stubs);

        fixture = TestBed.createComponent(SerialDetailsComponent);
    });

    afterEach(() => {
        window.history.replaceState({}, '', window.location.href);
        fixture?.destroy();
        delete app.AuroraPhone;
    });

    /** What the app's own player plays. */
    const playing = () => fixture.componentInstance.inlinePlayback();
    /** Plays an episode of the first season, as its row does. */
    const playInSeasonOne = (index: number) => {
        const item = fixture.componentInstance.selectedItem();
        const episode = item?.episodes['1'][index] as XtreamSerieEpisode;
        fixture.componentInstance.playEpisode(episode);
        fixture.detectChanges();
    };

    // H26 4-R10 (window 1, 27 Nov 2026 at 12:10): a star taken off in a sheet
    // left the Favoris page under it stale; the series sheet tells it too.
    it('H26 4-R10: a star taken off in the series sheet tells the Favoris page under it when the sheet closes', async () => {
        const heard = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', heard);
        try {
            fixture.detectChanges();
            await fixture.whenStable();
            stubs.isFavorite.set(true);
            const store = TestBed.inject(XtreamStore) as unknown as {
                toggleFavorite: jest.Mock;
            };
            store.toggleFavorite.mockResolvedValueOnce(false);
            fixture.componentInstance.toggleFavorite();
            await fixture.whenStable();
            // DEFAUT-ETOILE-ANNEE: with its name in the list, a series'
            // `info.name`.
            const identity = { tmdbId: 901, listTitle: 'Series One' };
            expect(store.toggleFavorite.mock.calls[0]).toEqual([
                '103',
                'xtream-1',
                'series',
                undefined,
                identity,
            ]);
            expect(checkFavoriteStatus).toHaveBeenLastCalledWith(
                103,
                'xtream-1',
                'series',
                identity
            );
            expect(heard).not.toHaveBeenCalled();

            fixture.destroy();
            await new Promise((done) => setTimeout(done, 0));
            expect(heard).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener('iptvnator-favorites-changed', heard);
        }
    });

    it('notes the series as opened for its account, so its « NOUVEAU » leaves (idée 22, C106 A)', async () => {
        localStorage.clear();
        fixture.detectChanges();
        await fixture.whenStable();

        const opened = TestBed.inject(OpenedSheetsService);
        expect([...opened.openedIds('xtream-1', 'series')]).toEqual(['103']);
        expect(opened.openedIds('xtream-1', 'movie').size).toBe(0);
    });

    // The old series sheet titled its row « Séries similaires »
    // (`SeriesDetailPage.tsx:1078`); « Titres similaires » was the film's
    // (`MovieDetailPage.tsx:650`), which keeps `XTREAM.SIMILAR`.
    it('titles its similar row « Séries similaires », not the film’s « Titres similaires »', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        const rail = fixture.debugElement.query(By.css('app-similar-rail'));
        expect(rail).not.toBeNull();
        expect(rail.componentInstance.title()).toBe('XTREAM.SIMILAR_SERIES');
    });

    it('asks TMDB for a cast member told before the click', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const askPersonAhead = jest
            .spyOn(TestBed.inject(TmdbEnrichmentService), 'askPersonAhead')
            .mockReturnValue(undefined);

        fixture.debugElement
            .query(By.directive(CastCrewRowComponent))
            .componentInstance.personPrefetch.emit({
                name: 'Mara',
                tmdbPersonId: 77,
            });
        expect(askPersonAhead.mock.calls).toEqual([[77]]);
    });

    it('prepares a season told before the click, by the sheet and by the panel of its player', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const prepare = jest
            .spyOn(
                fixture.debugElement.injector.get(SerialDetailsSeasonsService),
                'prepare'
            )
            .mockReturnValue(undefined);

        const container = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        ).componentInstance as StubSeasonContainerComponent;
        container.seasonPrefetch.emit('2');
        expect(prepare.mock.calls).toEqual([['2']]);

        playInSeasonOne(1);
        const player = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        player.episodePanelSeasonPrefetch.emit('3');
        expect(prepare.mock.calls).toEqual([['2'], ['3']]);
    });

    // C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
    // suivent »): « Choisir la bonne fiche » keeps the choice under
    // the series' list name, the key of every copy's.
    it('gives the TMDB correction its list name', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const name = fixture.componentInstance.selectedItem()?.info.name;
        expect(name).toEqual(expect.stringMatching(/\S/));
        expect(fixture.componentInstance.tmdbMatch()?.identity).toEqual({
            provider: 'xtream',
            playlistId: 'xtream-1',
            mediaType: 'tv',
            itemId: '103',
            title: name,
        });
    });

    it('initializes series metadata and renders the season container', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fetchSerialDetailsWithMetadata).toHaveBeenCalledWith({
            serialId: '103',
            categoryId: 3,
        });
        expect(checkFavoriteStatus).toHaveBeenCalledWith(
            103,
            'xtream-1',
            'series'
        );
        expect(getSeriesPlaybackPositions).toHaveBeenCalledWith(
            'xtream-1',
            103
        );

        const seasonContainer = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        )?.componentInstance as StubSeasonContainerComponent | undefined;

        expect(seasonContainer).toBeDefined();
        expect(seasonContainer?.seriesId()).toBe(103);
        expect(seasonContainer?.playlistId()).toBe('xtream-1');
        expect(seasonContainer?.seasons()).toEqual({
            '1': [
                {
                    id: '1001',
                    episode_num: 1,
                    title: 'Episode 1',
                    season: 1,
                },
                {
                    id: '1002',
                    episode_num: 2,
                    title: 'Episode 2',
                    season: 1,
                },
            ],
            '2': [
                {
                    id: '2001',
                    episode_num: 1,
                    title: 'Season 2 Episode 1',
                    season: 2,
                },
            ],
        });
        expect(seasonContainer?.downloadsEnabled()).toBe(true);
        const adapter = seasonContainer?.downloadAdapter();
        const candidate = adapter?.createCandidate(
            (
                seasonContainer?.seasons() as Record<
                    string,
                    Array<Record<string, unknown>>
                >
            )['1'][0] as never,
            '1'
        );
        expect(candidate?.identity).toEqual({
            playlistId: 'xtream-1',
            contentType: 'episode',
            xtreamId: 1001,
            seriesXtreamId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
        });
        await expect(candidate?.prepare()).resolves.toEqual({
            playlistId: 'xtream-1',
            xtreamId: 1001,
            contentType: 'episode',
            title: 'Series One - S01E01 - Episode 1',
            url: 'http://xtream.example/series/user/pass/1001.mp4',
            posterUrl: undefined,
            seriesXtreamId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
            headers: {
                userAgent: 'ProtectedProvider/2.0',
                referer: 'https://referrer.example/series',
                origin: 'https://origin.example',
            },
            metadataSnapshot: {
                version: 1,
                language: 'en',
                mediaKind: 'series',
                title: 'Series One',
                plot: 'Series plot',
                genres: ['Drama'],
                tmdbId: 901,
                providerCategoryId: '3',
                cast: [{ name: 'Sienna Wave', role: 'Mara' }],
                episode: {
                    seasonNumber: 1,
                    episodeNumber: 1,
                    title: 'Episode 1',
                },
                enrichedAt: expect.any(String),
            },
        });
    });

    it('filters URL-only season overviews and falls back to TMDB descriptions', async () => {
        selectedItem.set({
            series_id: 103,
            info: {
                name: 'Series One',
                plot: 'Series plot',
                cover: 'cover.jpg',
                backdrop_path: [],
                genre: 'Drama',
                category_id: '3',
            },
            seasons: [
                {
                    season_number: 1,
                    overview:
                        'http://line.example.net:80/images/series/cover_small.jpg',
                },
                {
                    season_number: 2,
                    overview: 'Provider season 2 text',
                },
            ],
            tmdb_season_overviews: {
                '1': 'TMDB season 1 overview',
                '2': 'TMDB season 2 overview',
            },
            episodes: {
                '1': [{ id: '1001', episode_num: 1, title: 'E1', season: 1 }],
                '2': [{ id: '2001', episode_num: 1, title: 'E1', season: 2 }],
            },
        });

        fixture.detectChanges();
        await fixture.whenStable();

        const seasonContainer = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        )?.componentInstance as StubSeasonContainerComponent;

        // The bare cover URL is junk → TMDB fills season 1; real provider
        // text keeps priority over TMDB for season 2.
        expect(seasonContainer.seasonDescriptions()).toEqual({
            '1': 'TMDB season 1 overview',
            '2': 'Provider season 2 text',
        });
    });

    it('keeps every provider episode but disables download presentation in provider-only mode', async () => {
        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );

        fixture.detectChanges();
        await fixture.whenStable();

        const seasonContainer = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        )?.componentInstance as StubSeasonContainerComponent;
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        expect(seasonContainer.downloadsEnabled()).toBe(false);
        expect(
            Object.values(
                seasonContainer.seasons() as Record<string, unknown[]>
            ).flat()
        ).toHaveLength(3);
    });

    it('invalidates an in-flight detail request on teardown', () => {
        fixture.componentInstance.ngOnDestroy();

        expect(cancelDetailsRequest).toHaveBeenCalledTimes(1);
    });

    it('shows Aurora’s sentence, not the engine’s message, when the series fails to load', () => {
        // xtream.store passes the engine's message on (« HTTP Error: Not
        // Found », « Request failed », « Unknown error »): English, and read
        // by code. The page translates its own key instead (Hugo, 17 Nov 2026
        // at 01:28).
        selectedItem.set(null);
        stubs.detailsError.set('HTTP Error: Not Found');
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('.error-title')?.textContent?.trim()).toBe(
            'PORTALS.DETAIL.LOAD_FAILED'
        );
        expect(host.textContent).not.toContain('HTTP Error');
    });

    it('waits as the real sheet stands: no « Episodes » in sight, the search, seasons and buttons rows kept, then the rows', () => {
        // Seen in the exe on 20 Nov 2026 at 22:08: a visible « Épisodes »
        // over the waiting rows, and the episodes landing 64 px lower,
        // under the seasons and the buttons the real sheet puts there.
        // Then idea 23's « Chercher un épisode » field (bf827974b) above
        // the seasons: its box is kept too, or the list jumps 63 px when
        // the series arrives (23 Nov 2026, #8 (j)).
        selectedItem.set(null);
        stubs.detailsError.set(null);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const waiting = host.querySelector(
            '[data-test-id="episodes-skeleton-section"]'
        ) as HTMLElement;
        expect(waiting).not.toBeNull();
        const title = waiting.querySelector('h3');
        expect(title?.textContent?.trim()).toBe('PORTALS.DETAIL.EPISODES');
        expect(title?.classList).toContain('section-header__title--hidden');
        expect(
            waiting.querySelector(
                'app-detail-section-header [data-test-id="episodes-skeleton-seasons"]'
            )
        ).not.toBeNull();
        expect(
            [...waiting.children].map(
                (child) =>
                    child.getAttribute('data-test-id') ??
                    child.tagName.toLowerCase()
            )
        ).toEqual([
            'episodes-skeleton-search',
            'app-detail-section-header',
            'episodes-skeleton-actions',
            'app-episode-skeleton',
        ]);
    });

    it('renders series metadata when backdrop_path is absent at runtime', () => {
        selectedItem.set({
            series_id: 103,
            info: {
                name: 'Series Without Backdrop',
                plot: 'Series plot',
                cover: 'cover.jpg',
                genre: 'Drama',
            },
            episodes: {},
        });

        expect(() => fixture.detectChanges()).not.toThrow();

        const hero = fixture.debugElement.query(
            By.directive(ContentHeroComponent)
        ).componentInstance as ContentHeroComponent;
        expect(hero.backdropUrl()).toBeUndefined();
    });

    it('renders quick start as the first episode action and opens that episode', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton).not.toBeNull();
        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        expect(quickStartTooltip(fixture)).toBe('S01E01 · Episode 1');

        quickStartButton?.click();

        expect(constructEpisodeStreamUrl).toHaveBeenCalledWith(
            expect.objectContaining({ id: '1001' })
        );
        // The series is a recent view only once the episode has played.
        expect(addRecentItem).not.toHaveBeenCalled();
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['http://xtream.example/series/1001.mp4'],
        });
        expect(addRecentItem).toHaveBeenCalledWith({
            xtreamId: '103',
            contentType: 'series',
            playlist: expect.any(Function),
            playedContent: {
                title: 'Series One',
                categoryId: '3',
                posterUrl: 'cover.jpg',
                tmdbId: 901,
            },
            backdropUrl: undefined,
        });
        expect(addRecentItem.mock.calls[0][0].playlist()).toEqual(
            currentPlaylist()
        );
        expect(playing()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://xtream.example/series/1001.mp4',
                title: 'Episode 1',
                startTime: undefined,
                contentInfo: expect.objectContaining({
                    contentXtreamId: 1001,
                    contentType: 'episode',
                    seriesXtreamId: 103,
                }),
            })
        );
    });

    // Hugo, 1 Dec. 2026 at 14:08: « je peux pas caste la serie je n'ai pas
    // le bouton » ; 14:09: « Faudrzit mettre le bouton sur le lecteur ».
    it('« Sur la télé » and the phone’s « Autre lecteur » beside « Lire » send the episode « Lire » plays, the player’s sends the one playing — and none shows without a TV or the phone', async () => {
        const button = (testId: string): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        // No TV in this build (the web page), nor the phone: no button.
        expect(button('series-send-to-tv')).toBeNull();
        expect(button('series-other-player')).toBeNull();

        // Leaving the sheet empties the store's item: a fresh one, as in beforeEach.
        fixture.destroy();
        TestBed.resetTestingModule();
        resetSerialDetailsStubs(stubs);
        await configureSerialDetailsTestBed(stubs, [
            {
                provide: TvCastService,
                useValue: {
                    available: true,
                    busy: signal(false),
                    sendToTv: jest.fn(async () => true),
                },
            },
        ]);
        app.AuroraPhone = { tell: jest.fn() };
        fixture = TestBed.createComponent(SerialDetailsComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const { injector } = fixture.debugElement;
        const openElsewhere = jest
            .spyOn(injector.get(SerialDetailsMenuService), 'openInOtherPlayer')
            .mockResolvedValue(true);
        expect(button('series-other-player')?.disabled).toBe(false);
        button('series-other-player')?.click();
        expect(openElsewhere).toHaveBeenCalledTimes(1);
        delete app.AuroraPhone;
        const cast = jest
            .spyOn(injector.get(SerialDetailsTvCastService), 'castEpisode')
            .mockResolvedValue(true);

        expect(button('series-send-to-tv')).not.toBeNull();
        button('series-send-to-tv')?.click();
        expect(cast).toHaveBeenCalledTimes(1);
        expect(cast).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: '1001' })
        );

        // In the player: the episode playing, not « Lire »'s.
        playInSeasonOne(1);
        const player = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(player.castAvailable()).toBe(true);
        player.castRequested.emit();
        expect(cast).toHaveBeenCalledTimes(2);
        expect(cast).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: '1002' })
        );
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the sheet hands its rows the
    // episode whose start waits, and its player's first picture ends it.
    it('spins the row of an episode waiting on « Compte plein », until its player shows the first picture', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        let answer!: (go: boolean) => void;
        jest.spyOn(
            TestBed.inject(AccountFullCheckService),
            'beforeStart'
        ).mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const container = () =>
            fixture.debugElement.query(
                By.directive(StubSeasonContainerComponent)
            ).componentInstance as StubSeasonContainerComponent;

        playInSeasonOne(0);
        expect(container().startingEpisodeId()).toBe(1001);
        expect(playing()).toBeNull();

        answer(true);
        await fixture.whenStable();
        await new Promise((done) => setTimeout(done, 0));
        fixture.detectChanges();
        const playback = playing();
        expect(playback?.contentInfo?.contentXtreamId).toBe(1001);
        expect(container().startingEpisodeId()).toBe(1001);
        expect(container().pictureAwaited()).toBe(true);

        const player = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        player.playbackStarted.emit(playback);
        fixture.detectChanges();
        expect(container().startingEpisodeId()).toBeNull();
        expect(container().pictureAwaited()).toBe(false);

        // 5-FILM-TEMPS-REVERIFIE-LA-FICHE-F1: the sheet hears each second of
        // its episode, and is not checked for it.
        const hears = jest.spyOn(
            fixture.debugElement.injector.get(SerialDetailsPlaybackService),
            'handleInlineTimeUpdate'
        );
        const plays = async (currentTime: number) => {
            player.hearTime()?.({ currentTime, duration: 1_500 });
            await new Promise((resolve) => setTimeout(resolve, 30));
        };
        await plays(8);
        let checks = 0;
        afterEveryRender(() => checks++, {
            injector: TestBed.inject(Injector),
        });
        // The counter asks for a first check itself.
        await plays(9);
        checks = 0;
        await plays(10);
        expect(hears).toHaveBeenCalledTimes(3);
        expect(checks).toBe(0);
    });

    it('resumes quick start from the stored episode position', async () => {
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 1,
                positionSeconds: 42,
                durationSeconds: 120,
                playlistId: 'xtream-1',
                updatedAt: '2026-05-10T12:00:00.000Z',
            },
        ]);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.RESUME_EPISODE_CODE'
        );
        expect(quickStartTooltip(fixture)).toContain('S01E01');

        quickStartButton?.click();

        expect(playing()).toEqual(
            expect.objectContaining({
                startTime: 42,
                knownDurationSeconds: 120,
                contentInfo: expect.objectContaining({
                    contentXtreamId: 1001,
                }),
            })
        );
    });

    // 5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4: it opened as never
    // watched, on « Lire S01E01 », then changed once storage answered.
    /**
     * The positions answer when the test says so: an answer ready beforehand
     * lands within `detectChanges`, and nothing is seen waiting for it.
     */
    function holdPositions(): (rows: unknown) => void {
        let answer!: (rows: unknown) => void;
        getSeriesPlaybackPositions.mockReturnValue(
            new Promise((resolve) => (answer = resolve))
        );
        return answer;
    }

    it.each(['the catalog', 'its card’s hover'])(
        'opens a series begun on its « Reprendre » and its rows at once, from what %s knows, and storage keeps the last word',
        async (source) => {
            const row = (id: number, season: number) =>
                ({
                    contentXtreamId: id,
                    contentType: 'episode',
                    seriesXtreamId: 103,
                    seasonNumber: season,
                    episodeNumber: 1,
                    positionSeconds: 42,
                    durationSeconds: 120,
                    playlistId: 'xtream-1',
                    updatedAt: `2026-05-1${season}T12:00:00.000Z`,
                }) as PlaybackPositionData;
            if (source === 'the catalog')
                stubs.seriesRowsKnown.mockReturnValue([row(1001, 1)]);
            else
                TestBed.inject(XtreamPositionsAhead).keepSeries(
                    'xtream-1',
                    103,
                    [row(1001, 1)]
                );
            const answer = holdPositions();
            const container = () =>
                fixture.debugElement.query(
                    By.directive(StubSeasonContainerComponent)
                ).componentInstance as StubSeasonContainerComponent;
            const shown = () => [
                quickStartTooltip(fixture)?.slice(0, 6),
                [...(container().playbackPositions() as Map<number, unknown>)]
                    .length,
                container().positionsRead(),
            ];

            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-testid="series-quick-start"]'
                )?.textContent
            ).toContain('PORTALS.DETAIL.RESUME_EPISODE_CODE');
            expect(shown()).toEqual(['S01E01', 1, false]);

            // The player writes to storage alone: an episode later there.
            answer([row(1001, 1), row(2001, 2)]);
            await fixture.whenStable();
            fixture.detectChanges();
            expect(shown()).toEqual(['S02E01', 2, true]);
        }
    );

    it('plays an episode from the beginning despite a stored position', async () => {
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                // Its number before the series was put back (idea 126).
                contentXtreamId: 901,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 1,
                positionSeconds: 42,
                durationSeconds: 120,
                playlistId: 'xtream-1',
                updatedAt: '2026-05-10T12:00:00.000Z',
            },
        ]);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const episode = fixture.componentInstance.selectedItem()?.episodes?.[
            '1'
        ]?.[0] as XtreamSerieEpisode;
        fixture.componentInstance.playEpisodeFromStart(episode);

        expect(playing()).toEqual(
            expect.objectContaining({
                startTime: 0,
                knownDurationSeconds: 120,
                contentInfo: expect.objectContaining({
                    contentXtreamId: 1001,
                }),
            })
        );
    });

    // 3R-LECTEURS-HTML5-SEUL-F5: what plays is the app's own player only —
    // while it plays, its next position tick would undo a reset.
    it('greys « Réinitialiser la progression » while an episode plays in the app, not once it closed', async () => {
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 1,
                positionSeconds: 42,
                durationSeconds: 120,
                playlistId: 'xtream-1',
                updatedAt: '2026-05-10T12:00:00.000Z',
            },
        ]);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const menu = fixture.debugElement.injector.get(
            SerialDetailsMenuService
        );
        const reset = () =>
            menu
                .sections()
                .flatMap((section) => section.items)
                .find((item) => item.id === SERIES_MENU_ACTION.ResetProgress);
        expect(reset()?.disabled).toBe(false);

        const episode = fixture.componentInstance.selectedItem()?.episodes?.[
            '1'
        ]?.[0] as XtreamSerieEpisode;
        fixture.componentInstance.playEpisode(episode);
        expect(playing()).not.toBeNull();
        expect(reset()?.disabled).toBe(true);

        fixture.debugElement.injector
            .get(SerialDetailsPlaybackService)
            .closeInlinePlayer();
        expect(reset()?.disabled).toBe(false);
    });

    /** The episode « Reprendre » on the dashboard opens this series for. */
    const DASHBOARD_EPISODE = {
        seriesXtreamId: 103,
        contentXtreamId: 2001,
        seasonNumber: 2,
        episodeNumber: 1,
    };

    it('automatically resumes the exact dashboard episode after positions load', async () => {
        const answer = holdPositions();
        seriesResumeTarget.set({ ...DASHBOARD_EPISODE, seriesXtreamId: 104 });
        fixture.detectChanges();
        expect(fixture.componentInstance.pictureAwaited()).toBe(false);

        // 5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4: its rows wait for
        // the picture before its positions are read, not only once it starts.
        seriesResumeTarget.set(DASHBOARD_EPISODE);
        expect(fixture.componentInstance.pictureAwaited()).toBe(true);

        answer([
            {
                ...DASHBOARD_EPISODE,
                contentType: 'episode',
                positionSeconds: 84,
                durationSeconds: 1200,
                playlistId: 'xtream-1',
                updatedAt: '2026-05-10T12:00:00.000Z',
            },
        ]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.componentInstance.pictureAwaited()).toBe(true);
        expect(constructEpisodeStreamUrl).toHaveBeenCalledTimes(1);
        expect(constructEpisodeStreamUrl).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '2001',
                season: 2,
                episode_num: 1,
            })
        );
        expect(playing()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://xtream.example/series/2001.mp4',
                startTime: 84,
                knownDurationSeconds: 1200,
                contentInfo: expect.objectContaining(DASHBOARD_EPISODE),
            })
        );
    });

    it('does not auto-resume the dashboard episode when positions fail to load', async () => {
        const warnSpy = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const answer = holdPositions();
        seriesResumeTarget.set(DASHBOARD_EPISODE);

        fixture.detectChanges();
        expect(fixture.componentInstance.pictureAwaited()).toBe(true);
        answer(Promise.reject(new Error('storage unavailable')));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(constructEpisodeStreamUrl).not.toHaveBeenCalled();
        expect(playing()).toBeNull();
        // Nothing will play: its other rows come.
        expect(fixture.componentInstance.pictureAwaited()).toBe(false);
        warnSpy.mockRestore();
    });

    // The page opened by « ▶ Lire », built again on that history entry: the
    // first page's teardown clears the store's series, put back here.
    function reopenOnArrival(state: Record<string, unknown>): void {
        const series = selectedItem();
        fixture.destroy();
        selectedItem.set(series);
        window.history.replaceState(state, '', window.location.href);
        fixture = TestBed.createComponent(SerialDetailsComponent);
    }

    // A2b: « ▶ Lire » on an actor's sheet opens the series asking it to
    // play — its quick start, the episode in progress, once its positions
    // are known; Back or Forward then only opens it.
    it('plays its quick start once on arrival from « ▶ Lire »', async () => {
        const answer = holdPositions();
        reopenOnArrival({ playOnArrival: true, kept: 1 });

        fixture.detectChanges();
        expect(fixture.componentInstance.pictureAwaited()).toBe(true);
        expect(playing()).toBeNull();
        answer([
            {
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 1,
                positionSeconds: 42,
                durationSeconds: 120,
                playlistId: 'xtream-1',
                updatedAt: '2026-05-10T12:00:00.000Z',
            },
        ]);
        await fixture.whenStable();
        fixture.detectChanges();

        // Each start builds its episode's address once.
        expect(constructEpisodeStreamUrl).toHaveBeenCalledTimes(1);
        expect(playing()).toEqual(
            expect.objectContaining({
                startTime: 42,
                knownDurationSeconds: 120,
                contentInfo: expect.objectContaining({
                    contentXtreamId: 1001,
                }),
            })
        );
        expect(window.history.state).toEqual({ kept: 1 });

        fixture.detectChanges();
        await fixture.whenStable();
        expect(constructEpisodeStreamUrl).toHaveBeenCalledTimes(1);
    });

    it('only opens on arrival from « ▶ Lire » when its positions fail to load', async () => {
        const warnSpy = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        getSeriesPlaybackPositions.mockRejectedValue(
            new Error('storage unavailable')
        );
        reopenOnArrival({ playOnArrival: true });

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fixture.componentInstance.selectedItem()).not.toBeNull();
        expect(playing()).toBeNull();
        warnSpy.mockRestore();
    });

    it('only opens a series it moves to after arriving from « ▶ Lire »', async () => {
        reopenOnArrival({ playOnArrival: true });
        // A Similar card replaces the series before its positions land.
        let answer: (rows: unknown[]) => void = () => undefined;
        getSeriesPlaybackPositions.mockImplementationOnce(
            () => new Promise((resolve) => (answer = resolve))
        );
        fixture.detectChanges();
        const series = selectedItem() as Record<string, unknown>;
        selectedItem.set({ ...series, series_id: 104 });
        routeParams.next({ categoryId: '3', serialId: '104' });
        fixture.detectChanges();
        answer([]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(getSeriesPlaybackPositions).toHaveBeenCalledTimes(2);
        expect(playing()).toBeNull();
    });

    it('applies streamed playback-position updates for the selected series only', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const positionUpdateCallback = stubs.positionUpdates.callback;
        if (!positionUpdateCallback) {
            throw new Error('expected a playback-position subscription');
        }

        positionUpdateCallback({
            playlistId: 'other-playlist',
            contentXtreamId: 1001,
            contentType: 'episode',
            seriesXtreamId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
            positionSeconds: 300,
            durationSeconds: 1200,
        } as PlaybackPositionData);
        fixture.detectChanges();

        const quickStartButton = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );
        expect(quickStartButton()?.textContent).not.toContain(
            'PORTALS.DETAIL.RESUME_EPISODE_CODE'
        );

        positionUpdateCallback({
            playlistId: 'xtream-1',
            contentXtreamId: 1001,
            contentType: 'episode',
            seriesXtreamId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
            positionSeconds: 300,
            durationSeconds: 1200,
        } as PlaybackPositionData);
        fixture.detectChanges();

        expect(quickStartButton()?.textContent).toContain(
            'PORTALS.DETAIL.RESUME_EPISODE_CODE'
        );
        expect(quickStartTooltip(fixture)).toContain('S01E01');
    });

    it('starts nothing from the menu’s old MPV/VLC action', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const menu = fixture.debugElement.injector.get(
            SerialDetailsMenuService
        );
        await menu.run('external-player');
        await fixture.whenStable();

        // 3R-LECTEURS-HTML5-SEUL-F5: neither MPV (the trap, `afterEach`)
        // nor the app's player, and no history.
        expect(playing()).toBeNull();
        expect(constructEpisodeStreamUrl).not.toHaveBeenCalled();
        expect(addRecentItem).not.toHaveBeenCalled();
    });

    it('persists throttled inline time updates for the playing episode', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        const playbackService = fixture.debugElement.injector.get(
            SerialDetailsPlaybackService
        );

        // Without an inline playback there is nothing to persist.
        playbackService.handleInlineTimeUpdate({
            currentTime: 10,
            duration: 100,
        });
        expect(savePlaybackPosition).not.toHaveBeenCalled();

        fixture.componentInstance.playEpisode({
            id: '1001',
            episode_num: 1,
            title: 'Episode 1',
            season: 1,
        } as never);
        playbackService.handleInlineTimeUpdate({
            currentTime: 123.9,
            duration: 1200.4,
        });
        expect(savePlaybackPosition).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1001,
                positionSeconds: 123,
                durationSeconds: 1200,
            })
        );

        // A second update inside the 15s throttle window is skipped.
        savePlaybackPosition.mockClear();
        playbackService.handleInlineTimeUpdate({
            currentTime: 130,
            duration: 1200,
        });
        expect(savePlaybackPosition).not.toHaveBeenCalled();
    });

    // Hugo, 18 nov. 2026 : closing the player within the 15s throttle left
    // Home resuming from the previous write — episodes too.
    it('closing the inline player writes where the episode was left', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const playbackService = fixture.debugElement.injector.get(
            SerialDetailsPlaybackService
        );

        fixture.componentInstance.playEpisode({
            id: '1001',
            episode_num: 1,
            title: 'Episode 1',
            season: 1,
        } as never);
        playbackService.handleInlineTimeUpdate({
            currentTime: 123,
            duration: 1200,
        });
        playbackService.handleInlineTimeUpdate({
            currentTime: 130,
            duration: 1200,
        });
        playbackService.closeInlinePlayer();

        expect(savePlaybackPosition).toHaveBeenLastCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1001,
                positionSeconds: 130,
            })
        );
    });

    it('starting another episode writes where the previous one was left', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const playbackService = fixture.debugElement.injector.get(
            SerialDetailsPlaybackService
        );

        fixture.componentInstance.playEpisode({
            id: '1001',
            episode_num: 1,
            title: 'Episode 1',
            season: 1,
        } as never);
        playbackService.handleInlineTimeUpdate({
            currentTime: 100,
            duration: 1200,
        });
        playbackService.handleInlineTimeUpdate({
            currentTime: 1190,
            duration: 1200,
        });
        savePlaybackPosition.mockClear();
        fixture.componentInstance.playEpisode({
            id: '1002',
            episode_num: 2,
            title: 'Episode 2',
            season: 1,
        } as never);

        expect(savePlaybackPosition).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1001,
                positionSeconds: 1190,
            })
        );
    });

    it('passes inline episode metadata and autoplays to the end of the series, from a season to the next', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        playInSeasonOne(0);

        let inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.episodeMetadata()).toEqual({
            label: 'S01E01',
            title: 'Episode 1',
            seasonNumber: 1,
            episodeNumber: 1,
        });
        const firstEpisodeKey = createPlaybackSessionKey({
            kind: 'episode',
            sourceId: 'xtream-1',
            contentId: 1001,
            seriesId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
        });
        expect(inlinePlayer.playbackSessionKey()).toBe(firstEpisodeKey);
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: false,
            canNext: true,
            autoplayEnabled: true,
        });

        inlinePlayer.playbackEnded.emit();
        fixture.detectChanges();

        inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://xtream.example/series/1002.mp4',
                title: 'Episode 2',
                contentInfo: expect.objectContaining({
                    contentXtreamId: 1002,
                    seasonNumber: 1,
                    episodeNumber: 2,
                }),
            })
        );
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: true,
            canNext: true,
            autoplayEnabled: true,
        });
        expect(inlinePlayer.playbackSessionKey()).not.toBe(firstEpisodeKey);

        inlinePlayer.playbackEnded.emit();
        fixture.detectChanges();

        // Idea 27: the season is over, the next one starts by itself.
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://xtream.example/series/2001.mp4',
                contentInfo: expect.objectContaining({
                    contentXtreamId: 2001,
                    seasonNumber: 2,
                    episodeNumber: 1,
                }),
            })
        );
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
    });

    // Idea 146: the episode that plays, never the one its season's list is on.
    it('gives its player « Télécharger » for the episode that plays, and none for a provider-only page', async () => {
        const rows = signal<DownloadItem[]>([]);
        const loaded = signal(false);
        const startDownload = jest.fn(async (asked: DownloadStartInput) => {
            rows.set([{ ...asked, id: 7, status: 'queued' }]);
            return { success: true };
        });
        Object.assign(TestBed.inject(DownloadsService), {
            downloads: rows,
            getProgressPercent: () => 40,
            hasAuthoritativeDownloadList: signal(true),
            hasLoadedDownloads: loaded,
            isAvailable: signal(true),
            isResuming: () => false,
            loadDownloads: jest.fn(async () => undefined),
            startDownload,
        });
        fixture.detectChanges();
        await fixture.whenStable();
        const keep = fixture.debugElement.injector.get(PLAYER_DOWNLOAD);
        const episodes = (fixture.componentInstance.selectedItem()?.episodes ??
            {}) as Record<string, XtreamSerieEpisode[]>;
        loaded.set(true);
        expect(keep.state()).toBeNull();
        loaded.set(false);
        fixture.componentInstance.playEpisode(episodes['1'][1]);
        // What is on the disk is not read yet.
        expect(keep.state()).toBeNull();
        loaded.set(true);
        expect(keep.state()).toBe('none');

        keep.press();
        expect(keep.state()).toBe('waiting');
        keep.press();
        await new Promise((done) => setTimeout(done));
        expect(startDownload.mock.calls).toEqual([
            [expect.objectContaining({ xtreamId: 1002, episodeNumber: 2 })],
        ]);
        expect(
            jest.mocked(TestBed.inject(MatSnackBar).open).mock.calls.at(-1)?.[0]
        ).toBe('DOWNLOADS.MOVIE_QUEUED');
        expect(keep.state()).toBe('waiting');

        const now = (change: Partial<DownloadItem>) => {
            rows.update(([row]) => [{ ...row, ...change }]);
            return [keep.state(), keep.percent()];
        };
        expect(now({ status: 'downloading', totalBytes: 9 })).toEqual([
            'coming',
            40,
        ]);
        expect(now({ status: 'completed' })[0]).toBe('done');
        expect(now({ fileAvailability: 'missing' })[0]).toBe('none');
        expect(now({ fileAvailability: 'available' })[0]).toBe('done');

        // The next one is not there.
        fixture.componentInstance.playEpisode(episodes['2'][0]);
        expect(keep.state()).toBe('none');

        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );
        routeParams.next({ categoryId: '3', serialId: '103' });
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        expect(keep.state()).toBeNull();
    });

    it('owns the parent identity from the route, ignores replacement playback payloads, and asks for its series again once the store is emptied under it', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        const item = fixture.componentInstance.selectedItem();
        const episode = item?.episodes?.['1'][0];
        if (!item || !episode) {
            throw new Error('Expected the serial fixture and first episode');
        }
        fixture.componentInstance.playEpisode(episode);
        fixture.detectChanges();
        const expected = createPlaybackSessionKey({
            kind: 'episode',
            sourceId: 'xtream-1',
            contentId: 1001,
            seriesId: 103,
            seasonNumber: 1,
            episodeNumber: 1,
        });
        expect(fixture.componentInstance.playbackSessionKey()).toBe(expected);

        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://alternative.example/replaced.mkv',
            title: 'Alternative payload',
            headers: { Authorization: 'Bearer replacement' },
            contentInfo: {
                playlistId: 'alternative-playlist',
                contentXtreamId: 999001,
                contentType: 'episode',
                seriesXtreamId: 999,
                seasonNumber: 9,
                episodeNumber: 9,
            },
        });
        expect(fixture.componentInstance.playbackSessionKey()).toBe(expected);

        expect(fetchSerialDetailsWithMetadata).toHaveBeenCalledTimes(1);
        selectedItem.set(null);
        stubs.selectionResets.set(1);
        currentPlaylist.set({ ...currentPlaylist() });
        fixture.detectChanges();
        expect(fetchSerialDetailsWithMetadata).toHaveBeenCalledTimes(2);
        expect(fetchSerialDetailsWithMetadata).toHaveBeenLastCalledWith({
            serialId: '103',
            categoryId: 3,
        });
        expect(playing()).not.toBeNull();

        selectedItem.set({ ...item, series_id: 999 });
        routeParams.next({ categoryId: '3', serialId: '104' });
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.playEpisode(episode);
        fixture.detectChanges();

        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'episode',
                sourceId: 'xtream-1',
                contentId: 1001,
                seriesId: 104,
                seasonNumber: 1,
                episodeNumber: 1,
            })
        );
    });
});
