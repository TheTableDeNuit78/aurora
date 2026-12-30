import { dueCues } from '../web-video-support/due-cues';
import { dialogueOnly } from '../web-video-support/subtitle-dialogue-only.util';
import type { SubtitleCuePicture } from '../web-video-support/web-video-subtitle-pictures';
import { TIME_UPDATE_MS } from './phone-video-clock';
import { PhoneVideoPictures } from './phone-video-pictures';

/** Beside the `<video>`, after it: `WebVideoSubtitleStyle` styles its lines. */
export const PHONE_LINES_CLASS = 'phone-film-lines';
const SHEET_ID = 'phone-film-lines';

/**
 * As Chromium draws the lines of a film it plays (its `mediaControls.css`,
 * and `html-video-player.component.scss` for their place): 5 % of the
 * smallest side of the `<video>`, white on black at 80 %, 3em up from the
 * bottom or over the dock, with its slide. The forced shapes are that
 * sheet's too; the pictures rise as `subtitle-picture.component.scss` says.
 * In Android's small window, a popover: the page's own boxes no longer hold
 * it, and 5 % of so little could not be read.
 */
const SHEET = `
.${PHONE_LINES_CLASS} {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    margin: auto;
    padding: 0;
    border: 0;
    overflow: hidden;
    background: none;
    container-type: size;
    pointer-events: none;
}
[data-picture-format='16:9'] ~ .${PHONE_LINES_CLASS} { --shape: 1.7778; }
[data-picture-format='4:3'] ~ .${PHONE_LINES_CLASS} { --shape: 1.3333; }
[data-picture-format='16:9'] ~ .${PHONE_LINES_CLASS},
[data-picture-format='4:3'] ~ .${PHONE_LINES_CLASS} {
    width: min(100cqw, calc(100cqh * var(--shape)));
    height: min(100cqh, calc(100cqw / var(--shape)));
}
.${PHONE_LINES_CLASS} > * {
    --lift: max(
        var(--player-captions-lift, 0px),
        var(--player-captions-floor, 0px)
    );
    position: absolute;
    transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.${PHONE_LINES_CLASS} > div {
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column-reverse;
    color: #fff;
    font: 5cqmin sans-serif;
    letter-spacing: normal;
    text-align: center;
    white-space: pre-wrap;
    word-break: break-word;
    transform: translateY(calc(-1 * max(3em, var(--lift))));
}
.${PHONE_LINES_CLASS} > img {
    transform: translateY(
        calc(-1 * max(0px, var(--lift) - var(--picture-below, 0px)))
    );
}
.${PHONE_LINES_CLASS} p { margin: 0; }
.${PHONE_LINES_CLASS} p > span { background: rgba(0, 0, 0, 0.8); }
.${PHONE_LINES_CLASS}[popover] {
    position: fixed;
    width: 100%;
    height: 100%;
}
.${PHONE_LINES_CLASS}[popover] > * { transform: none; transition: none; }
.${PHONE_LINES_CLASS}[popover] > div {
    bottom: 0.5em;
    font-size: max(12px, 5cqmin);
}
@media (prefers-reduced-motion: reduce) {
    .${PHONE_LINES_CLASS} > * { transition: none; }
}
`;

/** Another subtitle, another place: all is looked at again. */
const VIDEO_EVENTS = ['seeked', 'pause', 'playing', 'ratechange', 'emptied'];
const LIST_EVENTS = ['change', 'addtrack', 'removetrack'];

/**
 * APK-MOBILE.md, 4.19: the subtitles of a film Android plays. The browser
 * draws none over an element that plays nothing itself: those Android reads
 * in the film, and those of a file loaded in the player, are written here,
 * as it would have done.
 */
export class PhoneVideoLines {
    private box: HTMLElement | null = null;
    private stack: HTMLElement | null = null;
    /** Made with the first one: most films have none. */
    private pictures: PhoneVideoPictures | null = null;
    /** What Android shows now of the film's own subtitle. */
    private said: readonly string[] = [];
    private dialogue = false;
    /** The lines of a loaded file, the same from one second to the other. */
    private file: readonly string[] = [];
    private from = 0;
    private until = 0;
    private drawn = '';
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly video: () => HTMLVideoElement) {}

    open(): void {
        if (this.box) return;
        const video = this.video();
        const doc = video.ownerDocument;
        if (!doc.getElementById(SHEET_ID)) {
            const sheet = doc.createElement('style');
            sheet.id = SHEET_ID;
            sheet.textContent = SHEET;
            doc.head.appendChild(sheet);
        }
        this.box = doc.createElement('div');
        this.box.className = PHONE_LINES_CLASS;
        this.stack = this.box.appendChild(doc.createElement('div'));
        video.parentElement?.append(this.box);
        video.addEventListener('timeupdate', this.goOn);
        for (const event of VIDEO_EVENTS)
            video.addEventListener(event, this.look);
        for (const event of LIST_EVENTS)
            video.textTracks?.addEventListener?.(event, this.look);
        this.look();
    }

    /** Nothing of it stays in the page. */
    close(): void {
        if (!this.box) return;
        clearTimeout(this.timer);
        const video = this.video();
        video.removeEventListener('timeupdate', this.goOn);
        for (const event of VIDEO_EVENTS)
            video.removeEventListener(event, this.look);
        for (const event of LIST_EVENTS)
            video.textTracks?.removeEventListener?.(event, this.look);
        this.pictures?.destroy();
        this.pictures = null;
        this.box.remove();
        this.box = null;
        this.stack = null;
        this.said = [];
        this.drawn = '';
    }

    /** Told again at each report, most often the same. */
    say(
        lines: readonly string[],
        pictures: readonly SubtitleCuePicture[]
    ): void {
        if (!this.box) return;
        this.said = lines;
        this.draw();
        if (pictures.length)
            this.pictures ??= new PhoneVideoPictures(this.video(), this.box);
        this.pictures?.show(pictures);
    }

    /** « Dialogue only » (idea 18), or the lines of a file moved. */
    change(dialogue: boolean): void {
        this.dialogue = dialogue;
        this.look();
    }

    /** Android's small window shows them too, over a page it hides. */
    setAlone(alone: boolean): void {
        const { box } = this;
        if (!box || alone === box.hasAttribute('popover')) return;
        if (alone) {
            box.setAttribute('popover', 'manual');
            box.showPopover?.();
        } else {
            // Without its attribute, a popover is back in its place.
            box.removeAttribute('popover');
        }
    }

    /** `timeupdate`, four times a second: most often nothing changed. */
    private readonly goOn = (): void => {
        const { currentTime } = this.video();
        if (currentTime < this.from || currentTime >= this.until) this.look();
        else this.wake();
    };

    private readonly look = (): void => {
        if (!this.box) return;
        const video = this.video();
        const before = this.from;
        this.from = video.currentTime;
        const { cues, until } = dueCues(video);
        this.until = until;
        this.file = cues.map((cue) => (cue as VTTCue).text ?? '');
        this.draw();
        // A film that waits stands still: its next `timeupdate` goes on.
        if (this.from !== before) this.wake();
    };

    /** A line comes and goes on time, not at the next `timeupdate`. */
    private wake(): void {
        clearTimeout(this.timer);
        const video = this.video();
        const wait =
            ((this.until - video.currentTime) * 1000) / video.playbackRate;
        if (!video.paused && wait < TIME_UPDATE_MS)
            this.timer = setTimeout(this.look, wait);
    }

    private draw(): void {
        // A file's « dialogue only » is its own (`WebVideoExternalSubtitles`).
        const said = this.dialogue ? this.said.map(dialogueOnly) : this.said;
        const lines = [...said, ...this.file].filter((line) => line !== '');
        const drawn = JSON.stringify(lines);
        if (drawn === this.drawn) return;
        this.drawn = drawn;
        this.stack?.replaceChildren(...lines.map((line) => this.line(line)));
    }

    /**
     * The browser's own reading of a line: `<i>`, `<b>`, `<u>`, and no other
     * tag of a film or of a file ever reaches the page.
     */
    private line(text: string): HTMLElement {
        const doc = this.video().ownerDocument;
        const line = doc.createElement('p');
        const words = line.appendChild(doc.createElement('span'));
        const Cue = (globalThis as { VTTCue?: typeof VTTCue }).VTTCue;
        if (Cue) words.append(new Cue(0, 1, text).getCueAsHTML());
        else words.textContent = text;
        return line;
    }
}
