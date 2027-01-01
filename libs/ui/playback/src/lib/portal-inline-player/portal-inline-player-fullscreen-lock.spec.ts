import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { PortalInlinePlayerComponent as PortalInlinePlayerComponentInstance } from './portal-inline-player.component';
import { historySettled } from './history.spec-helpers';
import { INLINE_PLAYER_PHONE_MEDIA } from './inline-player-phone';
import { MiniPlayerService } from './mini-player.service';

/**
 * The phone's lock in fullscreen and against Android's back (Hugo, 8 Dec
 * 2026 at 14:35, on his phone: « je n'ai pas le bouton cadenas » in
 * fullscreen; « les boutons en bas ils ne sont pas verrouillés »):
 * 3R-TEL-CADENAS-PLEIN-ECRAN-F5 and 3R-TEL-CADENAS-BOUTONS-F5. And the
 * picture pulled down (idea 179), which both hold still.
 *
 * jsdom has no Fullscreen API: the document lends a `fullscreenElement`
 * (its type, `Element | null`) and `fullscreenchange` is fired by hand, as
 * Chrome does on the document. Its history is jsdom's own.
 */

/** A `window.matchMedia` that answers the phone's query only on a phone. */
function fakeMatchMedia(onPhone: boolean): typeof window.matchMedia {
    return (query: string) =>
        ({
            matches: onPhone && query === INLINE_PLAYER_PHONE_MEDIA,
            media: query,
            onchange: null,
            addListener: () => undefined,
            removeListener: () => undefined,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            dispatchEvent: () => false,
        }) as MediaQueryList;
}

function setMatchMedia(value: typeof window.matchMedia | undefined): void {
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value,
    });
}

@Component({
    selector: 'app-web-player-view',
    template: '',
})
class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input<unknown>();
    readonly streamUrl = input<unknown>();
    readonly title = input<unknown>();
    readonly mediaTitle = input<unknown>();
    readonly upNext = input<unknown>();
    readonly playback = input<unknown>();
    readonly volume = input<unknown>();
    readonly startTime = input<unknown>();
    readonly seriesNavigation = input<unknown>();
    readonly alternativeSources = input<unknown>();
    readonly providerSilent = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly hearTime = input<unknown>(null);
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.test/movie/7.mp4',
    title: 'Allen',
};

describe('the phone’s lock in fullscreen and against back', () => {
    let fixture: ComponentFixture<PortalInlinePlayerComponentInstance>;
    let host: HTMLElement;
    /** What the controls would do: show themselves on a mouse move. */
    let shown: jest.Mock;
    let fullscreenElement: Element | null = null;

    beforeAll(() => {
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: (): Element | null => fullscreenElement,
        });
    });

    afterAll(() => {
        delete (document as { fullscreenElement?: Element | null })
            .fullscreenElement;
    });

    async function mount(onPhone: boolean): Promise<void> {
        setMatchMedia(fakeMatchMedia(onPhone));
        const { PortalInlinePlayerComponent } =
            await import('./portal-inline-player.component');
        const { WebPlayerViewComponent } =
            await import('../web-player-view/web-player-view.component');
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
        })
            .overrideComponent(PortalInlinePlayerComponent, {
                remove: { imports: [WebPlayerViewComponent] },
                add: { imports: [StubWebPlayerViewComponent] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(PortalInlinePlayerComponent);
        fixture.componentRef.setInput('playbackSessionKey', 'fs-session');
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
        // The controls' surface (`ControlsSurface`): a pointer that is
        // not a touch shows the controls, as theirs does.
        const surface = document.createElement('div');
        surface.className = 'html-video-player-shell';
        surface.addEventListener('pointermove', (event) => {
            if ((event as PointerEvent).pointerType !== 'touch') {
                shown(event);
            }
        });
        webPlayer()?.appendChild(surface);
    }

    const q = (selector: string) => host.querySelector<HTMLElement>(selector);
    const all = (selector: string) => host.querySelectorAll(selector).length;
    /** The controls' fullscreen target (`WebPlayerViewComponent`'s host). */
    const webPlayer = () => q('app-web-player-view');
    const lockButton = () => q('[data-testid="inline-player-lock"]');
    const layer = () => q('[data-testid="inline-player-lock-layer"]');
    const round = () => q('[data-testid="inline-player-unlock"]');
    const locked = () =>
        q('.player-shell')?.classList.contains('player-shell--locked') === true;
    /** In `document.fullscreenElement`, as the top layer shows it. */
    const inFullscreen = (selector: string) =>
        document.fullscreenElement?.querySelector(selector) ?? null;

    /** `fullscreenchange`, fired on the document (`Fullscreen API`). */
    function fullscreen(element: Element | null): void {
        fullscreenElement = element;
        document.dispatchEvent(new Event('fullscreenchange'));
        fixture.detectChanges();
    }

    /** A finger on the lock layer: down, up, the click. */
    function tap(target: HTMLElement | null): void {
        for (const type of ['pointerdown', 'touchstart', 'pointerup']) {
            target?.dispatchEvent(
                new Event(type, { bubbles: true, cancelable: true })
            );
        }
        target?.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true })
        );
        fixture.detectChanges();
    }

    async function back(): Promise<void> {
        window.history.back();
        await historySettled();
        fixture.detectChanges();
    }

    beforeEach(() => {
        shown = jest.fn();
        fullscreenElement = null;
    });

    afterEach(async () => {
        fullscreenElement = null;
        // The player first, then its back lands while the mini player
        // still listens: its own count of backs (module-wide) ends at 0.
        fixture?.destroy();
        await historySettled();
        TestBed.resetTestingModule();
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    describe('fullscreen (3R-TEL-CADENAS-PLEIN-ECRAN-F5)', () => {
        it('the lock is in the fullscreen element, once', async () => {
            await mount(true);
            expect(lockButton()).not.toBeNull();

            fullscreen(webPlayer());

            expect(inFullscreen('[data-testid="inline-player-lock"]')).toBe(
                lockButton()
            );
            expect(all('[data-testid="inline-player-lock"]')).toBe(1);
            expect(
                inFullscreen('.player-shell__fullscreen-top')
            ).not.toBeNull();
        });

        it('locks there as in the big player: the layer and its round in fullscreen; the round unlocks', async () => {
            await mount(true);
            fullscreen(webPlayer());

            lockButton()?.click();
            fixture.detectChanges();

            expect(locked()).toBe(true);
            expect(
                inFullscreen('[data-testid="inline-player-lock-layer"]')
            ).toBe(layer());
            expect(all('[data-testid="inline-player-lock-layer"]')).toBe(1);
            expect(lockButton()).toBeNull();
            expect(round()).toBeNull();

            tap(layer());
            expect(inFullscreen('[data-testid="inline-player-unlock"]')).toBe(
                round()
            );

            round()?.click();
            fixture.detectChanges();

            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            expect(shown).toHaveBeenCalled();
            expect(inFullscreen('[data-testid="inline-player-lock"]')).toBe(
                lockButton()
            );
        });

        it('fullscreen left while locked: still locked, the layer back over the player, once', async () => {
            await mount(true);
            fullscreen(webPlayer());
            lockButton()?.click();
            fixture.detectChanges();

            fullscreen(null);

            expect(locked()).toBe(true);
            expect(all('[data-testid="inline-player-lock-layer"]')).toBe(1);
            expect(layer()?.parentElement).toBe(q('.player-shell'));
            expect(q('.player-shell__fullscreen-lock')).toBeNull();
            expect(
                webPlayer()?.querySelector('.player-shell__fullscreen-lock')
            ).toBeNull();
        });

        it('the button fades with the controls, as in the big player', async () => {
            await mount(true);
            const bar = document.createElement('div');
            bar.className =
                'player-controls__bar player-controls__bar--visible';
            webPlayer()?.appendChild(bar);
            fullscreen(webPlayer());
            const top = () =>
                inFullscreen(
                    '.player-shell__fullscreen-top'
                ) as HTMLElement | null;
            expect(top()?.classList).not.toContain(
                'player-shell__fullscreen-top--hidden'
            );

            bar.classList.remove('player-controls__bar--visible');
            await Promise.resolve();
            fixture.detectChanges();

            expect(top()?.classList).toContain(
                'player-shell__fullscreen-top--hidden'
            );
        });

        it('a fullscreen outside the player: nothing moves', async () => {
            await mount(true);
            const elsewhere = document.createElement('div');
            document.body.appendChild(elsewhere);

            fullscreen(elsewhere);

            expect(elsewhere.childElementCount).toBe(0);
            expect(
                lockButton()?.closest('.player-shell__phone-corner')
            ).not.toBeNull();
            elsewhere.remove();
        });

        it('the player closed in fullscreen: nothing left behind', async () => {
            await mount(true);
            const target = webPlayer();
            fullscreen(target);
            lockButton()?.click();
            fixture.detectChanges();

            fixture.componentRef.setInput('playback', null);
            fixture.detectChanges();

            expect(
                target?.querySelector('.player-shell__fullscreen-lock')
            ).toBeNull();
            expect(layer()).toBeNull();
        });

        it('on the PC: no lock, in fullscreen or not', async () => {
            await mount(false);

            fullscreen(webPlayer());

            expect(lockButton()).toBeNull();
            expect(q('.player-shell__fullscreen-lock')).toBeNull();
        });
    });

    describe('Android’s back (3R-TEL-CADENAS-BOUTONS-F5)', () => {
        it('locked: back keeps the big player open and locked, the round shows; twice, the same', async () => {
            await mount(true);
            const mini = TestBed.inject(MiniPlayerService);
            expect(mini.state()).toBe('full');
            lockButton()?.click();
            fixture.detectChanges();
            const length = window.history.length;

            await back();

            expect(mini.state()).toBe('full');
            expect(locked()).toBe(true);
            expect(layer()).not.toBeNull();
            expect(round()).not.toBeNull();

            await back();

            expect(mini.state()).toBe('full');
            expect(locked()).toBe(true);
            expect(window.history.length).toBe(length);
        });

        it('unlocked: back makes the big player small, as before', async () => {
            await mount(true);
            const mini = TestBed.inject(MiniPlayerService);
            lockButton()?.click();
            fixture.detectChanges();
            tap(layer());
            round()?.click();
            fixture.detectChanges();
            expect(locked()).toBe(false);

            await back();

            expect(mini.state()).toBe('mini');
        });

        it('the player closed while locked: no entry left that a back would land on', async () => {
            await mount(true);
            const mini = TestBed.inject(MiniPlayerService);
            lockButton()?.click();
            fixture.detectChanges();

            fixture.componentRef.setInput('playback', null);
            fixture.detectChanges();
            await historySettled();

            expect(mini.state()).toBe('off');
            const state = window.history.state as Record<
                string,
                unknown
            > | null;
            expect(state?.['auroraMiniPlayerFull']).not.toBe(true);
        });
    });

    // Idea 179 (« tu tires l'image vers le bas : elle devient la petite vidéo
    // du coin […] l'image suit le doigt ; lâchée trop tôt, elle remonte »).
    // Here for what holds it still: the lock and fullscreen.
    describe('the picture pulled down (idea 179)', () => {
        const { innerWidth, innerHeight } = window;
        let shell: HTMLElement;
        let picture: HTMLElement;
        let clock: jest.SpyInstance<number>;

        /** jsdom's own window lies down (1024 × 768). */
        function hold(width: number, height: number): void {
            Object.assign(window, { innerWidth: width, innerHeight: height });
        }

        beforeEach(async () => {
            hold(390, 800);
            await mount(true);
            picture = document.createElement('div');
            picture.className = 'html-video-player-picture';
            webPlayer()?.append(picture, document.createElement('button'));
            shell = q('.player-shell') as HTMLElement;
            jest.spyOn(
                q('.player-shell__viewport') as Element,
                'getBoundingClientRect'
            ).mockReturnValue({ width: 390, height: 800 } as DOMRect);
            clock = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        });

        afterEach(() => {
            clock.mockRestore();
            hold(innerWidth, innerHeight);
        });

        function finger(
            type: string,
            down: number,
            { on = picture as Element, across = 0 } = {}
        ): void {
            const event = new MouseEvent(type, {
                bubbles: true,
                clientX: 100 + across,
                clientY: 100 + down,
            });
            Object.defineProperties(event, {
                pointerType: { value: 'touch' },
                pointerId: { value: 1 },
                isPrimary: { value: true },
            });
            on.dispatchEvent(event);
            fixture.detectChanges();
        }

        /** `down` px in `ms`, the finger still on the glass. */
        function pull(down: number, ms: number, options = {}): void {
            finger('pointerdown', 0);
            finger('pointermove', down / 2, options);
            clock.mockReturnValue(Date.now() + ms);
            finger('pointermove', down, options);
        }

        const small = () =>
            host.classList.contains('portal-inline-player--mini');

        it('follows the finger; let go too soon, goes back up and leaves no trace', async () => {
            // Slowly, then thrown, but by a hair.
            for (const [down, ms, there] of [
                [120, 1000, 'translateY(15%)'],
                [40, 20, 'translateY(5%)'],
            ] as const) {
                pull(down, ms);
                expect(shell.style.transform).toBe(there);
                expect(shell.style.transition).toBe('');
                finger('pointerup', down);
                expect(shell.style.transform).toBe('none');
                expect(shell.style.transition).toContain('200ms');
                await new Promise((resolve) => setTimeout(resolve, 250));
                expect(shell.style).toHaveLength(0);
                expect(small()).toBe(false);
            }
        });

        it.each([
            ['far enough, however slowly', 200, 10_000],
            ['thrown', 100, 100],
        ])('%s: small, as from ‹', async (_how, down, ms) => {
            const closed = jest.fn();
            fixture.componentInstance.closed.subscribe(closed);
            pull(down, ms);
            expect(small()).toBe(false);
            finger('pointerup', down);
            expect(small()).toBe(true);
            expect(shell.style.transform).toBe('');
            expect(closed).not.toHaveBeenCalled();
            // The mini has its own finger.
            pull(200, 100);
            expect(shell.style.transform).toBe('');
            await historySettled();
        });

        it('stays where it is pulled up, slid, held lying down, in fullscreen, by a button, locked', () => {
            const still = (down: number, options = {}) => {
                pull(down, 100, options);
                expect(shell.style.transform).toBe('');
                finger('pointerup', down, options);
                expect(small()).toBe(false);
            };
            still(-200);
            still(200, { across: 300 });
            hold(800, 390);
            still(200);
            hold(390, 800);
            fullscreen(webPlayer());
            still(200);
            fullscreen(null);
            const button = picture.nextElementSibling as Element;
            finger('pointerdown', 0, { on: button });
            finger('pointermove', 200, { on: button });
            finger('pointerup', 200, { on: button });
            expect(small()).toBe(false);
            lockButton()?.click();
            fixture.detectChanges();
            expect(locked()).toBe(true);
            still(200);
        });
    });
});
