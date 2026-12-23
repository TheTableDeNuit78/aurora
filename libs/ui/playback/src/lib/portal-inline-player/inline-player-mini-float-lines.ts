import { readStoredSubtitleStyle } from '../player-controls/subtitle-style';

/** The lines are looked for ten times a second: a film has thousands. */
export const MINI_FLOAT_LINES_MS = 100;

/**
 * Idea 2 — the subtitle lines on the little window's picture. That picture is
 * a copy of the `<video>` (`drawImage`), which leaves out the lines the
 * browser draws over it: they are read from the tracks it shows, and written
 * again here, at the size and colour chosen in the player.
 *
 * By the film's own time, never `activeCues`: that list follows the timers of
 * Aurora's page, slowed down while it is hidden.
 */
export class MiniFloatLines {
    private shown: readonly TextTrackCue[] = [];
    private lookedAt = -Infinity;

    constructor(private readonly box: HTMLElement) {}

    write(video: HTMLVideoElement | null, now: number): void {
        if (now - this.lookedAt < MINI_FLOAT_LINES_MS) {
            return;
        }
        this.lookedAt = now;
        const cues = video ? cuesOnPicture(video) : [];
        if (
            cues.length === this.shown.length &&
            cues.every((cue, index) => cue === this.shown[index])
        ) {
            return;
        }
        this.shown = cues;
        if (cues.length) {
            const { sizePercent, color } = readStoredSubtitleStyle();
            const { style } = this.box;
            style.setProperty('--taille', String(sizePercent / 100));
            style.setProperty('--couleur', color ?? '#fff');
        }
        this.box.replaceChildren(...cues.map((cue) => this.line(cue)));
    }

    private line(cue: TextTrackCue): HTMLElement {
        const doc = this.box.ownerDocument;
        const line = doc.createElement('span');
        const { getCueAsHTML, text } = cue as Partial<VTTCue>;
        if (getCueAsHTML) {
            line.append(doc.importNode(getCueAsHTML.call(cue), true));
        } else {
            line.textContent = text ?? '';
        }
        return line;
    }
}

function cuesOnPicture(video: HTMLVideoElement): TextTrackCue[] {
    const time = video.currentTime;
    const found: TextTrackCue[] = [];
    for (const track of Array.from(video.textTracks ?? [])) {
        const cues = track.mode === 'showing' ? track.cues : null;
        // In the order of their start: past the film's time, none is on.
        for (let index = 0; cues && index < cues.length; index++) {
            const cue = cues[index];
            if (cue.startTime > time) {
                break;
            }
            if (cue.endTime > time) {
                found.push(cue);
            }
        }
    }
    return found;
}
