import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { PortalInlinePlayerComponent as PortalInlinePlayerComponentInstance } from './portal-inline-player.component';

jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));

jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

@Component({
    selector: 'app-web-player-view',
    standalone: true,
    template: '<div data-test-id="stub-web-player-view"></div>',
})
class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly streamUrl = input.required<string>();
    readonly title = input('');
    readonly mediaTitle = input<unknown>(null);
    readonly upNext = input<unknown>(null);
    readonly playback = input<unknown>(null);
    readonly volume = input(1);
    readonly playerOverride = input<unknown>(null);
    readonly startTime = input(0);
    readonly seriesNavigation = input<unknown>(null);
    readonly alternativeSources = input<unknown[]>([]);
    readonly timeUpdate = output<{ currentTime: number; duration: number }>();
    readonly externalFallbackRequested = output<unknown>();
    readonly alternativeSourceRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

describe('PortalInlinePlayerComponent up next rail', () => {
    let PortalInlinePlayerComponent: typeof import('./portal-inline-player.component').PortalInlinePlayerComponent;
    let WebPlayerViewComponent: typeof import('../web-player-view/web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<PortalInlinePlayerComponentInstance>;
    let component: PortalInlinePlayerComponentInstance;

    beforeAll(async () => {
        ({ PortalInlinePlayerComponent } =
            await import('./portal-inline-player.component'));
        ({ WebPlayerViewComponent } =
            await import('../web-player-view/web-player-view.component'));
    });

    afterEach(() => {
        fixture?.destroy();
    });

    async function setup(
        railEnabled: boolean,
        player = 'videojs',
        cardEnabled = true
    ) {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        player: signal(player),
                        playerAmbientMode: signal(false),
                        playerUpNextRail: signal(railEnabled),
                        playerUpNextCard: signal(cardEnabled),
                        stripCountryPrefix: signal(false),
                    },
                },
            ],
        })
            .overrideComponent(PortalInlinePlayerComponent, {
                remove: { imports: [WebPlayerViewComponent] },
                add: { imports: [StubWebPlayerViewComponent] },
            })
            .compileComponents();

        fixture = TestBed.createComponent(PortalInlinePlayerComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('playbackSessionKey', 'up-next-key');
    }

    const railEl = () =>
        fixture.nativeElement.querySelector('app-up-next-rail');

    const seriesPlayback = {
        streamUrl: 'https://example.com/episode.mp4',
        title: 'Some Show',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 12,
            contentType: 'episode',
        },
    };

    const upNextItems = [
        {
            id: 12,
            label: 'S01E02',
            title: 'Episode 2',
            thumbnailUrl: null,
            progressPercent: 40,
            isPlaying: true,
            episode: { id: '12' },
        },
        {
            id: 13,
            label: 'S01E03',
            title: 'Episode 3',
            thumbnailUrl: null,
            progressPercent: null,
            isPlaying: false,
            episode: { id: '13' },
        },
    ];

    it('hands the episode after the playing one to the player as "up next"', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        fixture.componentRef.setInput('seriesNavigation', {
            canPrevious: true,
            canNext: true,
            autoplayEnabled: true,
        });
        fixture.detectChanges();

        expect(component.playerUpNext()).toEqual({
            label: 'S01E03',
            title: 'Episode 3',
            thumbnailUrl: null,
            progressPercent: null,
            showCountdown: true,
        });

        // The last episode of the list has nothing after it.
        fixture.componentRef.setInput('upNextEpisodes', [
            { ...upNextItems[1], isPlaying: true },
        ]);
        fixture.detectChanges();
        expect(component.playerUpNext()).toBeNull();

        // Only episodes get a card: a movie never has a "next".
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        fixture.componentRef.setInput('playback', {
            ...seriesPlayback,
            contentInfo: {
                ...seriesPlayback.contentInfo,
                contentType: 'movie',
            },
        });
        fixture.detectChanges();
        expect(component.playerUpNext()).toBeNull();
    });

    it('hands no "up next" card to the player when the setting is off', async () => {
        await setup(true, 'videojs', false);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        fixture.detectChanges();

        expect(component.playerUpNext()).toBeNull();
    });

    it('plays the next season through the rail path once the season is over', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        const selected = jest.fn();
        const next = jest.fn();
        component.upNextEpisodeSelected.subscribe(selected);
        component.nextEpisodeRequested.subscribe(next);

        fixture.componentRef.setInput('seriesNavigation', {
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        fixture.detectChanges();
        expect(component.playerUpNext()?.showCountdown).toBe(false);
        component.onNextEpisodeRequested();
        expect(selected).toHaveBeenCalledWith(upNextItems[1]);
        expect(next).not.toHaveBeenCalled();

        fixture.componentRef.setInput('seriesNavigation', {
            canPrevious: true,
            canNext: true,
            autoplayEnabled: false,
        });
        fixture.detectChanges();
        component.onNextEpisodeRequested();
        expect(next).toHaveBeenCalledTimes(1);
        expect(selected).toHaveBeenCalledTimes(1);
    });

    /** Renders, then feeds a stage size as the ResizeObserver would. */
    function renderWithStage(width: number, height: number): void {
        fixture.detectChanges();
        component.stageSize.set({ width, height });
        fixture.detectChanges();
    }

    it('docks the rail for series playback on a wide stage', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        // 1600 - 500 * 16/9 = ~711px leftover — plenty for the rail.
        renderWithStage(1600, 500);

        expect(component.upNextRailVisible()).toBe(true);
        expect(railEl()).toBeTruthy();
        expect(
            fixture.nativeElement.querySelectorAll(
                '[data-testid="up-next-episode"]'
            ).length
        ).toBe(2);
    });

    it('gates on the width the rail actually gets, after padding and gap', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        // At 500px tall the docked layout spends 24px padding + 18px gap, so
        // the rail clears 320px only above a ~1208px stage.
        renderWithStage(1180, 500);
        expect(component.upNextRailVisible()).toBe(false);
        expect(railEl()).toBeNull();

        renderWithStage(1230, 500);
        expect(component.upNextRailVisible()).toBe(true);
        expect(railEl()).toBeTruthy();
    });

    it('stays docked once shown — the modifier padding cannot flip the gate', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        renderWithStage(1600, 500);
        expect(component.upNextRailVisible()).toBe(true);

        // Border-box measurement: the observer reports the same size after
        // the rail modifier adds its padding, so visibility does not oscillate.
        component.stageSize.set({ width: 1600, height: 500 });
        fixture.detectChanges();

        expect(component.upNextRailVisible()).toBe(true);
    });

    it('keeps the centered theater layout when the stage is near 16:9', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        renderWithStage(1280, 720);

        expect(component.upNextRailVisible()).toBe(false);
        expect(railEl()).toBeNull();
    });

    it('never shows the rail for movies (no episode content info)', async () => {
        await setup(true);
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/movie.mp4',
            title: 'Some Movie',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 7,
                contentType: 'movie',
            },
        });
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        renderWithStage(1600, 500);

        expect(component.upNextRailVisible()).toBe(false);
        expect(railEl()).toBeNull();
    });

    it('stays hidden when the setting is toggled off', async () => {
        await setup(false);
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        renderWithStage(1600, 500);

        expect(component.upNextRailVisible()).toBe(false);
        expect(railEl()).toBeNull();
    });

    it('stays hidden for non-web engines like embedded MPV', async () => {
        await setup(true, 'embedded-mpv');
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        renderWithStage(1600, 500);

        expect(component.upNextRailVisible()).toBe(false);
        expect(railEl()).toBeNull();
    });

    describe('the box takes the shape of its image (H26-5-4)', () => {
        const stageEl = (): HTMLElement =>
            fixture.nativeElement.querySelector('.player-shell__viewport');
        const wideVideo = (): HTMLVideoElement => {
            const video = document.createElement('video');
            Object.defineProperty(video, 'videoWidth', { get: () => 1920 });
            Object.defineProperty(video, 'videoHeight', { get: () => 800 });
            return video;
        };

        it('keeps the rail at the width a 16:9 player leaves it, up to 440 px', async () => {
            await setup(true);
            fixture.componentRef.setInput('playback', seriesPlayback);
            fixture.componentRef.setInput('upNextEpisodes', upNextItems);
            // 1600 - 24 - (476 * 16/9) - 18 = ~711 px: capped at 440.
            renderWithStage(1600, 500);
            expect(component.upNextRailWidth()).toBe(440);
            expect(
                stageEl().style.getPropertyValue('--up-next-rail-width')
            ).toBe('440px');

            // 1230 - 24 - (476 * 16/9) - 18 = ~341.8 px.
            renderWithStage(1230, 500);
            expect(component.upNextRailWidth()).toBeCloseTo(341.78, 1);
        });

        it("reads the image's shape from the stage's video, 16:9 until then", async () => {
            await setup(true, 'html5');
            fixture.componentRef.setInput('playback', seriesPlayback);
            renderWithStage(1600, 500);
            expect(component.playerAspect()).toBeCloseTo(16 / 9);
            expect(
                Number(
                    stageEl().style.getPropertyValue('--inline-player-aspect')
                )
            ).toBeCloseTo(16 / 9);

            const video = wideVideo();
            stageEl().appendChild(video);
            video.dispatchEvent(new Event('loadedmetadata'));
            fixture.detectChanges();

            expect(component.playerAspect()).toBe(2.4);
            expect(
                stageEl().style.getPropertyValue('--inline-player-aspect')
            ).toBe('2.4');
        });

        it('stays 16:9 for embedded MPV, which draws outside the page', async () => {
            await setup(true, 'embedded-mpv');
            fixture.componentRef.setInput('playback', seriesPlayback);
            renderWithStage(1600, 500);
            const video = wideVideo();
            stageEl().appendChild(video);
            video.dispatchEvent(new Event('loadedmetadata'));
            fixture.detectChanges();

            expect(component.playerAspect()).toBeCloseTo(16 / 9);
        });
    });

    it('emits the selected episode but ignores clicks on the playing one', async () => {
        await setup(true);
        const selected: unknown[] = [];
        fixture.componentRef.setInput('playback', seriesPlayback);
        fixture.componentRef.setInput('upNextEpisodes', upNextItems);
        (
            component as unknown as {
                upNextEpisodeSelected: {
                    subscribe: (fn: (item: unknown) => void) => void;
                };
            }
        ).upNextEpisodeSelected.subscribe((item) => selected.push(item));
        renderWithStage(1600, 500);

        const buttons = fixture.nativeElement.querySelectorAll(
            '[data-testid="up-next-episode"]'
        ) as NodeListOf<HTMLButtonElement>;
        buttons[0].click();
        expect(selected).toEqual([]);
        buttons[1].click();
        expect(selected).toEqual([upNextItems[1]]);
    });
});
