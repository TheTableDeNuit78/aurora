import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService } from '@iptvnator/services';
import { SeasonContainerComponent } from './season-container.component';

// Season-scope coverage for the season watched toggle of the hero "…" menu;
// the series scope lives in season-container.series-watch.spec.ts. These
// cases left season-container.component.spec.ts at the max-lines cap.

function createEpisode(
    overrides: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: '101',
        episode_num: 1,
        title: 'Pilot',
        container_extension: 'mp4',
        info: {
            duration: '45 min',
            plot: 'Pilot episode',
            movie_image: 'https://example.com/poster.jpg',
        },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
        ...overrides,
    };
}

describe('SeasonContainerComponent season watched toggle', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let component: SeasonContainerComponent;

    const setRequiredInputs = (
        seasons: Record<string, XtreamSerieEpisode[]>
    ) => {
        fixture.componentRef.setInput('seasons', seasons);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.componentRef.setInput('isLoading', false);
    };

    beforeEach(async () => {
        localStorage.removeItem('iptvnator_episode_view_mode');
        await TestBed.configureTestingModule({
            imports: [
                NoopAnimationsModule,
                SeasonContainerComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(false),
                        hasAuthoritativeDownloadList: signal(false),
                        hasLoadedDownloads: signal(false),
                        downloads: signal([]),
                    },
                },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                SeasonDownloadCoordinator,
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(SeasonContainerComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        localStorage.removeItem('iptvnator_episode_view_mode');
    });

    // The Stalker-style '45 min' format parses to 2700 seconds.
    const PARSED_DURATION = 2700;
    const parseableInfo = {
        duration: '45 min',
        plot: 'Pilot episode',
        movie_image: 'https://example.com/poster.jpg',
    };

    const watchedPosition = (contentXtreamId: number) => ({
        contentXtreamId,
        contentType: 'episode' as const,
        seriesXtreamId: 20,
        positionSeconds: 100,
        durationSeconds: 100,
        playlistId: 'playlist-1',
    });

    /**
     * The season toggle as the hero "…" menu presents it: the presenter
     * owns label, count, disabled state and the click.
     */
    const toggleButton = () => {
        const presenter = component.watchPresenter;
        if (!presenter.seasonWatchToggleVisible()) {
            return null;
        }
        const fullyWatched = presenter.selectedSeasonFullyWatched();
        const count = presenter.seasonWatchEligibleCount();
        return {
            textContent: fullyWatched
                ? 'Mark season as unwatched'
                : `Mark season as watched (${count})`,
            icon: fullyWatched ? 'remove_done' : 'done_all',
            disabled:
                component.seasonWatchBatchRunning() ||
                (!fullyWatched && count === 0),
            click: () => presenter.toggleSeasonWatched(),
        };
    };

    const threeEpisodes = () => ({
        '1': [
            createEpisode({ info: parseableInfo }),
            createEpisode({
                id: '102',
                episode_num: 2,
                info: parseableInfo,
            }),
            createEpisode({
                id: '103',
                episode_num: 3,
                info: parseableInfo,
            }),
        ],
    });

    it('emits watched requests only for unwatched episodes with parsed durations', () => {
        const emitted: unknown[] = [];
        component.seasonPlaybackToggleRequested.subscribe((request) =>
            emitted.push(request)
        );
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([[101, watchedPosition(101)]])
        );
        fixture.detectChanges();

        const button = toggleButton();
        expect(button?.textContent).toContain('Mark season as watched (2)');
        button?.click();

        expect(emitted).toEqual([
            {
                seasonKey: '1',
                markWatched: true,
                requests: [
                    {
                        contentXtreamId: 102,
                        nextPosition: expect.objectContaining({
                            contentXtreamId: 102,
                            contentType: 'episode',
                            seriesXtreamId: 20,
                            seasonNumber: 1,
                            episodeNumber: 2,
                            positionSeconds: PARSED_DURATION,
                            durationSeconds: PARSED_DURATION,
                            playlistId: 'playlist-1',
                        }),
                    },
                    {
                        contentXtreamId: 103,
                        nextPosition: expect.objectContaining({
                            contentXtreamId: 103,
                            episodeNumber: 3,
                        }),
                    },
                ],
            },
        ]);
    });

    it('flips to unwatch and emits null positions for every episode when the season is fully watched', () => {
        const emitted: {
            markWatched: boolean;
            requests: { contentXtreamId: number; nextPosition: unknown }[];
        }[] = [];
        component.seasonPlaybackToggleRequested.subscribe((request) =>
            emitted.push(request)
        );
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [101, watchedPosition(101)],
                [102, watchedPosition(102)],
                [103, watchedPosition(103)],
            ])
        );
        fixture.detectChanges();

        const button = toggleButton();
        expect(button?.textContent).toContain('Mark season as unwatched');
        expect(button?.icon).toBe('remove_done');
        button?.click();

        expect(emitted).toHaveLength(1);
        expect(emitted[0].markWatched).toBe(false);
        expect(
            emitted[0].requests.map((request) => [
                request.contentXtreamId,
                request.nextPosition,
            ])
        ).toEqual([
            [101, null],
            [102, null],
            [103, null],
        ]);
    });

    it('never bulk-marks the playing episode and disables an empty action', () => {
        const emitted: {
            requests: { contentXtreamId: number }[];
        }[] = [];
        component.seasonPlaybackToggleRequested.subscribe((request) =>
            emitted.push(request)
        );
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput('playingEpisodeId', 102);
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([[101, watchedPosition(101)]])
        );
        fixture.detectChanges();

        const button = toggleButton();
        // 103 is the only markable episode: 101 watched, 102 playing.
        expect(button?.textContent).toContain('Mark season as watched (1)');
        button?.click();
        expect(emitted[0].requests.map((item) => item.contentXtreamId)).toEqual(
            [103]
        );

        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [101, watchedPosition(101)],
                [103, watchedPosition(103)],
            ])
        );
        fixture.detectChanges();
        expect(toggleButton()?.disabled).toBe(true);
    });

    it('disables the toggle and reports busy while the host batch is running', () => {
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput('seasonWatchBatchRunning', true);
        fixture.detectChanges();

        const button = toggleButton();
        expect(button?.disabled).toBe(true);
        expect(component.seasonWatchBatchRunning()).toBe(true);
    });

    it('hides the toggle without a playlist id and on empty seasons', () => {
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput('playlistId', '');
        fixture.detectChanges();
        expect(toggleButton()).toBeNull();

        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.componentRef.setInput('seasons', {});
        fixture.detectChanges();
        expect(toggleButton()).toBeNull();
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4: the episode starting in the app plays
    // in a moment and would overwrite a full-progress row just the same.
    it('never bulk-marks the starting episode either (3R-EPISODE-ROND-DEMARRAGE-F4)', () => {
        const emitted: {
            requests: { contentXtreamId: number }[];
        }[] = [];
        component.seasonPlaybackToggleRequested.subscribe((request) =>
            emitted.push(request)
        );
        setRequiredInputs(threeEpisodes());
        fixture.componentRef.setInput('playingEpisodeId', 102);
        fixture.componentRef.setInput('startingEpisodeId', 103);
        fixture.detectChanges();

        const button = toggleButton();
        // 101 is the only markable episode: 102 playing, 103 starting.
        expect(button?.textContent).toContain('Mark season as watched (1)');
        button?.click();
        expect(emitted[0].requests.map((item) => item.contentXtreamId)).toEqual(
            [101]
        );
    });
});
