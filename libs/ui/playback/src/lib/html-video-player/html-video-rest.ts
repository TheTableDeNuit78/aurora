/**
 * C652 (23 Dec 2026): short pauses change nothing. The provider counts a
 * closed connection 302 to 307 s more: a « Lecture » in those five minutes
 * may find the account full of this very film.
 */
export const REST_AFTER_MS = 15 * 60_000;

/** Chromium closes it 4 to 5 s after (measured); past this, left as it was. */
export const REST_CLOSING_MS = 40_000;

/** Heard on the `<video>` and above it. */
export const FILM_RESTED = 'filmrested';

export interface FilmRested {
    /** When its connection closed. */
    readonly closedAt: number;
}

/** Small enough for Chromium to take it for a film nobody looks at. */
const SMALL = '0.05';

export interface HtmlVideoRestConfig {
    readonly video: HTMLVideoElement;
    /** A film of the PC read straight from its address: no other is counted. */
    readonly canRest: () => boolean;
    /** Still so, paused by him, no failure of its own, not in its window. */
    readonly mayRest: () => boolean;
}

/**
 * IDEE-160 (« Une longue pause rend ta place », his choice of 22 Dec 2026):
 * a film paused on screen keeps its connection for ever, and his downloads
 * wait for the account's place behind it. After a long pause, when one waits,
 * the film is put to sleep: Chromium closes the connection of a small paused
 * film by itself (`WebMediaPlayerImpl::OnIdleTimeout`), so it is made small
 * for a few seconds, under a copy of its picture. Nothing moves on screen; his
 * « Lecture » plays at once on what it holds (11 to 13 ms, measured on 23 Dec
 * 2026), the account asked meanwhile (`WebPlayerCutRestart`).
 */
export class HtmlVideoRest {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private awaited = false;
    /** The pause is long enough, and nothing was tried in it yet. */
    private due = false;
    private closedAt: number | null = null;
    private copy: HTMLCanvasElement | null = null;

    constructor(private readonly config: HtmlVideoRestConfig) {}

    paused(): void {
        this.woken();
        if (!this.config.canRest()) return;
        this.later(REST_AFTER_MS, () => {
            this.due = true;
            this.consider();
        });
    }

    /** « Lecture », another film, the player closed. */
    woken(): void {
        this.stopTimer();
        this.due = false;
        this.closedAt = null;
        this.grow();
    }

    /** A jump opens it again: another pause, from there. */
    jumped(): void {
        if (this.config.video.paused) this.paused();
        else this.woken();
    }

    /** A download waits for this film's place, or none does any more. */
    placeAwaited(awaited: boolean): void {
        this.awaited = awaited;
        this.consider();
    }

    /** Its connection closed in this pause, by itself or made to. */
    closed(at: number): void {
        this.closedAt = at;
        this.consider();
    }

    private consider(): void {
        const { closedAt, copy } = this;
        if (!this.due || !this.config.mayRest()) return;
        if (closedAt === null) {
            if (this.awaited && !copy) this.shrink();
            return;
        }
        if (!this.awaited && !copy) return;
        this.due = false;
        this.stopTimer();
        this.grow();
        this.config.video.dispatchEvent(
            new CustomEvent<FilmRested>(FILM_RESTED, {
                bubbles: true,
                detail: { closedAt },
            })
        );
    }

    private shrink(): void {
        const { video } = this.config;
        const copy = copyOfPicture(video);
        if (!copy) {
            this.due = false;
            return;
        }
        this.copy = copy;
        video.after(copy);
        // Never a `transform`: see the formats in the component's styles.
        video.style.scale = SMALL;
        this.later(REST_CLOSING_MS, () => {
            this.due = false;
            this.grow();
        });
    }

    private grow(): void {
        const { copy } = this;
        if (!copy) return;
        this.copy = null;
        this.config.video.style.scale = '';
        // The film draws its own picture again before the copy goes.
        requestAnimationFrame(() => requestAnimationFrame(() => copy.remove()));
    }

    private later(delayMs: number, run: () => void): void {
        this.stopTimer();
        this.timer = setTimeout(() => {
            this.timer = null;
            run();
        }, delayMs);
    }

    private stopTimer(): void {
        clearTimeout(this.timer ?? undefined);
        this.timer = null;
    }
}

/** The picture shown, laid over the film exactly, in its own format. */
function copyOfPicture(video: HTMLVideoElement): HTMLCanvasElement | null {
    const copy = document.createElement('canvas');
    copy.width = video.videoWidth;
    copy.height = video.videoHeight;
    const drawing = copy.getContext('2d');
    if (!drawing || !copy.width || !copy.height) return null;
    drawing.drawImage(video, 0, 0);
    const shown = getComputedStyle(video);
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
        position: 'absolute',
        inset: '0',
        margin: 'auto',
        width: shown.width,
        height: shown.height,
        objectFit: shown.objectFit,
    });
    copy.style.setProperty(
        'object-view-box',
        shown.getPropertyValue('object-view-box')
    );
    return copy;
}
