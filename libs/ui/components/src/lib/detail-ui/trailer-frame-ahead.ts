import { DOCUMENT, inject, Injectable } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

/** A trailer made ready and not opened is let go after this long. */
export const TRAILER_AHEAD_KEPT_MS = 15_000;
/** The pace at which the player is asked to play, until it says it does … */
const PLAY_EVERY_MS = 100;
/** … and for how long: past it, YouTube's own button is there. */
const PLAY_FOR_MS = 10_000;
/** YouTube's player states « playing » and « buffering ». */
const STARTED: readonly unknown[] = [1, 3];

/** Moves a frame without loading it again (Chromium 133). */
interface MovesNodes {
    moveBefore?(node: Node, child: Node | null): void;
}

/** A frame made ready, to be placed in the modal that opens. */
export interface TrailerAhead {
    /** Places the frame and plays it. Returns what stops the asking. */
    placeIn(place: HTMLElement): () => void;
}

/**
 * YouTube's player, loaded without playing while the pointer rests on the
 * trailer's button (5-BANDE-ANNONCE-DES-LE-SURVOL-F3), out of sight, one at a
 * time: the modal then takes it as it is. Nothing is made ready in the phone
 * app, where nothing rests on a button, nor by a browser that would load the
 * frame again when it moves.
 */
@Injectable({ providedIn: 'root' })
export class TrailerFrameAhead {
    private readonly document = inject(DOCUMENT);
    private kept: {
        readonly embedUrl: string;
        readonly corner: HTMLElement;
        readonly frame: HTMLIFrameElement;
        timer: ReturnType<typeof setTimeout>;
    } | null = null;

    prepare(embedUrl: string, title: string): void {
        const body: MovesNodes & HTMLElement = this.document.body;
        if (phoneApp() || !body.moveBefore) return;
        if (this.kept?.embedUrl === embedUrl) {
            clearTimeout(this.kept.timer);
            this.kept.timer = this.letGoLater();
            return;
        }
        const url = answering(embedUrl);
        if (!url) return;
        this.letGo();

        const corner = this.document.createElement('div');
        // The size it will have (YouTube picks its picture by it), unseen, and
        // out of the keyboard's way.
        corner.style.cssText =
            'position:fixed;left:0;top:0;z-index:-1;width:min(880px,calc(100vw - 48px));aspect-ratio:16/9;opacity:0;pointer-events:none';
        corner.inert = true;
        const frame = this.document.createElement('iframe');
        frame.className = 'trailer__iframe';
        frame.style.cssText =
            'position:absolute;inset:0;width:100%;height:100%;border:0';
        frame.title = title;
        frame.allow =
            'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.allowFullscreen = true;
        frame.src = url;
        corner.append(frame);
        body.append(corner);
        this.kept = { embedUrl, corner, frame, timer: this.letGoLater() };
    }

    /** The frame made ready for this trailer, once; null when there is none. */
    take(embedUrl: string): TrailerAhead | null {
        const kept = this.kept;
        if (kept?.embedUrl !== embedUrl) {
            this.letGo();
            return null;
        }
        clearTimeout(kept.timer);
        this.kept = null;
        return {
            placeIn: (place) => {
                (place as MovesNodes).moveBefore?.(kept.frame, null);
                kept.corner.remove();
                return playUntilStarted(kept.frame, embedUrl);
            },
        };
    }

    private letGoLater(): ReturnType<typeof setTimeout> {
        return setTimeout(() => this.letGo(), TRAILER_AHEAD_KEPT_MS);
    }

    private letGo(): void {
        if (!this.kept) return;
        clearTimeout(this.kept.timer);
        this.kept.corner.remove();
        this.kept = null;
    }
}

/** The trailer's address for a frame that takes orders; it does not play yet. */
function answering(embedUrl: string): string | null {
    try {
        const url = new URL(embedUrl);
        url.searchParams.set('enablejsapi', '1');
        return url.toString();
    } catch {
        return null;
    }
}

/**
 * A player still loading hears nothing: it is asked again until it says it
 * plays, refuses the video, or he clicks in it (its frame takes the window's
 * focus) — a trailer he pauses at once stays paused.
 */
function playUntilStarted(
    frame: HTMLIFrameElement,
    embedUrl: string
): () => void {
    const youtube = new URL(embedUrl).origin;
    const tell = (order: object) =>
        frame.contentWindow?.postMessage(JSON.stringify(order), '*');
    const ask = () => {
        tell({ event: 'listening' });
        tell({ event: 'command', func: 'playVideo', args: [] });
    };
    const hear = (message: MessageEvent) => {
        if (
            message.origin === youtube &&
            message.source === frame.contentWindow &&
            isOver(message.data)
        ) {
            stop();
        }
    };
    const clickedIn = () => {
        if (document.activeElement === frame) stop();
    };
    const asking = setInterval(ask, PLAY_EVERY_MS);
    const giveUp = setTimeout(() => stop(), PLAY_FOR_MS);
    const stop = () => {
        clearInterval(asking);
        clearTimeout(giveUp);
        window.removeEventListener('message', hear);
        window.removeEventListener('blur', clickedIn);
    };
    window.addEventListener('message', hear);
    window.addEventListener('blur', clickedIn);
    ask();
    return stop;
}

function isOver(data: unknown): boolean {
    try {
        const said = JSON.parse(String(data));
        return (
            said?.event === 'onError' ||
            STARTED.includes(said?.info?.playerState) ||
            (said?.event === 'onStateChange' && STARTED.includes(said.info))
        );
    } catch {
        return false;
    }
}
