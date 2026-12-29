import { DOCUMENT } from '@angular/common';
import {
    DestroyRef,
    ElementRef,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { wantFilm } from '../player-controls/film-wanted';
import { miniHeight } from './mini-player-box';
import { miniDesktopHeight } from './mini-player-desktop-box';
import {
    MiniPlayerClient,
    MiniPlayerService,
    isDesktopPointer,
} from './mini-player.service';

/**
 * The dock's own buttons (player-controls.component.html: `replay_10`,
 * `forward_10`, `player-controls-play`): the big player's path, its audio
 * relay included. The dock stays in the page in mini, only hidden.
 */
const DOCK_BACK_10 =
    '.player-controls__transport [svgIcon="replay_10"], .player-controls__transport [data-mat-icon-name="replay_10"]';
const DOCK_FORWARD_10 =
    '.player-controls__transport [svgIcon="forward_10"], .player-controls__transport [data-mat-icon-name="forward_10"]';
const DOCK_PLAY = '[data-test-id="player-controls-play"]';

/**
 * T-TEL-MINI-LECTEUR — an inline player's side of the mini-player: it lends
 * its host element to `MiniPlayerService` while it plays full screen on a
 * phone, or in its page on a PC (4b-1), and answers the mini's buttons.
 * Built in a field initializer.
 */
export class InlinePlayerMiniLink implements MiniPlayerClient {
    private readonly service = inject(MiniPlayerService);
    readonly element: HTMLElement = inject(ElementRef).nativeElement;
    /**
     * 4b-1 — a PC (a mouse, `isDesktopPointer`), read once: the host's
     * `active` adds it to the phone.
     */
    readonly onDesktop = isDesktopPointer(inject(DOCUMENT));
    readonly desktop = (): boolean => this.onDesktop;
    /** This player is the small one. */
    readonly mini = computed(
        () => this.service.state() === 'mini' && this.service.client() === this
    );
    /** The PC's mini (4b-1): its own top, row and four corners. */
    readonly desktopMini = computed(
        () => this.mini() && this.service.pc.kept() !== null
    );
    /** Held by its picture (mini.html:97, `.i2-leve`). */
    readonly lifted = computed(
        () => this.desktopMini() && this.service.pc.gesture() === 'drag'
    );
    /** Under the mouse: it follows at once, it slides only when let go. */
    readonly moving = computed(
        () => this.desktopMini() && this.service.pc.gesture() !== null
    );
    readonly box = computed(() => (this.mini() ? this.service.box() : null));
    readonly height = computed(() => {
        const box = this.box();
        if (!box) {
            return null;
        }
        return this.desktopMini()
            ? miniDesktopHeight(box.width)
            : miniHeight(box.width);
    });
    /** 0 → 1, for the mini's thin bar. */
    readonly progress = signal(0);
    /** The PC's « 58:12 / 2:05:00 » (seconds); null before the first time. */
    readonly time = signal<{ current: number; duration: number } | null>(null);
    readonly paused = signal(false);

    constructor(
        active: () => boolean,
        stream: () => string,
        private readonly closePlayer: () => void,
        readonly live: () => boolean = () => false
    ) {
        effect(() => {
            const on = active();
            untracked(() =>
                on ? this.service.open(this) : this.service.release(this)
            );
        });
        let lastStream = '';
        effect(() => {
            const next = stream();
            const changed = !!lastStream && next !== lastStream;
            lastStream = next;
            // « Lire » on the sheet shown under the mini: the new title big.
            if (changed && untracked(this.mini) && this.service.unpark(false)) {
                untracked(() => this.service.expand());
            }
        });
        const note = (event: Event): void => {
            if (event.target instanceof HTMLVideoElement) {
                this.paused.set(event.target.paused);
            }
        };
        this.element.addEventListener('play', note, true);
        this.element.addEventListener('pause', note, true);
        inject(DestroyRef).onDestroy(() => {
            this.element.removeEventListener('play', note, true);
            this.element.removeEventListener('pause', note, true);
            this.service.release(this);
        });
    }

    /** Locked: Android's back only calls `blocked` (`MiniPlayerService.holdBack`). */
    holdBack(blocked: (() => void) | null): void {
        this.service.holdBack(this, blocked);
    }

    /**
     * The phone's ‹ (or its back gesture): small rather than closed. Never
     * on a PC: its « Close player » closes (S2-3b; Hugo, 28 Nov 2026) and its
     * mini comes only as its page is left (`MiniPlayerService.leavePage`).
     */
    shrink(): boolean {
        if (
            this.onDesktop ||
            this.service.client() !== this ||
            !this.service.shrink()
        ) {
            return false;
        }
        this.paused.set(this.video()?.paused ?? false);
        return true;
    }

    close(): void {
        this.closePlayer();
    }

    noteTime(event: { currentTime: number; duration: number }): void {
        const { currentTime, duration } = event;
        const known = duration > 0 && isFinite(duration);
        this.progress.set(
            known ? Math.min(1, Math.max(0, currentTime / duration)) : 0
        );
        this.time.set(
            known && isFinite(currentTime)
                ? { current: Math.max(0, currentTime), duration }
                : null
        );
    }

    seekBy(seconds: number): void {
        const button = this.dockButton(
            seconds < 0 ? DOCK_BACK_10 : DOCK_FORWARD_10
        );
        if (button && Math.abs(seconds) === 10) {
            button.click();
            return;
        }
        const video = this.video();
        if (video) {
            wantFilm(video, () => {
                video.currentTime = Math.max(0, video.currentTime + seconds);
            });
        }
    }

    togglePlay(): void {
        const button = this.dockButton(DOCK_PLAY);
        if (button) {
            button.click();
            return;
        }
        const video = this.video();
        if (!video) {
            return;
        }
        if (video.paused) {
            wantFilm(video, () => void video.play()?.catch(() => undefined));
        } else {
            video.pause();
        }
    }

    private video(): HTMLVideoElement | null {
        return this.element.querySelector('video');
    }

    private dockButton(selector: string): HTMLButtonElement | null {
        const found = this.element.querySelector(selector);
        const button = found?.closest('button') ?? null;
        return button && !button.disabled ? button : null;
    }
}
