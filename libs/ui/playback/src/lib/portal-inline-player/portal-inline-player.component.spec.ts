import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    afterEveryRender,
    Component,
    Injector,
    input,
    output,
    signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    DESKTOP_POINTER_MEDIA,
    MiniPlayerService,
} from './mini-player.service';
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
    readonly startTime = input(0);
    readonly seriesNavigation = input<unknown>(null);
    readonly alternativeSources = input<unknown[]>([]);
    readonly providerSilent = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly hearTime = input<
        ((event: { currentTime: number; duration: number }) => void) | null
    >(null);
    // A tripwire: the real view lost this output (3R-LECTEURS-HTML5-SEUL-F5,
    // U1, with its PlaybackFallbackRequest type).
    readonly alternativeSourceRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly filmCut = output<void>();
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

    // 4b-1 — seen in G4a (18 Dec 2026): on a PC, « Close player » left the
    // film playing in the mini, over its own sheet's « ⋯ ».
    it('« Close player » closes on a PC, where only leaving the page makes the mini', () => {
        const before = Object.getOwnPropertyDescriptor(window, 'matchMedia');
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) => ({
                matches: query === DESKTOP_POINTER_MEDIA,
                media: query,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
        const pc = TestBed.createComponent(PortalInlinePlayerComponent);
        try {
            const closed = jest.fn();
            pc.componentInstance.closed.subscribe(closed);
            pc.componentRef.setInput('playbackSessionKey', 'pc');
            pc.componentRef.setInput('playback', {
                streamUrl: 'https://example.test/movie/7.mp4',
                title: 'Dune',
            });
            pc.detectChanges();
            const service = TestBed.inject(MiniPlayerService);
            expect(service.state()).toBe('full');

            const buttons = (
                pc.nativeElement as HTMLElement
            ).querySelectorAll<HTMLButtonElement>(
                '.player-shell__actions button'
            );
            buttons[buttons.length - 1].click();

            expect(closed).toHaveBeenCalledTimes(1);
            expect(service.state()).toBe('full');
        } finally {
            pc.destroy();
            if (before) {
                Object.defineProperty(window, 'matchMedia', before);
            } else {
                delete (window as { matchMedia?: unknown }).matchMedia;
            }
        }
    });

    // jsdom knows neither :active nor hit testing: the click itself is
    // inline-player-layout.e2e.ts's; this keeps its rule.
    it('a button held down keeps the faded bar until its release (3R-LECTEUR-CLIC-FERMER-PERDU-F5)', () => {
        const sheet = readFileSync(
            resolve(
                process.cwd(),
                'libs/ui/playback/src/lib/portal-inline-player/portal-inline-player.component.scss'
            ),
            'utf8'
        );
        const [, states, rule] =
            /\.player-shell__header--idle:has\(([^{]*)\)\s*\{([^}]*)\}/.exec(
                sheet
            ) ?? [];

        expect(states?.split(/,\s*/)).toEqual([':focus-visible', ':active']);
        expect(rule).toContain('opacity: 1;');
        expect(rule).toContain('pointer-events: auto;');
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

    it('renders episode metadata below the title and forwards the navigation events', () => {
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
        const cut = jest.fn();
        component.filmCut.subscribe(cut);
        webPlayer.filmCut.emit();
        expect(cut).toHaveBeenCalledTimes(1);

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

    // 5-LECTEUR-SOURIS-SANS-REVERIFIER-F7: heard in the template, each step of
    // the mouse over the film checked the page that holds the player.
    it('checks nothing while the mouse moves over the film, until its header comes back', async () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/vod/1.mp4',
            title: 'Movie',
        });
        fixture.detectChanges();
        await fixture.whenStable();
        let checks = 0;
        afterEveryRender(() => checks++, {
            injector: TestBed.inject(Injector),
        });
        const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
        const move = async () => {
            (fixture.nativeElement as HTMLElement)
                .querySelector('.player-shell')
                ?.dispatchEvent(new MouseEvent('mousemove'));
            await settle();
        };
        const idle = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.player-shell__header--idle'
            );
        // The counter asks for a first check itself.
        await settle();
        checks = 0;

        await move();
        await move();
        expect(checks).toBe(0);

        component['headerControls']['visibleSignal'].set(false);
        await settle();
        expect(idle()).not.toBeNull();
        checks = 0;

        await move();
        expect(checks).toBeGreaterThan(0);
        expect(idle()).toBeNull();
    });

    // 5-FILM-TEMPS-REVERIFIE-LA-FICHE-F1: the same, four times a second.
    it('hands its page each second of the film, and checks nothing', async () => {
        const heard: number[] = [];
        fixture.componentRef.setInput(
            'hearTime',
            (event: { currentTime: number }) => heard.push(event.currentTime)
        );
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/vod/1.mp4',
            title: 'Movie',
        });
        fixture.detectChanges();
        await fixture.whenStable();
        const view = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        let checks = 0;
        afterEveryRender(() => checks++, {
            injector: TestBed.inject(Injector),
        });
        const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
        // The counter asks for a first check itself.
        await settle();
        checks = 0;

        view.hearTime()?.({ currentTime: 8, duration: 5_400 });
        await settle();
        view.hearTime()?.({ currentTime: 9, duration: 5_400 });
        await settle();

        expect(heard).toEqual([8, 9]);
        expect(checks).toBe(0);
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
        async function setup(): Promise<void> {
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

        it('draws no blurred poster behind a film', async () => {
            await setup();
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
        });
    });
});
