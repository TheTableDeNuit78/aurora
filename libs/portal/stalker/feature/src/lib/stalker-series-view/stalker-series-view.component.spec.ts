import { StalkerEpisodeResolver } from '@iptvnator/portal/stalker/data-access';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { SimilarRailComponent } from '@iptvnator/ui/components';
import { StalkerSeriesViewComponent } from './stalker-series-view.component';
import { createStalkerSeriesViewHarness } from './stalker-series-view.test-harness';

import {
    StubPortalInlinePlayerComponent,
    StubSeasonContainerComponent,
} from './stalker-series-view.test-helpers';

describe('StalkerSeriesViewComponent', () => {
    let fixture: ComponentFixture<StalkerSeriesViewComponent>;
    const {
        selectedContentType,
        selectedItem,
        serialSeasonsResource,
        vodSeriesSeasonsResource,
        fetchVodSeriesEpisodes,
        resolveVodPlayback,
        seriesAutoplay,
        fetchLinkToPlay,
        currentPlaylist,
        createFixture,
    } = createStalkerSeriesViewHarness(() => jest.fn());

    async function stabilize(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
    }

    /** Lets a start's awaited continuations run, then renders their state. */
    async function settleStart(): Promise<void> {
        await stabilize();
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
    }

    beforeEach(async () => {
        fixture = await createFixture();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    /** The episode « Lire » names: the harness translates a key to itself. */
    const primaryAction = () => {
        const { hero, quickStart } = fixture.componentInstance.heroPresenter;
        return {
            code: quickStart()?.episodeCode,
            tooltip: hero.primaryActionLine()?.tooltip,
        };
    };

    it('renders quick start for regular series and starts the first episode', async () => {
        await stabilize();
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton).not.toBeNull();
        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        // Regular series episodes have no names: the view labels them
        // (the harness translates a key to itself).
        expect(primaryAction()).toEqual({
            code: 'S01E01',
            tooltip: 'S01E01 · PORTALS.DETAIL.EPISODE_NUMBER',
        });

        quickStartButton?.click();
        await fixture.whenStable();

        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_30001.mpg',
            'Regular Series',
            'poster.jpg',
            1,
            expect.any(Number),
            undefined
        );
        // In the app's own player: MPV/VLC are gone.
        expect(fixture.componentInstance.inlinePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://stalker.example/episode.mpg',
            })
        );
    });

    it('holds the quick-start button until the start settles', async () => {
        let finishResolve!: (playback: unknown) => void;
        resolveVodPlayback.mockImplementationOnce(
            () => new Promise((resolve) => (finishResolve = resolve))
        );
        await stabilize();
        fixture.detectChanges();
        const button = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        button()?.click();
        fixture.detectChanges();
        // A second press could not cancel the first start.
        expect(button()?.disabled).toBe(true);

        finishResolve({ streamUrl: 'http://stalker.example/episode.mpg' });
        await settleStart();
        expect(fixture.componentInstance.startPending()).toBe(false);
        // The player took the button's place; closed, the button is back
        // and free again.
        expect(fixture.componentInstance.inlinePlayback()).not.toBeNull();
        fixture.componentInstance.closeInlinePlayer();
        fixture.detectChanges();
        expect(button()?.disabled).toBe(false);
    });

    it('has no MPV/VLC launch: every episode plays in the app, one after the other', async () => {
        // 3R-LECTEURS-P18F-2-3: no forced player, no launch queue holding a
        // choice, no « open externally » entry point left.
        await stabilize();
        const [first, second] = fixture.componentInstance.mappedSeasons()['1'];
        expect('openQuickStartExternally' in fixture.componentInstance).toBe(
            false
        );
        expect(
            'handleExternalFallbackRequest' in fixture.componentInstance
        ).toBe(false);

        fixture.componentInstance.onEpisodeClicked(first);
        await settleStart();
        expect(
            fixture.componentInstance.inlinePlayback()?.contentInfo
                ?.contentXtreamId
        ).toBe(Number(first.id));

        // A second choice plays at once, in place of the first.
        fixture.componentInstance.onEpisodeClicked(second);
        await settleStart();
        expect(resolveVodPlayback).toHaveBeenCalledTimes(2);
        expect(resolveVodPlayback).toHaveBeenLastCalledWith(
            '/media/file_30001.mpg',
            'Regular Series',
            'poster.jpg',
            2,
            expect.any(Number),
            undefined
        );
        expect(
            fixture.componentInstance.inlinePlayback()?.contentInfo
                ?.contentXtreamId
        ).toBe(Number(second.id));
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the row of the episode whose
    // portal link is on its way spins — then on, until its first picture.
    describe('the row that spins while the episode starts', () => {
        const container = () =>
            fixture.debugElement.query(
                By.directive(StubSeasonContainerComponent)
            ).componentInstance as StubSeasonContainerComponent;
        const player = () =>
            fixture.debugElement.query(
                By.directive(StubPortalInlinePlayerComponent)
            ).componentInstance as StubPortalInlinePlayerComponent;

        it('spins from the click, through the portal link, to the first picture of that very playback', async () => {
            let finishResolve!: (playback: unknown) => void;
            resolveVodPlayback.mockImplementationOnce(
                () => new Promise((resolve) => (finishResolve = resolve))
            );
            await stabilize();
            const [first] = fixture.componentInstance.mappedSeasons()['1'];

            fixture.componentInstance.onEpisodeClicked(first);
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBe(Number(first.id));
            expect(fixture.componentInstance.inlinePlayback()).toBeNull();

            finishResolve({ streamUrl: 'http://stalker.example/episode.mpg' });
            await settleStart();
            const playback = fixture.componentInstance.inlinePlayback();
            expect(playback).not.toBeNull();
            expect(container().startingEpisodeId()).toBe(Number(first.id));

            // Another playback's picture (an older one, late) ends nothing.
            player().playbackStarted.emit({ ...playback });
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBe(Number(first.id));
            player().playbackStarted.emit(playback);
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBeNull();
        });

        it('stops when the portal gives no link', async () => {
            resolveVodPlayback.mockRejectedValueOnce(
                new Error('nothing_to_play')
            );
            await stabilize();
            const [first] = fixture.componentInstance.mappedSeasons()['1'];

            fixture.componentInstance.onEpisodeClicked(first);
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBe(Number(first.id));
            await settleStart();
            expect(container().startingEpisodeId()).toBeNull();
            expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        });

        it('stops when the player fails before its first picture, or closes', async () => {
            await stabilize();
            const [first, second] =
                fixture.componentInstance.mappedSeasons()['1'];

            fixture.componentInstance.onEpisodeClicked(first);
            await settleStart();
            expect(container().startingEpisodeId()).toBe(Number(first.id));
            player().playbackFailed.emit('network');
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBeNull();

            fixture.componentInstance.onEpisodeClicked(second);
            await settleStart();
            expect(container().startingEpisodeId()).toBe(Number(second.id));
            fixture.componentInstance.closeInlinePlayer();
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBeNull();
        });

        it('gives way to a newer start: an older link, late, takes nothing back', async () => {
            let finishFirst!: (playback: unknown) => void;
            let finishSecond!: (playback: unknown) => void;
            resolveVodPlayback
                .mockImplementationOnce(
                    () => new Promise((resolve) => (finishFirst = resolve))
                )
                .mockImplementationOnce(
                    () => new Promise((resolve) => (finishSecond = resolve))
                );
            await stabilize();
            const [first, second] =
                fixture.componentInstance.mappedSeasons()['1'];

            fixture.componentInstance.onEpisodeClicked(first);
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBe(Number(first.id));
            fixture.componentInstance.onEpisodeClicked(second);
            fixture.detectChanges();
            expect(container().startingEpisodeId()).toBe(Number(second.id));

            // The older link comes back while the newer one still waits:
            // the newer row keeps spinning, nothing plays.
            finishFirst({ streamUrl: 'http://stalker.example/first.mpg' });
            await settleStart();
            expect(container().startingEpisodeId()).toBe(Number(second.id));
            expect(fixture.componentInstance.inlinePlayback()).toBeNull();

            // The newer link plays — its own, not the older one — and its row
            // spins on to its first picture.
            finishSecond({ streamUrl: 'http://stalker.example/second.mpg' });
            await settleStart();
            expect(container().startingEpisodeId()).toBe(Number(second.id));
            expect(fixture.componentInstance.inlinePlayback()?.streamUrl).toBe(
                'http://stalker.example/second.mpg'
            );
        });
    });

    it('scopes correction identities to the current Stalker catalog', async () => {
        currentPlaylist.update((playlist) => ({ ...playlist, _id: 'source' }));
        selectedItem.set({ id: '42', info: { name: 'Series' } });
        for (const catalog of ['series', 'vod'] as const) {
            selectedContentType.set(catalog);
            await stabilize();
            expect(fixture.componentInstance.tmdbMatch()?.identity).toEqual({
                provider: 'stalker',
                playlistId: 'source',
                mediaType: 'tv',
                itemId: '42',
                catalog,
                // C204 d: the provider's name, kept for every copy.
                title: 'Series',
            });
        }
        // Enriched, the sheet wears TMDB's name: the choice stays the
        // provider's, as the TMDB pass reads it.
        selectedItem.set({
            id: '42',
            info: {
                name: 'The Series',
                tmdb_provider_info: {
                    name: 'RU - Сериал (2020)',
                    description: '',
                    releasedate: '2020',
                    movie_image: '',
                    actors: '',
                    director: '',
                    genre: '',
                    rating_imdb: '',
                    rating_kinopoisk: '',
                },
            },
        });
        await stabilize();
        expect(fixture.componentInstance.tmdbMatch()?.identity.title).toBe(
            'RU - Сериал (2020)'
        );
    });

    it('keeps provider episodes playable while hiding download presentation', async () => {
        fixture.componentRef.setInput('providerOnly', true);

        await stabilize();

        const seasonContainer = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        ).componentInstance as StubSeasonContainerComponent;
        expect(seasonContainer.downloadsEnabled()).toBe(false);
        expect(
            Object.values(
                seasonContainer.seasons() as Record<string, unknown[]>
            ).flat()
        ).toHaveLength(2);
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            )
        ).not.toBeNull();
    });

    it('binds a Stalker adapter that prepares canonical episode metadata', async () => {
        const resolveDownload = jest.spyOn(
            TestBed.inject(StalkerEpisodeResolver),
            'resolveDownload'
        );
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            category_id: '18',
            info: { name: 'Signal House' },
        });

        await stabilize();

        const seasonContainer = fixture.debugElement.query(
            By.directive(StubSeasonContainerComponent)
        ).componentInstance as StubSeasonContainerComponent;
        const initialAdapter = seasonContainer.downloadAdapter();
        const candidate = initialAdapter?.createCandidate(
            {
                id: '61001',
                episode_num: 3,
                title: 'The Call',
                custom_sid: 'vod-series',
                season: 2,
                originalId: '502',
            } as never,
            '2'
        );

        const request = await candidate?.prepare();

        expect(resolveDownload).toHaveBeenCalledWith(
            expect.objectContaining({ _id: 'stalker-1' }),
            expect.objectContaining({ originalId: '502', episode_num: 3 })
        );
        expect(fetchLinkToPlay).not.toHaveBeenCalled();
        expect(request).toEqual(
            expect.objectContaining({
                episodeIdentityScope: 'stalker-lazy-vod',
                playlistId: 'stalker-1',
                seriesXtreamId: 50001,
                xtreamId: 61001,
                title: 'Signal House - S02E03 - The Call',
            })
        );

        currentPlaylist.set({
            _id: 'stalker-2',
            title: 'Bedroom Portal',
            portalUrl: 'https://bedroom.example.test',
            macAddress: '00:1A:79:65:43:21',
        });
        selectedItem.set({
            id: '40002:season-slice',
            category_id: '22',
            info: { name: 'Second Signal' },
        });
        await stabilize();

        const updatedAdapter = seasonContainer.downloadAdapter();
        expect(updatedAdapter).not.toBe(initialAdapter);
        const updatedCandidate = updatedAdapter?.createCandidate(
            {
                id: '62001',
                episode_num: 1,
                title: 'Pilot',
                custom_sid: 'regular-series',
                season: 4,
                originalCmd: '/media/file_888.mpg',
            } as never,
            '4'
        );
        if (!updatedCandidate) {
            throw new Error('expected a refreshed Stalker download adapter');
        }
        const updatedRequest = await updatedCandidate.prepare();

        expect(fetchLinkToPlay).toHaveBeenLastCalledWith(
            'https://bedroom.example.test',
            '00:1A:79:65:43:21',
            '/media/file_888.mpg',
            1
        );
        expect(updatedRequest).toEqual(
            expect.objectContaining({
                episodeIdentityScope: 'stalker-regular-series',
                playlistId: 'stalker-2',
                seriesXtreamId: 40002,
                xtreamId: 62001,
                title: 'Second Signal - S04E01 - Pilot',
                portalUrl: 'https://bedroom.example.test',
                macAddress: '00:1A:79:65:43:21',
                metadataSnapshot: expect.objectContaining({
                    title: 'Second Signal',
                    providerCategoryId: '22',
                }),
            })
        );
    });

    it('interpolates the episode number for a recently started VOD is_series episode', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: '1',
            info: {
                name: 'VOD Flagged Series',
                description: 'Lazy seasons',
                movie_image: 'vod-series.jpg',
            },
        });
        serialSeasonsResource.set([]);
        vodSeriesSeasonsResource.set([]);

        await stabilize();
        fixture.componentInstance.vodSeriesSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
                episodes: [
                    {
                        id: 'episode-1',
                        series_number: 1,
                        name: 'Pilot',
                    },
                ],
                isLoading: false,
                isExpanded: false,
            },
        ]);
        const episode = fixture.componentInstance.mappedSeasons()['1'][0];
        fixture.componentInstance.episodePlaybackPositions.set(
            new Map([
                [
                    Number(episode.id),
                    {
                        contentXtreamId: Number(episode.id),
                        contentType: 'episode',
                        seriesXtreamId: 50001,
                        positionSeconds: 5,
                        durationSeconds: 100,
                    },
                ],
            ])
        );
        fixture.detectChanges();

        const button: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(
            fixture.componentInstance.quickStartAction()?.labelParams
        ).toEqual({ episode: 1 });
        // « ▶ Lire S01E01 » on one line, the episode in its tooltip.
        expect(button?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        expect(primaryAction()).toEqual({
            code: 'S01E01',
            tooltip: 'S01E01 · Pilot',
        });
        expect(button?.textContent).not.toContain('{{episode}}');
    });

    it('loads the first VOD-series season and starts its first episode from quick start', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: {
                name: 'VOD Flagged Series',
                description: 'Lazy seasons',
                movie_image: 'vod-series.jpg',
            },
        });
        serialSeasonsResource.set([]);
        vodSeriesSeasonsResource.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
        ]);
        fetchVodSeriesEpisodes.mockResolvedValue([
            {
                id: 'episode-10',
                series_number: 10,
                name: 'Finale',
            },
            {
                id: 'episode-1',
                series_number: 1,
                name: 'Pilot',
            },
        ]);

        await stabilize();
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton).not.toBeNull();
        // Season 1 is still to load: its first episode, named all the same.
        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        expect(primaryAction().code).toBe('S01E01');

        quickStartButton?.click();
        await fixture.whenStable();

        expect(fetchVodSeriesEpisodes).toHaveBeenCalledWith(
            '50001',
            'season-1'
        );
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_episode-1.mpg',
            'VOD Flagged Series - Pilot',
            'vod-series.jpg',
            1,
            expect.any(Number),
            undefined
        );
        expect(fixture.componentInstance.inlinePlayback()).toEqual(
            expect.objectContaining({
                contentInfo: expect.objectContaining({
                    seasonNumber: 1,
                    episodeNumber: 1,
                }),
            })
        );
    });

    it('loads an earlier unloaded VOD-series season before showing completed', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: {
                name: 'VOD Flagged Series',
                description: 'Lazy seasons',
                movie_image: 'vod-series.jpg',
            },
        });
        serialSeasonsResource.set([]);
        vodSeriesSeasonsResource.set([
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
            },
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
        ]);
        fetchVodSeriesEpisodes.mockResolvedValue([
            {
                id: 'episode-1',
                series_number: 1,
                name: 'Pilot',
            },
        ]);

        await stabilize();

        fixture.componentInstance.vodSeriesSeasons.set([
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
                episodes: [
                    {
                        id: 'episode-2',
                        series_number: 1,
                        name: 'Second Season Pilot',
                    },
                ],
                isLoading: false,
                isExpanded: false,
            },
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
                episodes: [],
                isLoading: false,
                isExpanded: false,
            },
        ]);
        const watchedEpisode =
            fixture.componentInstance.mappedSeasons()['2'][0];
        const watchedPosition: PlaybackPositionData = {
            contentXtreamId: Number(watchedEpisode.id),
            contentType: 'episode',
            seriesXtreamId: 50001,
            positionSeconds: 95,
            durationSeconds: 100,
        };
        fixture.componentInstance.episodePlaybackPositions.set(
            new Map([[Number(watchedEpisode.id), watchedPosition]])
        );
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton).not.toBeNull();
        expect(quickStartButton?.disabled).toBe(false);
        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        expect(primaryAction().code).toBe('S01E01');

        quickStartButton?.click();
        await fixture.whenStable();

        expect(fetchVodSeriesEpisodes).toHaveBeenCalledWith(
            '50001',
            'season-1'
        );
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_episode-1.mpg',
            'VOD Flagged Series - Pilot',
            'vod-series.jpg',
            1,
            expect.any(Number),
            undefined
        );
    });

    it('passes inline episode metadata and autoplays the loaded episodes, from a season to the next, for VOD is_series playback', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: {
                name: 'VOD Flagged Series',
                description: 'Lazy seasons',
                movie_image: 'vod-series.jpg',
            },
        });
        serialSeasonsResource.set([]);
        vodSeriesSeasonsResource.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
            },
        ]);

        await stabilize();

        fixture.componentInstance.vodSeriesSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
                episodes: [
                    {
                        id: 'episode-1',
                        series_number: 1,
                        name: 'Pilot',
                    },
                    {
                        id: 'episode-2',
                        series_number: 2,
                        name: 'Second',
                    },
                ],
                isLoading: false,
                isExpanded: false,
            },
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
                episodes: [
                    {
                        id: 'episode-3',
                        series_number: 1,
                        name: 'Next Season',
                    },
                ],
                isLoading: false,
                isExpanded: false,
            },
        ]);
        fetchVodSeriesEpisodes.mockClear();

        const seasonOneEpisodes =
            fixture.componentInstance.mappedSeasons()['1'];
        const firstEpisode = seasonOneEpisodes[0];
        const secondEpisode = seasonOneEpisodes[1];
        const seasonTwoEpisode =
            fixture.componentInstance.mappedSeasons()['2'][0];

        fixture.componentInstance.onEpisodeClicked(firstEpisode);
        await fixture.whenStable();
        fixture.detectChanges();

        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;

        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({
                contentInfo: expect.objectContaining({
                    seasonNumber: 1,
                    episodeNumber: 1,
                }),
            })
        );
        expect(inlinePlayer.episodeMetadata()).toEqual({
            label: 'S01E01',
            title: 'Pilot',
            seasonNumber: 1,
            episodeNumber: 1,
        });
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: false,
            canNext: true,
            autoplayEnabled: true,
        });
        expect(inlinePlayer.hearTime()).toBe(
            fixture.componentInstance.handleInlineTimeUpdate
        );
        const firstEpisodeKey = inlinePlayer.playbackSessionKey();
        expect(firstEpisodeKey).not.toBe('');

        seriesAutoplay.set(false);
        fixture.detectChanges();
        inlinePlayer.playbackEnded.emit();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(inlinePlayer.playbackSessionKey()).toBe(firstEpisodeKey);
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: false,
            canNext: true,
            autoplayEnabled: false,
        });

        // DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: the end of a clip sent in
        // place of an episode left at 40 min starts nothing.
        seriesAutoplay.set(true);
        fixture.componentInstance.inlinePlayback.update(
            (playback) => playback && { ...playback, startTime: 2400 }
        );
        fixture.detectChanges();
        inlinePlayer.hearTime()?.({ currentTime: 20, duration: 20 });
        inlinePlayer.playbackEnded.emit();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(inlinePlayer.playbackSessionKey()).toBe(firstEpisodeKey);

        inlinePlayer.hearTime()?.({ currentTime: 2400, duration: 2601 });
        inlinePlayer.playbackEnded.emit();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(resolveVodPlayback).toHaveBeenLastCalledWith(
            '/media/file_episode-2.mpg',
            'VOD Flagged Series - Second',
            'vod-series.jpg',
            2,
            Number(secondEpisode.id),
            undefined
        );
        expect(inlinePlayer.episodeMetadata()).toEqual({
            label: 'S01E02',
            title: 'Second',
            seasonNumber: 1,
            episodeNumber: 2,
        });
        expect(inlinePlayer.seriesNavigation()).toEqual({
            canPrevious: true,
            canNext: true,
            autoplayEnabled: true,
        });
        expect(inlinePlayer.playbackSessionKey()).not.toBe(firstEpisodeKey);

        inlinePlayer.playbackEnded.emit();
        await fixture.whenStable();

        expect(fetchVodSeriesEpisodes).not.toHaveBeenCalled();
        expect(resolveVodPlayback).toHaveBeenLastCalledWith(
            '/media/file_episode-3.mpg',
            'VOD Flagged Series - Next Season',
            'vod-series.jpg',
            1,
            Number(seasonTwoEpisode.id),
            undefined
        );
    });

    it('loads the next unloaded VOD-series season after the loaded season is watched', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: {
                name: 'VOD Flagged Series',
                description: 'Lazy seasons',
                movie_image: 'vod-series.jpg',
            },
        });
        serialSeasonsResource.set([]);
        vodSeriesSeasonsResource.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
            },
        ]);
        fetchVodSeriesEpisodes.mockResolvedValue([
            {
                id: 'episode-2',
                series_number: 1,
                name: 'Second Season Pilot',
            },
        ]);

        await stabilize();

        fixture.componentInstance.vodSeriesSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
                episodes: [
                    {
                        id: 'episode-1',
                        series_number: 1,
                        name: 'Pilot',
                    },
                ],
                isLoading: false,
                isExpanded: false,
            },
            {
                id: 'season-2',
                video_id: '50001',
                season_number: '2',
                name: 'Season 2',
                episodes: [],
                isLoading: false,
                isExpanded: false,
            },
        ]);
        const watchedEpisode =
            fixture.componentInstance.mappedSeasons()['1'][0];
        const watchedPosition: PlaybackPositionData = {
            contentXtreamId: Number(watchedEpisode.id),
            contentType: 'episode',
            seriesXtreamId: 50001,
            positionSeconds: 95,
            durationSeconds: 100,
        };
        fixture.componentInstance.episodePlaybackPositions.set(
            new Map([[Number(watchedEpisode.id), watchedPosition]])
        );
        fixture.detectChanges();

        const quickStartButton: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                '[data-testid="series-quick-start"]'
            );

        expect(quickStartButton).not.toBeNull();
        expect(quickStartButton?.textContent).toContain(
            'PORTALS.DETAIL.PLAY_EPISODE_CODE'
        );
        expect(primaryAction().code).toBe('S02E01');

        quickStartButton?.click();
        await fixture.whenStable();

        expect(fetchVodSeriesEpisodes).toHaveBeenCalledWith(
            '50001',
            'season-2'
        );
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_episode-2.mpg',
            'VOD Flagged Series - Second Season Pilot',
            'vod-series.jpg',
            1,
            expect.any(Number),
            undefined
        );
    });

    it('names its similar row « Séries similaires », as the old series sheet', async () => {
        // fiche-serie.md:84 and :413; the Xtream series sheet says the same.
        await stabilize();

        const rail = fixture.debugElement.query(
            By.directive(SimilarRailComponent)
        );

        expect(rail).not.toBeNull();
        expect((rail.componentInstance as SimilarRailComponent).title()).toBe(
            'XTREAM.SIMILAR_SERIES'
        );
    });
});
