import {
    reflectComponentType,
    signal,
    type WritableSignal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    SeasonDownloadCoordinator,
    type SeasonEpisodeDownloadAdapter,
} from '@iptvnator/portal/shared/data-access';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { DownloadsService, type DownloadItem } from '@iptvnator/services';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PHONE_UPRIGHT_MEDIA } from './phone-upright';
import { SeasonContainerComponent } from './season-container.component';
import {
    EPISODE_ROW_STEP,
    PHONE_PLOT_ROW_STEP,
    PHONE_ROW_STEP,
    SHEET_HEAD_HEIGHT,
} from './season-first-rows';

// The episode list of the selected season: the "now playing / continue"
// highlight, the header counter, the episode menu, the season description
// and the series' poster handed to the rows. The main season-container spec
// sits at the max-lines cap.

function createEpisode(
    overrides: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: '101',
        episode_num: 1,
        title: 'Pilot',
        container_extension: 'mp4',
        info: { duration: '45 min', plot: 'Pilot episode' },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
        ...overrides,
    } as XtreamSerieEpisode;
}

/** Episode identities as a portal adapter builds them (season 1). */
const downloadAdapter: SeasonEpisodeDownloadAdapter = {
    createCandidate(episode, seasonKey) {
        const identity = {
            playlistId: 'playlist-1',
            contentType: 'episode' as const,
            xtreamId: Number(episode.id),
            seriesXtreamId: 20,
            seasonNumber: Number(seasonKey ?? 1),
            episodeNumber: Number(episode.episode_num),
        };
        return {
            identity,
            prepare: async () => ({
                ...identity,
                title: episode.title,
                url: `https://stream.test/${episode.id}`,
            }),
        };
    },
};

function createDownload(
    episode: XtreamSerieEpisode,
    overrides: Partial<DownloadItem>
): DownloadItem {
    return {
        id: Number(episode.id),
        playlistId: 'playlist-1',
        xtreamId: Number(episode.id),
        contentType: 'episode',
        seriesXtreamId: 20,
        seasonNumber: 1,
        episodeNumber: Number(episode.episode_num),
        title: episode.title,
        url: `https://stream.test/${episode.id}`,
        status: 'queued',
        ...overrides,
    };
}

describe('SeasonContainerComponent episode list', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let component: SeasonContainerComponent;
    let downloadsStub: {
        isAvailable: WritableSignal<boolean>;
        hasAuthoritativeDownloadList: WritableSignal<boolean>;
        hasLoadedDownloads: WritableSignal<boolean>;
        downloads: WritableSignal<DownloadItem[]>;
    };

    const setRequiredInputs = (
        seasons: Record<string, XtreamSerieEpisode[]>
    ) => {
        fixture.componentRef.setInput('seasons', seasons);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
    };

    beforeEach(async () => {
        localStorage.removeItem('iptvnator_episode_view_mode');
        downloadsStub = {
            isAvailable: signal(false),
            hasAuthoritativeDownloadList: signal(false),
            hasLoadedDownloads: signal(false),
            downloads: signal<DownloadItem[]>([]),
        };
        await TestBed.configureTestingModule({
            imports: [
                NoopAnimationsModule,
                SeasonContainerComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DownloadsService,
                    useValue: downloadsStub,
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

    it('defaults to the list view', () => {
        setRequiredInputs({ '1': [createEpisode()] });
        fixture.detectChanges();

        expect(component.viewMode()).toBe('list');
        expect(
            fixture.nativeElement.querySelector(
                '.episodes-list .episode-list-item'
            )
        ).not.toBeNull();
    });

    // Hugo, 20 Nov 2026 at 04:11: no count of what he watched, anywhere. The
    // old sheet's seasons carry their episode count ("Season 1 6"), so the
    // header adds none while the tabs show; its « Episodes » is for screen
    // readers only.
    it('counts no watched episode, and leaves the episode count to the season tabs', () => {
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [
                    102,
                    {
                        contentXtreamId: 102,
                        contentType: 'episode',
                        positionSeconds: 2700,
                        durationSeconds: 2700,
                    } as PlaybackPositionData,
                ],
            ])
        );
        setRequiredInputs({
            '1': [
                createEpisode(),
                createEpisode({ id: '102', episode_num: 2 }),
            ],
        });
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('.section-header__count')).toBeNull();
        expect(host.textContent).not.toContain('WATCHED_COUNT');
        expect(
            host.querySelector('[data-test-id="episodes-heading"]')?.classList
        ).toContain('section-header__title--hidden');
    });

    describe('the episodes on disk (Aurora, Serie.html)', () => {
        const episodes = [
            createEpisode(),
            createEpisode({ id: '102', episode_num: 2, title: 'Two' }),
            createEpisode({ id: '103', episode_num: 3, title: 'Three' }),
        ];
        const headerCount = (): string =>
            fixture.nativeElement
                .querySelector('.section-header__count')
                ?.textContent.trim();
        // The old sheet's `.serieDisque`, at the row's far end
        // (SeriesDetailPage.tsx:857-861): N of the season's M episodes.
        const onDisk = (): HTMLElement | null =>
            fixture.nativeElement.querySelector(
                '.section-header__end [data-testid="episodes-on-disk"]'
            );

        beforeEach(() => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('en', {
                PORTALS: {
                    EPISODE_COUNT_OTHER: '{{count}} episodes',
                    EPISODES_ON_DISK_OF_ONE:
                        '{{count}} episode of {{total}} is on your disk',
                    EPISODES_ON_DISK_OF_OTHER:
                        '{{count}} episodes of {{total}} are on your disk',
                },
            });
            translate.use('en');
            downloadsStub.isAvailable.set(true);
            downloadsStub.hasAuthoritativeDownloadList.set(true);
            downloadsStub.hasLoadedDownloads.set(true);
            // Only the playable file counts: a queued one and a finished one
            // whose file is gone are not on the disk.
            downloadsStub.downloads.set([
                createDownload(episodes[0], { status: 'queued' }),
                createDownload(episodes[1], {
                    status: 'completed',
                    fileAvailability: 'available',
                    filePath: '/downloads/two.mp4',
                }),
                createDownload(episodes[2], {
                    status: 'completed',
                    fileAvailability: 'missing',
                }),
            ]);
            fixture.componentRef.setInput('downloadAdapter', downloadAdapter);
        });

        it('says how many of the season episodes are on the disk, at the far end, and never the watched ones', () => {
            const watched = (id: number): [number, PlaybackPositionData] => [
                id,
                {
                    contentXtreamId: id,
                    contentType: 'episode',
                    positionSeconds: 2700,
                    durationSeconds: 2700,
                } as PlaybackPositionData,
            ];
            fixture.componentRef.setInput(
                'playbackPositions',
                new Map([watched(101), watched(103)])
            );
            setRequiredInputs({ '1': episodes });
            fixture.detectChanges();

            expect(component.downloadPresenter.onDiskEpisodeCount()).toBe(1);
            expect(onDisk()?.textContent?.trim()).toBe(
                '1 episode of 3 is on your disk'
            );
            // The tabs carry « 3 »: no header count, so no « watched ».
            expect(headerCount()).toBeUndefined();
            expect(fixture.nativeElement.textContent).not.toMatch(/watched/i);
        });

        it('says it in the plural for two episodes on the disk', () => {
            downloadsStub.downloads.set([
                createDownload(episodes[1], {
                    status: 'completed',
                    fileAvailability: 'available',
                    filePath: '/downloads/two.mp4',
                }),
                createDownload(episodes[2], {
                    status: 'completed',
                    fileAvailability: 'available',
                    filePath: '/downloads/three.mp4',
                }),
            ]);
            setRequiredInputs({ '1': episodes });
            fixture.detectChanges();

            expect(onDisk()?.textContent?.trim()).toBe(
                '2 episodes of 3 are on your disk'
            );
        });

        it('says nothing about the disk while downloads are not shown', () => {
            fixture.componentRef.setInput('downloadsEnabled', false);
            setRequiredInputs({ '1': episodes });
            fixture.detectChanges();

            expect(component.downloadPresenter.onDiskEpisodeCount()).toBe(0);
            expect(onDisk()).toBeNull();
            expect(headerCount()).toBeUndefined();
        });
    });

    it('highlights the most recently watched unfinished episode when nothing plays', () => {
        const position = (
            contentXtreamId: number,
            positionSeconds: number,
            updatedAt: string
        ): PlaybackPositionData => ({
            contentXtreamId,
            contentType: 'episode',
            positionSeconds,
            durationSeconds: 2700,
            updatedAt,
        });
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [101, position(101, 600, '2026-10-01T10:00:00Z')],
                [102, position(102, 900, '2026-10-02T10:00:00Z')],
                [103, position(103, 2690, '2026-10-03T10:00:00Z')],
            ])
        );
        setRequiredInputs({
            '1': [
                createEpisode(),
                createEpisode({ id: '102', episode_num: 2 }),
                createEpisode({ id: '103', episode_num: 3 }),
            ],
        });
        fixture.detectChanges();

        expect(component.currentEpisodeId()).toBe(102);
        const current = fixture.nativeElement.querySelectorAll(
            '.episode-item--current'
        );
        expect(current.length).toBe(1);
        expect(current[0].getAttribute('data-episode-id')).toBe('102');
    });

    // 3R-LECTEURS-P18F-2-3: no episode opens or plays in MPV/VLC any more, so
    // the container takes neither `openingEpisodeId` nor `activeEpisodeId`:
    // a row's marks come from the app's own player alone.
    it('takes no MPV/VLC episode inputs: a row plays from the app alone, never « opening » (3R-LECTEURS-P18F-2-3)', () => {
        const inputs = reflectComponentType(
            SeasonContainerComponent
        )?.inputs.map((input) => input.propName);
        expect(inputs).toContain('playingEpisodeId');
        expect(inputs).not.toContain('openingEpisodeId');
        expect(inputs).not.toContain('activeEpisodeId');

        fixture.componentRef.setInput('playingEpisodeId', 101);
        setRequiredInputs({ '1': [createEpisode()] });
        fixture.detectChanges();
        const item = fixture.nativeElement.querySelector(
            '.episode-item'
        ) as HTMLElement;
        expect(item.classList).toContain('episode-item--playing');
        expect(item.classList).not.toContain('episode-item--launching');
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the episode its host is starting
    // in the app spins on its row and takes no second click; handed to the
    // player, it spins on over the equalizer until the host drops it (its
    // first picture), as a channel does in Direct.
    it('spins the starting episode on its row, takes no second click, until its host drops it (3R-EPISODE-ROND-DEMARRAGE-F4)', () => {
        const played: XtreamSerieEpisode[] = [];
        component.episodeClicked.subscribe((episode) => played.push(episode));
        setRequiredInputs({
            '1': [
                createEpisode(),
                createEpisode({ id: '102', episode_num: 2, title: 'Next' }),
            ],
        });
        fixture.componentRef.setInput('startingEpisodeId', 101);
        fixture.detectChanges();

        const [first, second] = Array.from(
            fixture.nativeElement.querySelectorAll('.episode-item')
        ) as HTMLElement[];
        const target = (item: HTMLElement) =>
            item.querySelector(
                '[data-testid="episode-play-target"]'
            ) as HTMLButtonElement;
        expect(first.classList).toContain('episode-item--launching');
        expect(first.querySelector('mat-progress-spinner')).not.toBeNull();
        expect(target(first).getAttribute('aria-disabled')).toBe('true');
        expect(second.classList).not.toContain('episode-item--launching');
        expect(second.querySelector('mat-progress-spinner')).toBeNull();

        target(first).click();
        expect(played).toEqual([]);
        target(second).click();
        expect(played.map((episode) => episode.id)).toEqual(['102']);

        fixture.componentRef.setInput('playingEpisodeId', 101);
        fixture.detectChanges();
        expect(first.classList).toContain('episode-item--playing');
        expect(first.classList).toContain('episode-item--launching');
        expect(first.querySelector('mat-progress-spinner')).not.toBeNull();

        fixture.componentRef.setInput('startingEpisodeId', null);
        fixture.detectChanges();
        expect(first.classList).toContain('episode-item--playing');
        expect(first.classList).not.toContain('episode-item--launching');
        expect(first.querySelector('mat-progress-spinner')).toBeNull();
        expect(target(first).getAttribute('aria-disabled')).toBeNull();
        target(first).click();
        expect(played.map((episode) => episode.id)).toEqual(['102', '101']);
    });

    it('plays from the beginning through the episode menu', () => {
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [
                    101,
                    {
                        contentXtreamId: 101,
                        contentType: 'episode',
                        positionSeconds: 600,
                        durationSeconds: 2700,
                    } as PlaybackPositionData,
                ],
            ])
        );
        const restarted: XtreamSerieEpisode[] = [];
        component.episodeRestartRequested.subscribe((episode) =>
            restarted.push(episode)
        );
        // The menu is built at the click: a season built one per episode.
        const icons = jest.spyOn(
            TestBed.inject(MatIconRegistry),
            'getNamedSvgIcon'
        );
        setRequiredInputs({ '1': [createEpisode()] });
        fixture.detectChanges();
        expect(icons).toHaveBeenCalledWith('more_horiz', '');
        expect(icons).not.toHaveBeenCalledWith('info_outline', '');

        (
            fixture.nativeElement.querySelector(
                '[data-testid="episode-more-button"]'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        expect(icons).toHaveBeenCalledWith('info_outline', '');
        (
            document.querySelector(
                '[data-testid="episode-play-from-beginning"]'
            ) as HTMLButtonElement
        ).click();

        expect(restarted.map((episode) => episode.id)).toEqual(['101']);
    });
    // C228 d: « Sur la télé » in an episode's « ⋯ » menu, where the page can
    // reach a TV; the click sends the episode up, nothing else.
    it('offers « Sur la télé » in the episode menu only where a TV can be reached', () => {
        const openMenu = () => {
            (
                fixture.nativeElement.querySelector(
                    '[data-testid="episode-more-button"]'
                ) as HTMLButtonElement
            ).click();
            fixture.detectChanges();
        };
        const sent: XtreamSerieEpisode[] = [];
        component.episodeCastRequested.subscribe((episode) =>
            sent.push(episode)
        );
        setRequiredInputs({ '1': [createEpisode()] });
        fixture.detectChanges();
        openMenu();
        expect(
            document.querySelector('[data-testid="episode-send-to-tv"]')
        ).toBeNull();
        (
            document.querySelector('.cdk-overlay-backdrop') as HTMLElement
        )?.click();
        fixture.detectChanges();

        fixture.componentRef.setInput('castAvailable', true);
        fixture.detectChanges();
        openMenu();
        const send = document.querySelector(
            '[data-testid="episode-send-to-tv"]'
        ) as HTMLButtonElement;
        expect(send.textContent).toContain('CAST.SEND');
        send.click();
        expect(sent.map((episode) => episode.id)).toEqual(['101']);
    });
    it('drops a season description that repeats the series description', () => {
        const series = 'The series plot. It goes on.';
        fixture.componentRef.setInput('seriesDescription', series);
        fixture.componentRef.setInput('seasonDescriptions', {
            '1': 'The series plot.',
            '2': 'A season of its own.',
        });
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [createEpisode({ id: '201' })],
        });
        component.selectSeason('1');
        fixture.detectChanges();

        expect(component.selectedSeasonDescription()).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="season-description"]'
            )
        ).toBeNull();

        component.selectSeason('2');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="season-description"]'
            )?.textContent
        ).toContain('A season of its own.');
    });

    // 4.4 point 12 (Hugo, 24 Nov 2026 at 20:23): a row without its own
    // still shows the series' poster, as the old sheet (fiche-serie.md:70-71).
    it('hands the series’ poster to every row', () => {
        fixture.componentRef.setInput('seriesPosterUrl', 'series-poster.jpg');
        setRequiredInputs({
            '1': [
                createEpisode({
                    info: { movie_image: 'still-1.jpg', plot: 'One.' } as never,
                }),
                createEpisode({
                    id: '102',
                    episode_num: 2,
                    info: { movie_image: '', plot: 'Two.' } as never,
                }),
            ],
        });
        fixture.detectChanges();

        const sources = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.episode-item__thumb img'
            ) as NodeListOf<HTMLImageElement>,
            (image) => image.getAttribute('src')
        );
        expect(sources).toEqual(['still-1.jpg', 'series-poster.jpg']);
    });

    // The lock of the cause: a series' sheet built every row of its season,
    // each with three tooltips and a menu, before its first image.
    describe('the rows it builds first (5-FICHES-EPISODES-SOUS-L-ECRAN-F4)', () => {
        const season = (length: number, first = 1) =>
            Array.from({ length }, (_, index) =>
                createEpisode({
                    id: String(first + index),
                    episode_num: index + 1,
                })
            );
        /** jsdom's window: 768 px, the sheet's head and four rows. */
        const SHOWN = 4;
        const matchMedia = window.matchMedia;
        let frames: FrameRequestCallback[];

        beforeEach(() => {
            jest.useFakeTimers();
            frames = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => frames.push(callback)
            );
        });

        afterEach(() => {
            fixture.destroy();
            jest.restoreAllMocks();
            jest.useRealTimers();
            window.matchMedia = matchMedia;
        });

        const host = () => fixture.nativeElement as HTMLElement;
        const rows = () =>
            Array.from(host().querySelectorAll<HTMLElement>('.episode-item'));
        const waitingRows = () =>
            host().querySelectorAll('[data-testid="episode-skeleton"]');
        const room = () =>
            host().querySelector<HTMLElement>('.episodes-room')?.style.height;

        /** The place of the rows still to build starts `top` px down the window. */
        function roomAt(top: number): void {
            jest.spyOn(
                Element.prototype,
                'getBoundingClientRect'
            ).mockReturnValue({
                top,
                bottom: top,
                left: 0,
                right: 0,
                width: 0,
                height: 0,
            } as DOMRect);
        }
        function open(episodes = season(24)): void {
            setRequiredInputs({ '1': episodes });
            fixture.detectChanges();
        }
        function wait(waiting: boolean): void {
            fixture.componentRef.setInput('isLoading', waiting);
        }
        /** The frame's callbacks, which run before the image is drawn. */
        function runFrame(): void {
            frames.splice(0).forEach((frame) => frame(0));
            fixture.detectChanges();
        }
        function drawFirstImage(): void {
            runFrame();
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
        }

        it('builds those the window shows, the room of the others kept, and the others twelve an image once the first is drawn', () => {
            roomAt(window.innerHeight);
            open();
            const first = rows();
            expect(first).toHaveLength(SHOWN);
            expect(room()).toBe('2020px');

            runFrame();
            expect(rows()).toHaveLength(SHOWN);

            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN + 12);
            expect(room()).toBe('808px');

            drawFirstImage();
            const all = rows();
            expect(all.map((row) => row.dataset['episodeId'])).toEqual(
                season(24).map(({ id }) => id)
            );
            // The first ones are the same elements: nothing is drawn twice.
            expect(first.every((row, index) => row === all[index])).toBe(true);
            expect(room()).toBeUndefined();
        });

        it('builds within the image under way those whose place the window shows, then the others', () => {
            // Two rows and a bit of a third.
            roomAt(window.innerHeight - 2 * EPISODE_ROW_STEP - 1);
            open();
            expect(rows()).toHaveLength(SHOWN);

            // Not left to a render that would come after the image.
            frames.splice(0).forEach((frame) => frame(0));
            expect(rows()).toHaveLength(SHOWN + 3);
            expect(room()).toBe('1717px');

            roomAt(window.innerHeight);
            fixture.detectChanges();
            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN + 3 + 12);
        });

        // 5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4
        it('keeps the others for after the first picture of the episode that starts, but those the window comes to show', () => {
            roomAt(window.innerHeight);
            fixture.componentRef.setInput('pictureAwaited', true);
            open(season(60));
            drawFirstImage();
            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN);

            // Moved, but no row to build in the window.
            host().dispatchEvent(new Event('scroll'));
            expect(rows()).toHaveLength(SHOWN);

            // Not left to a render that would come after the image.
            roomAt(window.innerHeight - 1);
            host().dispatchEvent(new Event('scroll'));
            expect(rows()).toHaveLength(SHOWN + 12);
            // Twenty rows and a bit of another.
            roomAt(window.innerHeight - 20 * EPISODE_ROW_STEP - 1);
            window.dispatchEvent(new Event('resize'));
            expect(rows()).toHaveLength(SHOWN + 12 + 21);

            roomAt(window.innerHeight);
            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN + 12 + 21);
            fixture.componentRef.setInput('pictureAwaited', false);
            fixture.detectChanges();
            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN + 12 + 21 + 12);
            drawFirstImage();
            expect(rows()).toHaveLength(60);
            expect(room()).toBeUndefined();
        });

        it('builds a season two rows longer than the window at once', () => {
            open(season(SHOWN + 2));
            expect(rows()).toHaveLength(SHOWN + 2);
            expect(room()).toBeUndefined();
        });

        it('builds the waiting rows the window shows, never the others, then the rows as at an opening', () => {
            roomAt(window.innerHeight);
            wait(true);
            open();
            expect(waitingRows()).toHaveLength(SHOWN);
            expect(room()).toBe('2020px');
            drawFirstImage();
            drawFirstImage();
            expect(waitingRows()).toHaveLength(SHOWN);

            wait(false);
            fixture.detectChanges();
            expect(waitingRows()).toHaveLength(0);
            expect(rows()).toHaveLength(SHOWN);
            expect(room()).toBe('2020px');
            runFrame();
            expect(rows()).toHaveLength(SHOWN);
            drawFirstImage();
            expect(rows()).toHaveLength(SHOWN + 12);
        });

        it('builds within the first image the waiting rows whose place the window shows, never every one', () => {
            roomAt(window.innerHeight - 1);
            wait(true);
            open(season(300));
            expect(waitingRows()).toHaveLength(SHOWN);
            runFrame();
            expect(waitingRows()).toHaveLength(SHOWN + 1);
            expect(room()).toBe(`${(300 - SHOWN - 1) * EPISODE_ROW_STEP}px`);
        });

        it.each(['scroll', 'resize'])(
            'builds the waiting rows a %s comes to show, never every one, and the rows that replace them as at an opening',
            (move) => {
                // The sheet's own scroll does not bubble.
                const moves = () =>
                    (move === 'scroll' ? host() : window).dispatchEvent(
                        new Event(move)
                    );
                roomAt(window.innerHeight);
                wait(true);
                open();
                drawFirstImage();

                // Moved, but no row to build in the window: its player opens.
                moves();
                expect(waitingRows()).toHaveLength(SHOWN);

                roomAt(window.innerHeight - 1);
                moves();
                expect(waitingRows()).toHaveLength(SHOWN + 12);
                expect(room()).toBe('808px');

                wait(false);
                fixture.detectChanges();
                expect(rows()).toHaveLength(SHOWN);
                expect(room()).toBe('2020px');
            }
        );

        it('starts a season chosen later with as many rows as the one before it had', () => {
            roomAt(window.innerHeight);
            setRequiredInputs({
                '1': season(24),
                '2': season(60, 201),
                '3': season(SHOWN, 301),
            });
            fixture.detectChanges();
            drawFirstImage();
            drawFirstImage();
            const before = rows();
            expect(before).toHaveLength(24);

            component.selectSeason('2');
            fixture.detectChanges();
            // The same elements, with the other season's episodes.
            const after = rows();
            expect(after).toHaveLength(24);
            expect(after.every((row, at) => row === before[at])).toBe(true);
            expect(after[0].dataset['episodeId']).toBe('201');
            expect(room()).toBe('3636px');
            drawFirstImage();
            expect(rows()).toHaveLength(24 + 12);

            component.selectSeason('3');
            fixture.detectChanges();
            expect(rows()).toHaveLength(SHOWN);
            component.selectSeason('2');
            fixture.detectChanges();
            expect(rows()).toHaveLength(SHOWN);
        });

        it('builds the grid whole', () => {
            localStorage.setItem('iptvnator_episode_view_mode', 'grid');
            open();
            expect(rows()).toHaveLength(24);
            expect(room()).toBeUndefined();

            // Back to the list, those already there stay.
            component.setViewMode('list');
            fixture.detectChanges();
            expect(rows()).toHaveLength(24);
        });

        // The lock of the cause (5-TEL-OUVRIR-FICHE-LENT-F5): the whole
        // season was built in the image of the touch.
        it('builds those a phone held upright shows, by its own heights, then the others', () => {
            fixture.destroy();
            window.matchMedia = ((media: string) => ({
                matches: media === PHONE_UPRIGHT_MEDIA,
                media,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            })) as unknown as typeof window.matchMedia;
            fixture = TestBed.createComponent(SeasonContainerComponent);
            // Two of its rows, the shortest there are, and a bit of a third.
            roomAt(window.innerHeight - 2 * PHONE_ROW_STEP - 1);
            open();
            // jsdom's window: 768 px, the phone's head and two rows.
            expect(rows()).toHaveLength(2);
            expect(room()).toBe(`${22 * PHONE_PLOT_ROW_STEP}px`);

            frames.splice(0).forEach((frame) => frame(0));
            expect(rows()).toHaveLength(2 + 3);

            roomAt(window.innerHeight);
            fixture.detectChanges();
            drawFirstImage();
            expect(rows()).toHaveLength(2 + 3 + 12);
            drawFirstImage();
            expect(rows()).toHaveLength(24);
            expect(room()).toBeUndefined();
        });

        it('leaves nothing behind when its sheet goes before the first image', () => {
            roomAt(window.innerHeight);
            const cancelled = jest.spyOn(window, 'cancelAnimationFrame');
            open();
            expect(frames).toHaveLength(1);
            fixture.destroy();
            expect(cancelled).toHaveBeenCalledWith(1);

            frames = [];
            fixture = TestBed.createComponent(SeasonContainerComponent);
            open();
            const timer = jest.spyOn(window, 'setTimeout');
            const stop = jest.spyOn(window, 'clearTimeout');
            frames.splice(0).forEach((frame) => frame(0));
            expect(timer).toHaveBeenCalledTimes(1);
            fixture.destroy();
            expect(stop).toHaveBeenCalledWith(timer.mock.results[0].value);

            const removed = jest.spyOn(window, 'removeEventListener');
            fixture = TestBed.createComponent(SeasonContainerComponent);
            wait(true);
            open();
            fixture.destroy();
            expect(removed.mock.calls.map(([move]) => move)).toEqual(
                expect.arrayContaining(['scroll', 'resize'])
            );
        });

        it('knows the heights the sheets give the head and a row', () => {
            const sheet = (path: string) =>
                readFileSync(
                    resolve(process.cwd(), 'libs/ui/components/src/lib', path),
                    'utf8'
                );
            expect(sheet('content-hero/content-hero.component.scss')).toContain(
                `height: calc(${SHEET_HEAD_HEIGHT}px + `
            );

            const items = sheet('season-container/episode-item.component.scss');
            const row = items.slice(
                items.indexOf(':host(.episode-list-item) {')
            );
            expect(row).toMatch(
                /^[^}]*padding: 8px 18px 8px var\(--ep-row-start\);\s*border-bottom: 1px solid/
            );
            const still =
                /\.episode-item__thumb \{[^}]*?\bheight: (\d+)px/.exec(
                    row
                )?.[1];
            expect(Number(still) + 2 * 8 + 1).toBe(EPISODE_ROW_STEP);

            // A phone held upright: its still, its plot, and what parts two rows.
            const upright = sheet('season-container/episode-item.phone.scss');
            const phoneStill =
                /\.episode-item__thumb \{[^}]*?\bheight: (\d+)px/.exec(
                    upright
                )?.[1];
            const gap =
                /\.episodes-list:not\(\.episodes-list--bare\) \{\s*gap: (\d+)px/.exec(
                    sheet('season-container/season-container.component.scss')
                )?.[1];
            expect(Number(phoneStill) + Number(gap)).toBe(PHONE_ROW_STEP);
            const [, above, size, line, lines] =
                /\.episode-item__description \{[^}]*?margin-top: (\d+)px;[^}]*?font-size: (\d+)px;\s*line-height: ([\d.]+);[^}]*?-webkit-line-clamp: (\d+)/.exec(
                    upright
                ) ?? [];
            expect(
                Math.round(
                    PHONE_ROW_STEP +
                        Number(above) +
                        Number(lines) * Number(size) * Number(line)
                )
            ).toBe(PHONE_PLOT_ROW_STEP);
        });
    });
});
