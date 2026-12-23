import {
    ControlsPictureSlide,
    type PictureSlide,
} from '../player-controls/controls-picture-slide';
import type { InlinePlayerLock } from './inline-player-lock';

/** Let go this far down (of the height), the player goes small. */
const SMALL_SHARE = 0.25;

/** Thrown, at half the height a second or more, a shorter way does. */
const THROWN_SHARE = 0.08;
const THROWN_SHARE_PER_MS = 0.5 / 1000;

const RISE_MS = 200;

/**
 * Idea 179 (« tu tires l'image vers le bas : elle devient la petite vidéo du
 * coin […] l'image suit le doigt ; lâchée trop tôt, elle remonte »): on a
 * phone held upright, the big player follows the finger down over its page,
 * then does what its ‹ does — the fiches' player and Direct's alike. In
 * fullscreen, turned, locked or small, nothing. The picture alone is held:
 * its `touch-action` (`html-video-player.component.scss`) leaves it the way
 * down, and a button, a menu or a card over it keeps its own touches.
 */
export class InlinePlayerPull implements PictureSlide {
    private root: HTMLElement | null = null;
    /** The whole player, as the finger starts to pull it. */
    private shell: HTMLElement | null = null;
    private share = 0;
    private startedAt = 0;
    private rising: ReturnType<typeof setTimeout> | undefined;

    constructor(
        /** Offered on the big player alone, and holding it once locked. */
        private readonly lock: Pick<InlinePlayerLock, 'available' | 'locked'>,
        /** The player's own ‹. */
        private readonly back: () => void
    ) {}

    /** Follows the finger inside `root` until the returned stop. */
    watch(root: HTMLElement): () => void {
        const detach = new ControlsPictureSlide({
            down: true,
            onPicture: (event) =>
                (event.target as Element | null)?.closest(
                    '.html-video-player-picture'
                ) != null,
            slide: this,
        }).attach(root);
        this.root = root;
        return () => {
            detach();
            this.settle();
            this.root = null;
        };
    }

    start(): boolean {
        const shell = this.root?.closest<HTMLElement>('.player-shell--phone');
        if (
            !shell ||
            !this.lock.available() ||
            this.lock.locked() ||
            document.fullscreenElement ||
            window.innerHeight <= window.innerWidth
        ) {
            return false;
        }
        this.settle();
        this.shell = shell;
        this.startedAt = Date.now();
        return true;
    }

    move(share: number): void {
        this.share = Math.max(0, share);
        this.place(`translateY(${this.share * 100}%)`);
    }

    end(): void {
        const { share } = this;
        const speed = share / Math.max(1, Date.now() - this.startedAt);
        const thrown = share >= THROWN_SHARE && speed >= THROWN_SHARE_PER_MS;
        if (share < SMALL_SHARE && !thrown) {
            this.cancel();
            return;
        }
        this.settle();
        this.back();
    }

    /** Back up, from the finger's last place. */
    cancel(): void {
        this.shell?.style.setProperty(
            'transition',
            `transform ${RISE_MS}ms ease-out`
        );
        this.place('none');
        this.rising = setTimeout(() => this.settle(), RISE_MS);
    }

    private place(transform: string): void {
        this.shell?.style.setProperty('transform', transform);
    }

    /** No trace left on the player: its sheets lay it out alone again. */
    private settle(): void {
        clearTimeout(this.rising);
        this.shell?.style.removeProperty('transition');
        this.shell?.style.removeProperty('transform');
    }
}
