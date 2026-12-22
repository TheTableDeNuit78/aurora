import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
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
    // A tripwire: the real view lost this output (3R-LECTEURS-HTML5-SEUL-F5,
    // U1, with its PlaybackFallbackRequest type).
    readonly externalFallbackRequested = output<unknown>();
    readonly alternativeSourceRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

describe('PortalInlinePlayerComponent', () => {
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

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
        })
            .overrideComponent(PortalInlinePlayerComponent, {
                remove: {
                    imports: [WebPlayerViewComponent],
                },
                add: {
                    imports: [StubWebPlayerViewComponent],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(PortalInlinePlayerComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'host-owned-session-key'
        );
    });

    afterEach(() => {
        fixture.destroy();
    });

    function headingText(): string {
        return (
            (fixture.nativeElement as HTMLElement).querySelector(
                '.player-shell__title'
            )?.textContent ?? ''
        )
            .replace(/\s+/g, ' ')
            .trim();
    }

    it('heads with the series and does not say the episode twice (seen in the exe on 20 Nov 2026)', () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/series/1001.mp4',
            title: 'FR - Insecure - S01E01',
        });
        fixture.componentRef.setInput('seriesTitle', 'Insecure');
        fixture.componentRef.setInput('episodeMetadata', {
            label: 'S01E01',
            title: 'FR - Insecure - S01E01',
            seasonNumber: 1,
            episodeNumber: 1,
        });
        fixture.detectChanges();

        expect(headingText()).toBe('Insecure · S01E01');

        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/series/1002.mp4',
            title: 'Insecure - S01E02 - Pilot',
        });
        fixture.componentRef.setInput('episodeMetadata', {
            label: 'S01E02',
            title: 'Insecure - S01E02 - Pilot',
            seasonNumber: 1,
            episodeNumber: 2,
        });
        fixture.detectChanges();

        expect(headingText()).toBe('Insecure · S01E02 - Pilot');
    });

    it('keeps a film’s title alone', () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/movie/7.mp4',
            title: 'Dune',
        });
        fixture.detectChanges();

        expect(headingText()).toBe('Dune');
    });

    it('« Sur la télé » in the player only with a TV, and its click asks the page (Hugo, 1 Dec. 2026 at 14:09)', () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/movie/7.mp4',
            title: 'Dune',
        });
        fixture.detectChanges();
        const button = () =>
            fixture.nativeElement.querySelector(
                '[data-testid="inline-player-send-to-tv"]'
            ) as HTMLButtonElement | null;
        expect(button()).toBeNull();

        let asked = 0;
        fixture.componentInstance.castRequested.subscribe(() => (asked += 1));
        fixture.componentRef.setInput('castAvailable', true);
        fixture.detectChanges();
        button()?.click();
        expect(asked).toBe(1);

        fixture.componentRef.setInput('castBusy', true);
        fixture.detectChanges();
        expect(button()?.disabled).toBe(true);
    });

    it('renders episode metadata below the title and forwards embedded MPV navigation events', () => {
        const events: string[] = [];
        const seriesNavigation = {
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        };
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/series/1002.mp4',
            title: 'Episode 2',
            startTime: 12,
        });
        fixture.componentRef.setInput('episodeMetadata', {
            label: 'S01E02',
            title: 'Episode 2',
            seasonNumber: 1,
            episodeNumber: 2,
        });
        fixture.componentRef.setInput('seriesNavigation', seriesNavigation);
        (
            component as unknown as {
                playbackEnded: { subscribe: (fn: () => void) => void };
                previousEpisodeRequested: {
                    subscribe: (fn: () => void) => void;
                };
                nextEpisodeRequested: { subscribe: (fn: () => void) => void };
            }
        ).playbackEnded.subscribe(() => events.push('ended'));
        (
            component as unknown as {
                previousEpisodeRequested: {
                    subscribe: (fn: () => void) => void;
                };
            }
        ).previousEpisodeRequested.subscribe(() => events.push('previous'));
        (
            component as unknown as {
                nextEpisodeRequested: { subscribe: (fn: () => void) => void };
            }
        ).nextEpisodeRequested.subscribe(() => events.push('next'));

        fixture.detectChanges();

        // The episode's code beside the title, which it does not repeat
        // (#15: « Episode 2 · S01E02 - Episode 2 » before).
        expect(headingText()).toBe('Episode 2 · S01E02');
        expect(
            fixture.nativeElement
                .querySelector('.player-shell__episode-meta')
                ?.textContent.trim()
        ).toBe('· S01E02');

        const webPlayer = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        expect(webPlayer.seriesNavigation()).toBe(seriesNavigation);
        expect(webPlayer.playbackSessionKey()).toBe('host-owned-session-key');

        webPlayer.playbackEnded.emit();
        webPlayer.previousEpisodeRequested.emit();
        webPlayer.nextEpisodeRequested.emit();

        expect(events).toEqual(['ended', 'previous', 'next']);
    });

    // 3R-LECTEURS-HTML5-SEUL-F5 (U1): « forwards the exact resolved playback
    // fallback request unchanged » left — the player has no MPV/VLC request
    // to relay any more: no output, no handler, and a request from the view
    // (the stub still emits the old shape) starts nothing.
    it('relays no MPV/VLC fallback request: it has no such output any more', () => {
        const playback: ResolvedPortalPlayback = {
            streamUrl: 'https://example.test/live.m3u8',
            title: 'Header-bearing live stream',
            isLive: true,
            headers: { Authorization: 'Bearer token' },
        };
        const request = { player: 'mpv', playback, trackLaunch: jest.fn() };
        fixture.componentRef.setInput('playback', playback);
        fixture.detectChanges();

        expect('externalFallbackRequested' in component).toBe(false);
        expect('onExternalFallbackRequested' in component).toBe(false);

        const webPlayer = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        webPlayer.externalFallbackRequested.emit(request);

        expect(request.trackLaunch).not.toHaveBeenCalled();
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4: the view's first picture reaches the host
    // with the very playback it started, so the host ends the spinner of
    // that episode's row — and of no other.
    it('relays the first picture with the exact playback that started', () => {
        const playback: ResolvedPortalPlayback = {
            streamUrl: 'https://example.test/series/1002.mp4',
            title: 'Episode 2',
        };
        const started: ResolvedPortalPlayback[] = [];
        component.playbackStarted.subscribe((value) => started.push(value));
        fixture.componentRef.setInput('playback', playback);
        fixture.detectChanges();

        const webPlayer = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        webPlayer.playbackStarted.emit(playback);

        expect(started).toHaveLength(1);
        expect(started[0]).toBe(playback);
    });

    describe('playerMediaTitle', () => {
        it('uses the series title with the episode label for episode playback', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.test/series/1002.mp4',
                title: 'Episode 2',
            });
            fixture.componentRef.setInput('episodeMetadata', {
                label: 'S01E02',
                title: 'Episode 2',
                seasonNumber: 1,
                episodeNumber: 2,
            });
            fixture.componentRef.setInput('seriesTitle', 'Breaking Code');
            fixture.detectChanges();

            // `pause`: what « Tu regardes » recalls (idea 24).
            const expected = {
                primary: 'Breaking Code',
                secondary: 'S01E02',
                pause: {
                    season: 1,
                    episode: 2,
                    episodeTitle: 'Episode 2',
                    overview: null,
                },
            };
            expect(component.playerMediaTitle()).toEqual(expected);

            const webPlayer = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).componentInstance as StubWebPlayerViewComponent;
            expect(webPlayer.mediaTitle()).toEqual(expected);
        });

        it('falls back to the playback title when no series title is provided', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.test/series/1002.mp4',
                title: 'Episode 2',
            });
            fixture.componentRef.setInput('episodeMetadata', {
                label: 'S01E02',
                seasonNumber: 1,
                episodeNumber: 2,
            });
            fixture.detectChanges();

            // The name is already the first line: the pause screen does not repeat it.
            expect(component.playerMediaTitle()).toEqual({
                primary: 'Episode 2',
                secondary: 'S01E02',
                pause: {
                    season: 1,
                    episode: 2,
                    episodeTitle: null,
                    overview: null,
                },
            });
        });

        it('is a single line for movie playback and ignores the series title', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.test/vod/1.mp4',
                title: 'Some Movie',
            });
            fixture.componentRef.setInput('seriesTitle', 'Unrelated Series');
            fixture.detectChanges();

            expect(component.playerMediaTitle()).toEqual({
                primary: 'Some Movie',
                secondary: null,
                pause: { year: null, overview: null },
            });
        });

        it('is null without a playback title', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.test/vod/1.mp4',
                title: '',
            });
            fixture.detectChanges();

            expect(component.playerMediaTitle()).toBeNull();
        });
    });

    it('offers no back arrow in the now-playing bar: leaving the page belongs to the detail shell', () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/vod/1.mp4',
            title: 'Movie',
        });
        fixture.detectChanges();

        const header = fixture.nativeElement.querySelector(
            '.player-shell__header'
        ) as HTMLElement;
        expect(header).toBeTruthy();
        expect(header.querySelector('.player-shell__back')).toBeNull();
        expect(
            Array.from(header.querySelectorAll('mat-icon')).map((icon) =>
                icon.getAttribute('data-mat-icon-name')
            )
        ).not.toContain('arrow_back');
        expect('backClicked' in component).toBe(false);
    });

    describe('with strip country prefix enabled', () => {
        beforeEach(async () => {
            TestBed.resetTestingModule();
            await TestBed.configureTestingModule({
                imports: [
                    PortalInlinePlayerComponent,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(true) },
                    },
                ],
            })
                .overrideComponent(PortalInlinePlayerComponent, {
                    remove: {
                        imports: [WebPlayerViewComponent],
                    },
                    add: {
                        imports: [StubWebPlayerViewComponent],
                    },
                })
                .compileComponents();

            fixture = TestBed.createComponent(PortalInlinePlayerComponent);
            fixture.componentRef.setInput(
                'playbackSessionKey',
                'host-owned-session-key'
            );
            component = fixture.componentInstance;
        });

        it('strips the prefix from live playback titles', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.com/live.m3u8',
                title: 'US | CNN',
                isLive: true,
            });
            fixture.detectChanges();

            expect(component.title()).toBe('CNN');
        });

        it('keeps VOD titles untouched', () => {
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.com/movie.mp4',
                title: 'US | Some Movie',
            });
            fixture.detectChanges();

            expect(component.title()).toBe('US | Some Movie');
        });
    });

    // S2-7 (Hugo, 28 Nov 2026: « je veux pas de fond derrière le lecteur
    // […] avoir que le lecteur intégré, pas le fond »): IPTVnator's
    // « Ambient mode » drew a blurred copy of the poster behind the player.
    describe('no backdrop behind the player (S2-7)', () => {
        async function setup(
            ambientEnabled: boolean,
            player = 'html5'
        ): Promise<void> {
            TestBed.resetTestingModule();
            await TestBed.configureTestingModule({
                imports: [
                    PortalInlinePlayerComponent,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    {
                        provide: SettingsStore,
                        useValue: {
                            player: signal(player),
                            playerAmbientMode: signal(ambientEnabled),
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
            fixture.componentRef.setInput(
                'playbackSessionKey',
                'host-owned-session-key'
            );
            component = fixture.componentInstance;
        }

        const backdrops = (): Element[] =>
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    '.player-shell__ambient, [style*="--ambient-image"]'
                )
            );

        it.each([
            ['on', true, 'html5'],
            ['off', false, 'html5'],
        ])(
            'draws no blurred poster behind a film, « Ambient mode » %s',
            async (_, ambient, player) => {
                await setup(ambient, player);
                fixture.componentRef.setInput('playback', {
                    streamUrl: 'https://example.com/movie.mp4',
                    title: 'Some Movie',
                    thumbnail: 'https://cdn.example.com/poster.jpg',
                });
                fixture.detectChanges();

                expect(backdrops()).toEqual([]);
                // The bar and the player stay (C168 a).
                const element = fixture.nativeElement as HTMLElement;
                expect(
                    element.querySelector('.player-shell__header')
                ).not.toBeNull();
                expect(
                    element.querySelector(
                        '.player-shell__viewport app-web-player-view'
                    )
                ).not.toBeNull();
            }
        );
    });
});
