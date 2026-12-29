import { pictureRatioOf } from '../player-controls/picture-format';
import { readStoredSubtitleStyle } from '../player-controls/subtitle-style';
import { dueCues } from '../web-video-support/due-cues';
import { subtitlePicturePlace } from '../web-video-support/subtitle-picture-place';
import {
    pictureOfCue,
    type SubtitleCuePicture,
} from '../web-video-support/web-video-subtitle-pictures';

/** The lines are looked for ten times a second: a film has thousands. */
export const MINI_FLOAT_LINES_MS = 100;
/** The film's height its pictures are measured on: only shares are kept. */
const FILM_HEIGHT = 1000;

/**
 * Idea 2 — the subtitle lines on the little window's picture. That picture is
 * a copy of the `<video>` (`drawImage`), which leaves out the lines the
 * browser draws over it: they are read from the tracks it shows, and written
 * again here, at the size and colour chosen in the player.
 *
 * Idea 17: a subtitle that is a picture has an empty line; its picture goes
 * there instead, where the words would be.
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
        const cues = video ? dueCues(video).cues : [];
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
        const film = (video && pictureRatioOf(video)) ?? 16 / 9;
        this.box.replaceChildren(
            ...cues.map((cue) => {
                const picture = pictureOfCue(cue);
                return picture ? this.picture(picture, film) : this.line(cue);
            })
        );
    }

    /** The page's sheet draws it from its share of the film's height. */
    private picture(picture: SubtitleCuePicture, film: number): HTMLElement {
        const image = this.box.ownerDocument.createElement('img');
        const { width, height } = subtitlePicturePlace(picture, {
            // Never in its way: the sheet keeps it in the window.
            room: { width: 9 * FILM_HEIGHT, height: 9 * FILM_HEIGHT },
            video: {
                left: 0,
                top: 0,
                width: film * FILM_HEIGHT,
                height: FILM_HEIGHT,
            },
            ratio: film,
            fit: 'contain',
            cut: { height: 0, width: 0 },
        });
        image.src = picture.url;
        // Without a word: one the relay no longer keeps shows nothing.
        image.alt = '';
        image.style.setProperty('--film', String(film));
        image.style.setProperty('--part', String(width / FILM_HEIGHT));
        image.style.setProperty('--forme', String(width / height));
        return image;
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
