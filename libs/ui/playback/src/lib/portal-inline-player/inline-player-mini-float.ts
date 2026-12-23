import {
    MINI_FLOAT_CHROME,
    MINI_FLOAT_FRAME_NAME,
    MINI_FLOAT_HEIGHT,
    MINI_FLOAT_WIDTH,
} from '@iptvnator/shared/interfaces';
import type { PlayerRemoteNext } from '../player-controls/player-remote';
import { MiniFloatLines } from './inline-player-mini-float-lines';
import {
    MINI_FLOAT_ICON_MUTED,
    MINI_FLOAT_ICON_PAUSE,
    MINI_FLOAT_ICON_PLAY,
    MINI_FLOAT_ICON_SOUND,
    MINI_FLOAT_POINTER_CLASS,
    MiniFloatParts,
    MiniFloatTexts,
    buildMiniFloatPage,
    miniFloatContain,
} from './inline-player-mini-float-page';

/**
 * 4b-1 b — the PC's mini out of the app, over the other windows of Windows
 * (`notes/maquettes-validees/mini.html`, frame 2: « quand on réduit Aurora
 * ou qu'on passe à une autre fenêtre, le mini sort de l'app »).
 *
 * Its window is the one `window.open` the main process lets through
 * (`MINI_FLOAT_FRAME_NAME`, about:blank: frameless, on top, out of the
 * taskbar — `mini-float-window.ts`); its page is drawn from Aurora's side
 * (`inline-player-mini-float-page.ts`). Its picture is Aurora's own
 * `<video>`, which goes on playing hidden, copied into a canvas at each
 * frame of the little window: nothing reloads the stream (a provider grants
 * one connection; moving the `<video>` into another window reloads it — the
 * probe of 16 Dec 2026, `notes/fenetre-5-travail/4b-1/PLAN.md`).
 *
 * It PULLS what it shows at each of its frames (`read`), the pause and the
 * sound straight from the `<video>`: Aurora away, its own timers are slowed
 * down and its change detection with them, while the little window, in
 * front, keeps its frames.
 */

/** What the little window shows, read at each of its frames. */
export interface MiniFloatView {
    readonly title: string;
    /** Under the title: the episode, the year, or the channel's name. */
    readonly line: string | null;
    /** A channel of Direct: the pill. */
    readonly live: boolean;
    /** A channel without its guide: neither bar nor time. */
    readonly showProgress: boolean;
    /** 0 → 1. */
    readonly progress: number;
    /** « 58:12 / 2:05:00 », or nothing yet. */
    readonly time: string;
    /** Ten seconds back and on. */
    readonly canSeek: boolean;
    /** The next episode or channel; `null`: nothing after. */
    readonly next: PlayerRemoteNext | null;
    /** Shown or not; `null`: this title gives none. */
    readonly subtitles: boolean | null;
}

export interface MiniFloatActions {
    /** ⏸ — the mini's own pause (`MiniPlayerService.togglePlay`). */
    togglePlay(): void;
    /** ✕ (or the window closed by Windows): the mini's ✕, the player stops. */
    close(): void;
    /** « Ouvrir Aurora »: its window back in front (the mini goes back in). */
    openApp(): void;
    /** The pin: the state the little window is in afterwards. */
    pin(onTop: boolean): Promise<boolean>;
    /** The big player's own commands (idea 2, `player-remote.ts`). */
    seekBy(seconds: number): void;
    next(): void;
    toggleSubtitles(): void;
}

export interface MiniFloatSource {
    /** Aurora's window, which opens the little one. */
    readonly opener: Window;
    /** Aurora's `<video>` of the mini, read at each frame (it may change). */
    readonly video: () => HTMLVideoElement | null;
    readonly read: () => MiniFloatView;
    readonly texts: MiniFloatTexts;
    readonly actions: MiniFloatActions;
    /** Aurora's `--pc-progress` (the bar's colour); empty: the mock-up's. */
    readonly progressColor: string;
    /** Aurora's font (`font-family` of the mini); empty: the mock-up's. */
    readonly fontFamily: string;
    /**
     * Whether the mouse is over the window, told by the main process: its
     * page does not see it where the window is dragged by. Gives its end.
     */
    readonly onPointer: ((tell: (over: boolean) => void) => () => void) | null;
}

export const MINI_FLOAT_FEATURES = `popup,width=${MINI_FLOAT_WIDTH},height=${MINI_FLOAT_HEIGHT}`;

/**
 * An image that does not change (paused, or waiting for the network) is
 * drawn again this often. Ten seconds after its page is hidden, Chromium
 * drops the picture of a film nobody has drawn for 5 s, and gives it back
 * only when the page is shown (`WebMediaPlayerImpl::DisableVideoTrackIfNeeded`,
 * `IsVideoBeingCaptured`): played again from the little window, the film had
 * its sound alone, over a still image, until Aurora came back.
 */
export const MINI_FLOAT_REDRAW_MS = 2_000;

export class MiniFloat {
    private done = false;
    private pinned = true;
    private pinning = false;
    private readonly parts: MiniFloatParts;
    /** What was last written: only a change touches the page. */
    private view: MiniFloatView | null = null;
    private paused: boolean | null = null;
    private muted: boolean | null = null;
    private readonly lines: MiniFloatLines;
    private stopPointer: (() => void) | null = null;
    private pixels = '';
    private frameVideo: HTMLVideoElement | null = null;
    private frameTime = NaN;
    /** When it was last drawn (`performance.now`). */
    private drawnAt = 0;

    /**
     * The little window opened and drawn; null when there is none (refused,
     * or out of Electron).
     */
    static open(source: MiniFloatSource): MiniFloat | null {
        let child: Window | null;
        try {
            child = source.opener.open(
                'about:blank',
                MINI_FLOAT_FRAME_NAME,
                MINI_FLOAT_FEATURES
            );
        } catch {
            child = null;
        }
        return child ? new MiniFloat(child, source) : null;
    }

    private constructor(
        private readonly child: Window,
        private readonly source: MiniFloatSource
    ) {
        const { actions } = source;
        this.parts = buildMiniFloatPage(
            child.document,
            source.opener.document,
            {
                texts: source.texts,
                fontFamily: source.fontFamily,
                progressColor: source.progressColor,
                on: {
                    pin: () => this.togglePin(),
                    close: () => actions.close(),
                    toggle: () => actions.togglePlay(),
                    sound: () => {
                        const video = source.video();
                        if (video) {
                            video.muted = !video.muted;
                        }
                    },
                    openApp: () => actions.openApp(),
                    back: () => actions.seekBy(-10),
                    forward: () => actions.seekBy(10),
                    next: () => actions.next(),
                    subtitles: () => actions.toggleSubtitles(),
                },
            }
        );
        this.lines = new MiniFloatLines(this.parts.lines);
        this.stopPointer =
            source.onPointer?.((over) =>
                child.document.documentElement.classList.toggle(
                    MINI_FLOAT_POINTER_CLASS,
                    over
                )
            ) ?? null;
        child.addEventListener('pagehide', this.onPageHide);
        this.frame();
    }

    /** It is gone (closed by us, by Windows, or with Aurora). */
    get closed(): boolean {
        return this.done || this.child.closed;
    }

    /** Ours: the mini goes back into Aurora, or ends. */
    close(): void {
        if (this.done) {
            return;
        }
        this.letGo();
        try {
            this.child.close();
        } catch {
            // Already gone with its window.
        }
    }

    /** Closed by Windows (Alt+F4…): as its ✕, the player stops. */
    private readonly onPageHide = (): void => {
        if (this.done) {
            return;
        }
        this.letGo();
        this.source.actions.close();
    };

    private letGo(): void {
        this.done = true;
        this.child.removeEventListener('pagehide', this.onPageHide);
        this.stopPointer?.();
        this.stopPointer = null;
    }

    private readonly frame = (): void => {
        if (this.done) {
            return;
        }
        if (this.child.closed) {
            this.onPageHide();
            return;
        }
        this.writeView(this.source.read());
        const video = this.source.video();
        this.writeButtons(video);
        this.lines.write(video, performance.now());
        this.drawPicture(video);
        this.child.requestAnimationFrame(this.frame);
    };

    private togglePin(): void {
        if (this.pinning) {
            return;
        }
        this.pinning = true;
        this.source.actions
            .pin(!this.pinned)
            .then(
                (onTop) => {
                    this.pinned = onTop === true;
                },
                () => undefined
            )
            .then(() => {
                this.pinning = false;
                this.parts.pin.setAttribute(
                    'aria-pressed',
                    String(this.pinned)
                );
            });
    }

    private writeView(view: MiniFloatView): void {
        const before = this.view;
        this.view = view;
        const parts = this.parts;
        if (before?.title !== view.title) {
            parts.title.textContent = view.title;
        }
        if (before?.line !== view.line) {
            parts.line.textContent = view.line ?? '';
            parts.line.hidden = !view.line;
        }
        if (before?.live !== view.live) {
            parts.live.hidden = !view.live;
        }
        if (before?.showProgress !== view.showProgress) {
            parts.bar.hidden = !view.showProgress;
        }
        if (before?.progress !== view.progress) {
            const progress = Math.min(1, Math.max(0, view.progress || 0));
            parts.fill.style.transform = `scaleX(${progress})`;
        }
        const time = view.showProgress ? view.time : '';
        if (parts.time.textContent !== time) {
            parts.time.textContent = time;
        }
        if (before?.canSeek !== view.canSeek) {
            parts.back.hidden = !view.canSeek;
            parts.forward.hidden = !view.canSeek;
        }
        if (before?.next !== view.next) {
            const { nextChannel, nextEpisode } = this.source.texts;
            parts.next.hidden = !view.next;
            parts.next.setAttribute(
                'aria-label',
                view.next === 'channel' ? nextChannel : nextEpisode
            );
        }
        if (before?.subtitles !== view.subtitles) {
            parts.subtitles.hidden = view.subtitles === null;
            parts.subtitles.setAttribute(
                'aria-pressed',
                String(view.subtitles === true)
            );
        }
    }

    private writeButtons(video: HTMLVideoElement | null): void {
        const { texts } = this.source;
        const { toggle, sound } = this.parts;
        const paused = !video || video.paused;
        if (paused !== this.paused) {
            this.paused = paused;
            toggle.innerHTML = paused
                ? MINI_FLOAT_ICON_PLAY
                : MINI_FLOAT_ICON_PAUSE;
            toggle.setAttribute(
                'aria-label',
                paused ? texts.play : texts.pause
            );
        }
        const muted = !!video?.muted;
        if (muted !== this.muted) {
            this.muted = muted;
            sound.innerHTML = muted
                ? MINI_FLOAT_ICON_MUTED
                : MINI_FLOAT_ICON_SOUND;
            sound.setAttribute('aria-label', muted ? texts.unmute : texts.mute);
            sound.setAttribute('aria-pressed', String(muted));
        }
    }

    /**
     * Aurora's picture into the canvas, at the screen's pixels: when the
     * video moved on (or the canvas changed); the same one again only every
     * `MINI_FLOAT_REDRAW_MS`, for Chromium to keep the film's picture.
     */
    private drawPicture(video: HTMLVideoElement | null): void {
        const canvas = this.parts.canvas;
        // All the window but its border, its top and its row (idea 2).
        const { innerWidth, innerHeight, devicePixelRatio } = this.child;
        const scale = devicePixelRatio || 1;
        const width = Math.max(1, Math.round((innerWidth - 2) * scale));
        const height = Math.max(
            1,
            Math.round((innerHeight - MINI_FLOAT_CHROME) * scale)
        );
        const pixels = `${width}x${height}`;
        const resized = pixels !== this.pixels;
        if (resized) {
            this.pixels = pixels;
            canvas.width = width;
            canvas.height = height;
        }
        const now = performance.now();
        if (
            !video ||
            video.readyState < 2 ||
            !video.videoWidth ||
            !video.videoHeight ||
            (!resized &&
                video === this.frameVideo &&
                video.currentTime === this.frameTime &&
                now - this.drawnAt < MINI_FLOAT_REDRAW_MS)
        ) {
            return;
        }
        const context = canvas.getContext('2d');
        if (!context) {
            return;
        }
        this.frameVideo = video;
        this.frameTime = video.currentTime;
        this.drawnAt = now;
        const place = miniFloatContain(
            video.videoWidth,
            video.videoHeight,
            width,
            height
        );
        context.clearRect(0, 0, width, height);
        try {
            // Without CORS the canvas is only « tainted »: shown, never read.
            context.drawImage(
                video,
                place.x,
                place.y,
                place.width,
                place.height
            );
        } catch {
            // A picture not ready yet: the next frame draws it.
            this.frameTime = NaN;
        }
    }
}
