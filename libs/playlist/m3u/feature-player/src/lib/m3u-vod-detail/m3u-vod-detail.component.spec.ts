import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { TmdbEnrichmentService } from '@iptvnator/services';
import { Channel, ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    TranslateModule,
    TranslatePipe,
    TranslateService,
} from '@ngx-translate/core';
import {
    CastCrewRowComponent,
    TrailerDialogService,
} from '@iptvnator/ui/components';
import { MockPipe } from 'ng-mocks';
import type { M3uVodDetailComponent as M3uVodDetailComponentType } from './m3u-vod-detail.component';

@Component({
    selector: 'app-portal-detail-shell',
    standalone: true,
    template: '<ng-content />',
})
class StubPortalDetailShellComponent {
    readonly title = input<string>();
    readonly titleHint = input<string | null>(null);
    readonly kindLabel = input<string | null>(null);
    readonly description = input<string>();
    readonly posterUrl = input<string>();
    readonly backdropUrl = input<string>();
    readonly contentKey = input<string | null>(null);
    readonly progress = input<number | null>(null);
    readonly isLoading = input(false);
    readonly errorMessage = input<string>();
    readonly backLabel = input<string>();
    readonly backAvailable = input(true);
    readonly playbackActive = input(false);
    readonly underBar = input(true);
    readonly backClicked = output<void>();
    readonly closePlayerRequested = output<void>();
}

@Component({
    selector: 'app-portal-inline-player',
    standalone: true,
    template: '',
})
class StubPortalInlinePlayerComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly volume = input(1);
    readonly overview = input<string | null>(null);
    readonly year = input<string | null>(null);
    readonly closed = output<void>();
    readonly streamUrlCopied = output<void>();
}

const channel = (overrides: Partial<Channel> = {}): Channel =>
    ({
        id: 'ch1',
        name: 'Dune (2021) 1080p',
        url: 'http://host/movie/user/pass/1.mkv',
        group: { title: 'Movies' },
        tvg: {
            id: '',
            name: '',
            url: '',
            logo: 'http://logo/dune.png',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: '',
        ...overrides,
    }) as Channel;

const playback = (
    overrides: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback =>
    ({
        streamUrl: 'http://host/movie/user/pass/1.mkv',
        title: 'Dune (2021) 1080p',
        thumbnail: 'http://logo/dune.png',
        isLive: false,
        ...overrides,
    }) as ResolvedPortalPlayback;

describe('M3uVodDetailComponent', () => {
    let M3uVodDetailComponent: typeof M3uVodDetailComponentType;
    let fixture: ComponentFixture<M3uVodDetailComponentType>;
    let enrichMovie: jest.Mock;

    beforeAll(async () => {
        ({ M3uVodDetailComponent } =
            await import('./m3u-vod-detail.component'));
    });

    const flush = async () => {
        await new Promise<void>((res) => setTimeout(res, 0));
        fixture.detectChanges();
    };

    const create = async (inputs: {
        channel: Channel;
        playback?: ResolvedPortalPlayback | null;
        volume?: number;
    }) => {
        fixture = TestBed.createComponent(M3uVodDetailComponent);
        fixture.componentRef.setInput('channel', inputs.channel);
        fixture.componentRef.setInput('playback', inputs.playback ?? null);
        fixture.componentRef.setInput('playbackSessionKey', 'live:p1:ch1');
        if (inputs.volume !== undefined) {
            fixture.componentRef.setInput('volume', inputs.volume);
        }
        fixture.detectChanges();
        await flush();
    };

    const inlinePlayerStub = () =>
        fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        )?.componentInstance as StubPortalInlinePlayerComponent | undefined;

    beforeEach(async () => {
        enrichMovie = jest.fn().mockResolvedValue(null);

        await TestBed.configureTestingModule({
            imports: [M3uVodDetailComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        enrichMovie,
                        isEnabled: jest.fn().mockReturnValue(true),
                    },
                },
            ],
        })
            // `set` replaces the whole imports list, so the real shell and
            // inline player never need importing here — a static (or even
            // dynamic) barrel import would mark those libs lazy-loaded for
            // the module-boundaries rule workspace-wide.
            .overrideComponent(M3uVodDetailComponent, {
                set: {
                    imports: [
                        CastCrewRowComponent,
                        StubPortalDetailShellComponent,
                        StubPortalInlinePlayerComponent,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('re-words the kind label after a runtime language switch', async () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Movie' } },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Фильм' } },
        });
        translate.use('en');
        await create({ channel: channel(), playback: playback() });

        expect(fixture.componentInstance.kindLabel()).toBe('Movie');

        translate.use('ru');

        expect(fixture.componentInstance.kindLabel()).toBe('Фильм');
    });

    it('starts in watch state — activation means play in M3U', async () => {
        await create({ channel: channel(), playback: playback() });

        expect(fixture.componentInstance.playbackActive()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-portal-inline-player')
        ).not.toBeNull();
    });

    it('gives the player its summary and year for « Tu regardes » (idea 24)', async () => {
        await create({ channel: channel(), playback: playback() });
        expect(inlinePlayerStub()?.overview()).toBe('');
        expect(inlinePlayerStub()?.year()).toBe('');

        enrichMovie.mockResolvedValue({
            id: 42,
            title: 'Dune',
            overview: 'Spice.',
            release_date: '2021-09-15',
        });
        fixture.destroy();
        await create({ channel: channel(), playback: playback() });
        expect(inlinePlayerStub()?.overview()).toBe('Spice.');
        expect(inlinePlayerStub()?.year()).toBe('2021');
    });

    it('plays with VOD semantics and the parent payload', async () => {
        const parentPlayback = playback();
        await create({ channel: channel(), playback: parentPlayback });

        const inline = fixture.componentInstance.inlinePlayback();
        expect(inline).toBe(parentPlayback);
        expect(inline?.isLive).toBe(false);
        expect(inline?.streamUrl).toBe('http://host/movie/user/pass/1.mkv');
        expect(inline?.title).toBe('Dune (2021) 1080p');
    });

    it('says the link is copied, as the other sheets do', async () => {
        const said = jest
            .spyOn(TestBed.inject(MatSnackBar), 'open')
            .mockReturnValue(undefined as never);
        await create({ channel: channel(), playback: playback() });

        inlinePlayerStub()?.streamUrlCopied.emit();

        expect(said).toHaveBeenCalledTimes(1);
        expect(said.mock.calls[0][0]).toBe('PORTALS.STREAM_URL_COPIED');
    });

    it("forwards the host's persisted volume to the player", async () => {
        await create({
            channel: channel(),
            playback: playback(),
            volume: 0.35,
        });

        expect(inlinePlayerStub()?.volume()).toBe(0.35);
    });

    it('keeps the playback payload identical when TMDB metadata lands', async () => {
        // Payload identity is the player's source-application key: a new
        // object recreates the player and restarts the movie. Enrichment must
        // never reach it — only the presentation around it.
        let resolveEnrichment!: (details: unknown) => void;
        enrichMovie.mockReturnValue(
            new Promise((resolve) => {
                resolveEnrichment = resolve;
            })
        );
        await create({ channel: channel(), playback: playback() });

        const before = fixture.componentInstance.inlinePlayback();
        resolveEnrichment({
            id: 42,
            title: 'Dune',
            poster_path: '/p.jpg',
            backdrop_path: '/b.jpg',
        });
        await flush();

        expect(fixture.componentInstance.title()).toBe('Dune');
        expect(fixture.componentInstance.inlinePlayback()).toBe(before);
    });

    it('patches the view when the TMDB match lands', async () => {
        enrichMovie.mockResolvedValue({
            id: 42,
            title: 'Dune',
            overview: 'Spice.',
            poster_path: '/p.jpg',
            backdrop_path: '/b.jpg',
            release_date: '2021-09-15',
            runtime: 155,
            vote_average: 8.04,
            vote_count: 1000,
            genres: [{ id: 1, name: 'Sci-Fi' }],
            credits: {
                cast: [{ name: 'Timothée Chalamet', order: 0 }],
                crew: [{ name: 'Denis Villeneuve', job: 'Director' }],
            },
        });
        await create({ channel: channel(), playback: playback() });
        TestBed.inject(TranslateService).setTranslation(
            'en',
            {
                PORTALS: {
                    DETAIL: {
                        DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
                        DURATION_MINUTES: '{{minutes}} min',
                    },
                },
            },
            true
        );
        TestBed.inject(TranslateService).use('en');

        const component = fixture.componentInstance;
        expect(component.title()).toBe('Dune');
        expect(component.overview()).toBe('Spice.');
        expect(component.posterUrl()).toContain('/p.jpg');
        expect(component.backdropUrl()).toContain('/b.jpg');
        expect(component.year()).toBe('2021');
        expect(component.genres()).toBe('Sci-Fi');
        // The old sheet's chip (« 1 h 52 »), as on the Xtream sheet.
        expect(component.runtimeLabel()).toBe('2 h 35');
        expect(component.rating()).toBe('8.0');
        expect(component.cast().map((member) => member.name)).toEqual([
            'Timothée Chalamet',
        ]);
        expect(component.directorNames()).toEqual(['Denis Villeneuve']);
    });

    // C154 a (Hugo, 27 Nov 2026 at 02:25): « tout les acteurs ».
    it('shows the whole cast in billing order, not the first ten', async () => {
        const cast = Array.from({ length: 12 }, (_, index) => ({
            id: 300 + index,
            name: `Example Actor ${index}`,
            order: index,
        }));
        enrichMovie.mockResolvedValue({
            id: 42,
            title: 'Dune',
            credits: { cast: [...cast].reverse(), crew: [] },
        });
        await create({ channel: channel(), playback: playback() });

        expect(
            fixture.componentInstance.cast().map((member) => member.name)
        ).toEqual(cast.map((member) => member.name));
    });

    // The Xtream movie sheet's title (sheetHeading), the revue of 23 Nov
    // 2026: « FR - Dune (2021) » was shown whole.
    it('heads the sheet like the Xtream one, the language apart', async () => {
        await create({
            channel: channel({ name: 'FR - Dune (2021)' }),
            playback: playback(),
        });
        const component = fixture.componentInstance;
        // Without TMDB there is no year beside the title: it keeps its own.
        expect(component.title()).toBe('Dune (2021)');
        expect(component.language()).toBe('FR');
        expect(component.titleHint()).toBeNull();

        enrichMovie.mockResolvedValue({
            id: 42,
            title: 'Dune : Première partie',
            release_date: '2021-09-15',
        });
        fixture.destroy();
        await create({
            channel: channel({ name: 'FR - Dune (2021)' }),
            playback: playback(),
        });
        const enriched = fixture.componentInstance;
        expect(enriched.title()).toBe('Dune : Première partie');
        expect(enriched.titleHint()).toBe('Dune');
        expect(enriched.language()).toBe('FR');
        expect(enriched.year()).toBe('2021');
    });

    // 3.57 (Hugo, 23 Dec 2026 at 13:46: « si on peut avoir un bouton bande
    // annonce oui »): TMDB's trailer, else YouTube's search for it.
    it('plays the trailer TMDB knows, or has it looked for', async () => {
        const show = jest
            .spyOn(TestBed.inject(TrailerDialogService), 'show')
            .mockImplementation();
        await create({ channel: channel({ name: 'FR - Dune (2021)' }) });
        fixture.componentInstance.openTrailer();
        expect(show).toHaveBeenLastCalledWith({
            embedUrl: null,
            title: 'Dune (2021)',
            year: '',
        });

        enrichMovie.mockResolvedValue({
            id: 42,
            title: 'Dune',
            release_date: '2021-09-15',
            videos: {
                results: [
                    { site: 'YouTube', key: 'teaser1', type: 'Teaser' },
                    { site: 'YouTube', key: 'trailer1', type: 'Trailer' },
                ],
            },
        });
        fixture.destroy();
        await create({ channel: channel() });
        fixture.componentInstance.openTrailer();
        expect(show).toHaveBeenLastCalledWith({
            embedUrl: 'https://www.youtube-nocookie.com/embed/trailer1',
            title: 'Dune',
            year: '2021',
        });
    });

    it('keeps the provider presentation when TMDB has no match', async () => {
        enrichMovie.mockResolvedValue(null);
        await create({ channel: channel(), playback: playback() });

        const component = fixture.componentInstance;
        expect(component.title()).toBe('Dune (2021) 1080p');
        expect(component.posterUrl()).toBe('http://logo/dune.png');
        expect(component.backdropUrl()).toBeUndefined();
        expect(component.playbackActive()).toBe(true);
    });

    // C263 a: beside its player's list, the M3U sheet is not the page — it
    // never runs under the top bar.
    it('keeps the sheet below the top bar', async () => {
        await create({ channel: channel() });
        const shell = fixture.debugElement.query(
            By.directive(StubPortalDetailShellComponent)
        ).componentInstance as StubPortalDetailShellComponent;
        expect(shell.underBar()).toBe(false);
    });

    it('keys the hero by id and name, like the TMDB lookup', async () => {
        await create({ channel: channel() });
        const shell = fixture.debugElement.query(
            By.directive(StubPortalDetailShellComponent)
        ).componentInstance as StubPortalDetailShellComponent;
        const first = shell.contentKey();

        // Entries can share an id and differ by name; the next one may have
        // a backdrop where this one had none, so the hero must decide its
        // layout again.
        fixture.componentRef.setInput(
            'channel',
            channel({ name: 'Dune Part Two (2024) 1080p' })
        );
        fixture.detectChanges();

        expect(first).toContain('ch1');
        expect(shell.contentKey()).not.toBe(first);
    });

    it('restarts the payload identity when zapping to another movie', async () => {
        await create({ channel: channel(), playback: playback() });
        const first = fixture.componentInstance.inlinePlayback();

        fixture.componentRef.setInput(
            'playback',
            playback({ streamUrl: 'http://host/movie/user/pass/2.mkv' })
        );
        fixture.detectChanges();

        expect(fixture.componentInstance.inlinePlayback()).not.toBe(first);
        expect(fixture.componentInstance.inlinePlayback()?.streamUrl).toBe(
            'http://host/movie/user/pass/2.mkv'
        );
    });

    it('asks the host to refresh volume before remounting the player', async () => {
        await create({ channel: channel(), playback: playback() });
        const started = jest.fn();
        fixture.componentInstance.playbackStarted.subscribe(started);

        fixture.componentInstance.closeInlinePlayback();
        fixture.detectChanges();
        fixture.componentInstance.startPlayback();
        fixture.detectChanges();

        // Browse → Play remounts the engine without a channel change, and the
        // engines only write their own volume to the shared bus.
        expect(started).toHaveBeenCalledTimes(1);
    });

    it('close reveals browse with a Play action; Play re-enters watch', async () => {
        await create({ channel: channel(), playback: playback() });

        fixture.componentInstance.closeInlinePlayback();
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackActive()).toBe(false);
        expect(
            fixture.nativeElement.querySelector('app-portal-inline-player')
        ).toBeNull();
        expect(fixture.componentInstance.canPlayInline()).toBe(true);

        fixture.componentInstance.startPlayback();
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackActive()).toBe(true);
    });

    it('re-enters watch when zapping to the next movie after a close', async () => {
        await create({ channel: channel(), playback: playback() });
        fixture.componentInstance.closeInlinePlayback();
        fixture.detectChanges();

        fixture.componentRef.setInput(
            'channel',
            channel({ id: 'ch2', name: 'Alien' })
        );
        fixture.detectChanges();
        await flush();

        expect(fixture.componentInstance.playbackActive()).toBe(true);
        expect(enrichMovie).toHaveBeenCalledTimes(2);
    });
});
