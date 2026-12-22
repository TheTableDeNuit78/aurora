import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { historySettled } from './history.spec-helpers';
import { InlinePlayerMiniLink } from './inline-player-mini-link';
import {
    InlinePlayerMiniComponent,
    MINI_CONTROLS_HIDE_MS,
} from './inline-player-mini.component';
import { MINI_PLAYER_STORAGE_KEY } from './mini-player-box';
import { MiniPlayerService } from './mini-player.service';

/** An inline player reduced to what the mini touches: its link, a video. */
@Component({
    selector: 'app-mini-host',
    imports: [InlinePlayerMiniComponent],
    template: `
        @if (hasVideo()) {
            <video></video>
        }
        @if (dock()) {
            <div class="player-controls__transport">
                <button type="button" (click)="docked('back')">
                    <span svgIcon="replay_10"></span>
                </button>
                <button
                    type="button"
                    data-test-id="player-controls-play"
                    (click)="docked('toggle')"
                ></button>
                <button type="button" (click)="docked('forward')">
                    <span svgIcon="forward_10"></span>
                </button>
            </div>
        }
        @if (link.mini()) {
            <app-inline-player-mini
                [paused]="link.paused()"
                [progress]="link.progress()"
                [live]="live()"
                [failed]="failed()"
            />
        }
    `,
})
class MiniHostComponent {
    readonly hasVideo = signal(true);
    readonly dock = signal(false);
    readonly live = signal(false);
    readonly failed = signal(false);
    readonly stream = signal('http://fournisseur/film-1');
    readonly closed = jest.fn();
    readonly docked = jest.fn();
    readonly link = new InlinePlayerMiniLink(
        () => true,
        () => this.stream(),
        () => this.closed()
    );
}

function setScreen(width: number, height: number): void {
    for (const [key, value] of [
        ['innerWidth', width],
        ['innerHeight', height],
    ] as const) {
        Object.defineProperty(window, key, {
            configurable: true,
            writable: true,
            value,
        });
    }
}

/** jsdom has no PointerEvent: a mouse event with the pointer's id. */
function pointer(
    target: Element,
    type: string,
    id: number,
    x: number,
    y: number
): void {
    const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: id });
    target.dispatchEvent(event);
}

describe('InlinePlayerMiniComponent (T-TEL-MINI-LECTEUR)', () => {
    const screen = { width: window.innerWidth, height: window.innerHeight };
    let fixture: ComponentFixture<MiniHostComponent>;
    let host: MiniHostComponent;
    let service: MiniPlayerService;
    let videoPaused = false;

    function mini(): HTMLElement {
        const element = document.querySelector<HTMLElement>(
            'app-inline-player-mini'
        );
        if (!element) {
            throw new Error('no mini');
        }
        return element;
    }

    function button(id: string): HTMLButtonElement | null {
        return document.querySelector<HTMLButtonElement>(
            `[data-testid="${id}"]`
        );
    }

    function tap(x = 200, y = 760): void {
        pointer(mini(), 'pointerdown', 1, x, y);
        pointer(mini(), 'pointerup', 1, x, y);
        fixture.detectChanges();
    }

    /** jsdom's <video> never plays: it says what the test wants. */
    function shrink(): void {
        fixture.detectChanges();
        const video = document.querySelector('video');
        if (video) {
            Object.defineProperty(video, 'paused', {
                configurable: true,
                get: () => videoPaused,
            });
        }
        expect(service.state()).toBe('full');
        expect(host.link.shrink()).toBe(true);
        fixture.detectChanges();
    }

    beforeEach(() => {
        setScreen(390, 844);
        videoPaused = false;
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        service = TestBed.inject(MiniPlayerService);
        fixture = TestBed.createComponent(MiniHostComponent);
        host = fixture.componentInstance;
    });

    afterEach(async () => {
        jest.useRealTimers();
        await historySettled();
        const left = service.client();
        if (left) {
            service.release(left);
            await historySettled();
        }
        TestBed.resetTestingModule();
        if (history.state?.auroraMiniPlayerFull) {
            history.replaceState(null, '');
        }
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
        setScreen(screen.width, screen.height);
    });

    it('shows its buttons on a touch, hides them after 3 s without one, or on a 2nd touch', () => {
        jest.useFakeTimers();
        shrink();
        expect(button('mini-close')).toBeNull();
        expect(document.querySelector('.mini__progress')).not.toBeNull();

        tap();
        for (const id of [
            'mini-expand',
            'mini-close',
            'mini-back-10',
            'mini-toggle',
            'mini-forward-10',
            'mini-resize',
        ]) {
            expect(button(id)).not.toBeNull();
        }
        jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS - 1);
        fixture.detectChanges();
        expect(button('mini-toggle')).not.toBeNull();
        jest.advanceTimersByTime(1);
        fixture.detectChanges();
        expect(button('mini-toggle')).toBeNull();
        expect(MINI_CONTROLS_HIDE_MS).toBe(3000);

        tap();
        expect(button('mini-toggle')).not.toBeNull();
        tap();
        expect(button('mini-toggle')).toBeNull();
    });

    it('jumps 10 s back and forth on the <video> when the dock is away, never under 0', () => {
        jest.useFakeTimers();
        shrink();
        const video = document.querySelector('video') as HTMLVideoElement;
        video.currentTime = 30;
        const t = video.currentTime;
        tap();
        button('mini-back-10')?.click();
        expect(video.currentTime).toBe(t - 10);
        button('mini-forward-10')?.click();
        expect(video.currentTime).toBe(t);
        video.currentTime = 4;
        button('mini-back-10')?.click();
        expect(video.currentTime).toBe(0);
        // A button pressed: the 3 s start again.
        jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS - 1);
        fixture.detectChanges();
        expect(button('mini-back-10')).not.toBeNull();
    });

    it("goes through the big player's own dock buttons when they are there (its relay included)", () => {
        host.dock.set(true);
        shrink();
        const video = document.querySelector('video') as HTMLVideoElement;
        video.currentTime = 30;
        tap();
        button('mini-back-10')?.click();
        button('mini-toggle')?.click();
        button('mini-forward-10')?.click();
        expect(host.docked.mock.calls).toEqual([
            ['back'],
            ['toggle'],
            ['forward'],
        ]);
        expect(video.currentTime).toBe(30);
    });

    it('keeps its buttons in pause, the middle one saying « Lecture », and plays from it', () => {
        jest.useFakeTimers();
        shrink();
        const video = document.querySelector('video') as HTMLVideoElement;
        const play = jest.fn(() => {
            videoPaused = false;
            video.dispatchEvent(new Event('play'));
            return Promise.resolve();
        });
        const pause = jest.fn(() => {
            videoPaused = true;
            video.dispatchEvent(new Event('pause'));
        });
        video.play = play;
        video.pause = pause;

        tap();
        expect(button('mini-toggle')?.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.PAUSE'
        );
        button('mini-toggle')?.click();
        fixture.detectChanges();
        expect(pause).toHaveBeenCalledTimes(1);
        expect(button('mini-toggle')?.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.PLAY'
        );
        jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS * 3);
        fixture.detectChanges();
        expect(button('mini-toggle')).not.toBeNull();
        tap();
        expect(button('mini-toggle')).not.toBeNull();

        button('mini-toggle')?.click();
        fixture.detectChanges();
        expect(play).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS);
        fixture.detectChanges();
        expect(button('mini-toggle')).toBeNull();
    });

    it('moves under a finger, never out of the screen, and keeps the place', () => {
        shrink();
        expect(service.box()).toEqual({
            x: 390 - 12 - 212,
            y: 844 - 12 - (212 * 9) / 16,
            width: 212,
        });
        pointer(mini(), 'pointerdown', 1, 250, 760);
        pointer(mini(), 'pointermove', 1, 250 - 40, 760 - 100);
        expect(service.box()).toEqual({
            x: 390 - 12 - 212 - 40,
            y: 844 - 12 - (212 * 9) / 16 - 100,
            width: 212,
        });
        pointer(mini(), 'pointermove', 1, -2000, 5000);
        pointer(mini(), 'pointerup', 1, -2000, 5000);
        fixture.detectChanges();
        expect(service.box()).toEqual({
            x: 0,
            y: 844 - (212 * 9) / 16,
            width: 212,
        });
        // A drag is not a touch: the buttons stay away.
        expect(button('mini-toggle')).toBeNull();
        expect(
            JSON.parse(localStorage.getItem(MINI_PLAYER_STORAGE_KEY) ?? '')
        ).toEqual({ x: 0, y: Math.round(844 - (212 * 9) / 16), width: 212 });

        // A finger that barely moved still touches.
        pointer(mini(), 'pointerdown', 2, 100, 800);
        pointer(mini(), 'pointermove', 2, 103, 802);
        pointer(mini(), 'pointerup', 2, 103, 802);
        fixture.detectChanges();
        expect(button('mini-toggle')).not.toBeNull();
    });

    it('sizes from its grip up to the width of the screen upright, and with two fingers', () => {
        shrink();
        tap();
        const grip = button('mini-resize') as Element;
        pointer(grip, 'pointerdown', 3, 370, 830);
        pointer(grip, 'pointermove', 3, 370 + 1000, 830);
        pointer(grip, 'pointerup', 3, 370 + 1000, 830);
        expect(service.box()?.width).toBe(390);
        expect(service.box()?.x).toBe(0);
        expect(
            JSON.parse(localStorage.getItem(MINI_PLAYER_STORAGE_KEY) ?? '')
                .width
        ).toBe(390);

        pointer(mini(), 'pointerdown', 4, 100, 700);
        pointer(mini(), 'pointerdown', 5, 300, 700);
        pointer(mini(), 'pointermove', 5, 200, 700);
        expect(service.box()?.width).toBe(195);
        pointer(mini(), 'pointerup', 5, 200, 700);
        pointer(mini(), 'pointerup', 4, 100, 700);
        expect(
            JSON.parse(localStorage.getItem(MINI_PLAYER_STORAGE_KEY) ?? '')
                .width
        ).toBe(195);
        // Never smaller than its least size.
        pointer(mini(), 'pointerdown', 6, 0, 700);
        pointer(mini(), 'pointerdown', 7, 300, 700);
        pointer(mini(), 'pointermove', 7, 10, 700);
        pointer(mini(), 'pointerup', 7, 10, 700);
        pointer(mini(), 'pointerup', 6, 0, 700);
        expect(service.box()?.width).toBe(160);
    });

    it('reads the kept place again, and puts a place out of the screen back in', () => {
        localStorage.setItem(
            MINI_PLAYER_STORAGE_KEY,
            JSON.stringify({ x: 5000, y: -40, width: 250 })
        );
        shrink();
        expect(service.box()).toEqual({ x: 390 - 250, y: 0, width: 250 });
        // TestBed's host is a <div id="rootN">: the player itself, parked.
        const player = fixture.nativeElement as HTMLElement;
        expect(player.parentElement?.classList).toContain('mini-parking');
    });

    it('draws its progress, goes big again, and closes from its ✕', () => {
        shrink();
        host.link.noteTime({ currentTime: 30, duration: 120 });
        fixture.detectChanges();
        expect(
            document.querySelector<HTMLElement>('.mini__progress-fill')?.style
                .transform
        ).toBe('scaleX(0.25)');

        tap();
        button('mini-expand')?.click();
        fixture.detectChanges();
        expect(service.state()).toBe('full');
        expect(document.querySelector('app-inline-player-mini')).toBeNull();

        expect(host.link.shrink()).toBe(true);
        fixture.detectChanges();
        tap();
        button('mini-close')?.click();
        expect(host.closed).toHaveBeenCalledTimes(1);
        expect(service.state()).toBe('off');
    });

    it('shows what a player still loading has, and nothing throws', () => {
        host.hasVideo.set(false);
        shrink();
        tap();
        expect(() => {
            button('mini-back-10')?.click();
            button('mini-toggle')?.click();
            button('mini-forward-10')?.click();
        }).not.toThrow();
        expect(service.state()).toBe('mini');
    });

    it('goes big for a new title played on the sheet under it', () => {
        shrink();
        host.stream.set('http://fournisseur/episode-2');
        fixture.detectChanges();
        expect(service.state()).toBe('full');
    });

    it('a film or an episode has no « Direct » pill', () => {
        shrink();
        expect(button('mini-live')).toBeNull();
        tap();
        expect(button('mini-live')).toBeNull();
        expect(mini().classList).not.toContain('inline-player-mini--live');
    });

    it('a channel of Direct: its « Direct » pill always, play and pause, never −10 s nor +10 s (3R-TEL-MINI-DIRECT-F5)', () => {
        jest.useFakeTimers();
        host.live.set(true);
        shrink();
        expect(mini().classList).toContain('inline-player-mini--live');
        // Shown with or without the buttons, as `mini-lecteur.html:161`.
        expect(button('mini-live')?.textContent).toContain(
            'WORKSPACE.DASHBOARD.TYPE_LIVE'
        );
        tap();
        for (const id of [
            'mini-live',
            'mini-expand',
            'mini-close',
            'mini-toggle',
            'mini-resize',
        ]) {
            expect(button(id)).not.toBeNull();
        }
        expect(button('mini-back-10')).toBeNull();
        expect(button('mini-forward-10')).toBeNull();
        jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS);
        fixture.detectChanges();
        expect(button('mini-toggle')).toBeNull();
        expect(button('mini-live')).not.toBeNull();
    });

    describe('a stream that failed (3R-TEL-MINI-ERREUR-DEBORDE-F5)', () => {
        function failure(): HTMLElement | null {
            return button('mini-failure');
        }

        it('says so in one short line, with or without its buttons, and no more once it plays again', () => {
            jest.useFakeTimers();
            host.failed.set(true);
            shrink();
            expect(failure()?.textContent?.trim()).toBe(
                'PLAYBACK_DIAGNOSTICS.MINI_FAILURE'
            );
            expect(failure()?.querySelector('svg')).not.toBeNull();
            expect(failure()?.closest('[role="status"]')?.classList).toContain(
                'mini__failure'
            );

            tap();
            expect(failure()).not.toBeNull();
            jest.advanceTimersByTime(MINI_CONTROLS_HIDE_MS);
            fixture.detectChanges();
            expect(failure()).not.toBeNull();

            host.failed.set(false);
            fixture.detectChanges();
            expect(failure()).toBeNull();
            expect(document.querySelector('.mini__failure')).toBeNull();
        });

        it('keeps « en grand », ✕ and the grip, but neither pause nor ±10 s, and they come back with the picture', () => {
            host.failed.set(true);
            shrink();
            tap();
            for (const id of ['mini-expand', 'mini-close', 'mini-resize']) {
                expect(button(id)).not.toBeNull();
            }
            expect(document.querySelector('.mini__center')).toBeNull();
            for (const id of [
                'mini-toggle',
                'mini-back-10',
                'mini-forward-10',
            ]) {
                expect(button(id)).toBeNull();
            }

            button('mini-expand')?.click();
            fixture.detectChanges();
            expect(service.state()).toBe('full');
            expect(host.link.shrink()).toBe(true);
            fixture.detectChanges();

            host.failed.set(false);
            fixture.detectChanges();
            tap();
            for (const id of [
                'mini-toggle',
                'mini-back-10',
                'mini-forward-10',
            ]) {
                expect(button(id)).not.toBeNull();
            }
        });

        it('a channel of Direct keeps its « Direct » pill next to the line', () => {
            host.live.set(true);
            host.failed.set(true);
            shrink();
            expect(button('mini-live')).not.toBeNull();
            expect(failure()).not.toBeNull();
            tap();
            expect(button('mini-toggle')).toBeNull();
            expect(button('mini-expand')).not.toBeNull();
        });

        it('nothing of it while the stream plays', () => {
            shrink();
            expect(failure()).toBeNull();
            tap();
            expect(failure()).toBeNull();
            expect(button('mini-toggle')).not.toBeNull();
        });
    });
});
