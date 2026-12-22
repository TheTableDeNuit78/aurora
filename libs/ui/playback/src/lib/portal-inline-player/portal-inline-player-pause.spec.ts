import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { PortalInlinePlayerComponent as PortalInlinePlayerComponentInstance } from './portal-inline-player.component';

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
    readonly providerSilent = input(false);
    readonly timeUpdate = output<{ currentTime: number; duration: number }>();
    readonly externalFallbackRequested = output<unknown>();
    readonly alternativeSourceRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

// Idea 24 (CHOISIES.md:110-113): what the pause screen recalls comes with
// the title the inline player hands its controls.
describe('PortalInlinePlayerComponent — what the pause screen recalls', () => {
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

    async function setup(): Promise<void> {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        player: signal('html5'),
                        playerAmbientMode: signal(false),
                        playerUpNextRail: signal(true),
                        playerUpNextCard: signal(true),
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
        fixture.componentRef.setInput('playbackSessionKey', 'pause-key');
    }

    it("recalls the playing episode's numbers, own name and summary", async () => {
        await setup();
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/episode.mp4',
            title: 'Diamonds',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 12,
                contentType: 'episode',
            },
        });
        fixture.componentRef.setInput('seriesTitle', 'Lost in Space');
        fixture.componentRef.setInput('episodeMetadata', {
            label: 'S01E02',
            seasonNumber: 1,
            episodeNumber: 2,
            title: 'Diamonds',
        });
        fixture.componentRef.setInput('seriesEpisodes', {
            '1': [
                {
                    id: 11,
                    episode_num: 1,
                    title: 'Pilot',
                    info: { plot: 'First.' },
                },
                {
                    id: 12,
                    episode_num: 2,
                    title: 'Diamonds',
                    info: { plot: '  The Robinsons\n find a cave. ' },
                },
            ],
        });
        // A film's summary never stands in for an episode's own.
        fixture.componentRef.setInput('overview', 'The whole series.');
        fixture.detectChanges();

        expect(component.playerMediaTitle()).toEqual({
            primary: 'Lost in Space',
            secondary: 'S01E02',
            pause: {
                season: 1,
                episode: 2,
                episodeTitle: 'Diamonds',
                overview: 'The Robinsons find a cave.',
            },
        });
    });

    it("recalls a film's year and summary, passed by its sheet", async () => {
        await setup();
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/movie.mp4',
            title: 'Arrival',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 7,
                contentType: 'movie',
            },
        });
        fixture.componentRef.setInput('overview', 'Twelve shells land.');
        fixture.componentRef.setInput('year', '2016');
        fixture.detectChanges();
        expect(component.playerMediaTitle()?.pause).toEqual({
            year: '2016',
            overview: 'Twelve shells land.',
        });

        // '' (what a sheet without TMDB passes) means nothing to say.
        fixture.componentRef.setInput('overview', '');
        fixture.componentRef.setInput('year', '');
        fixture.detectChanges();
        expect(component.playerMediaTitle()?.pause).toEqual({
            year: null,
            overview: null,
        });
    });

    // 3R-LECTEUR-TITRE-SERIE: a sheet that shows another name than the
    // provider's hands both — the heading and the pause say the one shown,
    // the episode without the provider's (its episodes repeat it).
    it("says the sheet's name, the episode without the provider's", async () => {
        await setup();
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/episode.mp4',
            title: 'NF - Lost in Space - S01E02 - Diamonds',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 12,
                contentType: 'episode',
            },
        });
        fixture.componentRef.setInput('seriesTitle', "Perdus dans l'espace");
        fixture.componentRef.setInput(
            'seriesProviderName',
            'NF - Lost in Space'
        );
        fixture.componentRef.setInput('episodeMetadata', {
            label: 'S01E02',
            seasonNumber: 1,
            episodeNumber: 2,
            title: 'NF - Lost in Space - S01E02 - Diamonds',
        });
        fixture.detectChanges();

        expect(component.heading()).toEqual({
            title: "Perdus dans l'espace",
            episodeText: 'S01E02 - Diamonds',
        });
        expect(component.playerMediaTitle()).toEqual({
            primary: "Perdus dans l'espace",
            secondary: 'S01E02',
            pause: {
                season: 1,
                episode: 2,
                episodeTitle: 'Diamonds',
                overview: null,
            },
        });
    });

    it('recalls nothing on a live channel', async () => {
        await setup();
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'France 2',
            isLive: true,
        });
        fixture.componentRef.setInput('overview', 'Ignored.');
        fixture.detectChanges();

        expect(component.playerMediaTitle()?.pause).toBeNull();
    });
});
