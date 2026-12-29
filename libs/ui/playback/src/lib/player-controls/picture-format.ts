import { InjectionToken, type Signal } from '@angular/core';
import { hasPictureBars, type PictureBars } from './picture-bars';
import type { PlayerPreset } from './player-controls.model';

/**
 * Idea 4: the format the settings give what plays — a film, a series or a
 * channel —, `no` for the whole picture. A title whose format was chosen by
 * hand keeps its own. Provided by the player view; absent, the whole picture.
 */
export const PLAYER_START_PICTURE_FORMAT = new InjectionToken<Signal<string>>(
    'PLAYER_START_PICTURE_FORMAT'
);

/**
 * How the picture sits in the player (3R-FORMAT-IMAGE-LECTEUR-F1; Hugo,
 * 22 Dec 2026 at 09:22: « Des fois, il a des barres noires en haut et en bas
 * de l'écran et à gauche, à droite »; C624 B):
 *
 * - `no`: the whole picture, with its bars — the start;
 * - `cover`: it fills the player, its edges cut, never distorted;
 * - `zoom`: filled too, past the bars drawn inside the file itself: those
 *   measured in this film (`zoom:<height %>:<width %>`, idea 3), else those
 *   of the widest film;
 * - `fill`: stretched to the player (distorts), `16:9` and `4:3`: stretched
 *   to that shape, for a file that announces a wrong one. ⚙ only.
 *
 * `html-video-player.component.scss` draws each one from the attribute
 * {@link applyPictureFormat} sets: nothing runs when the player is resized.
 */
export const PICTURE_FORMATS: ReadonlyArray<PlayerPreset<string>> = [
    { value: 'no', label: 'Whole' },
    { value: 'cover', label: 'Filled' },
    { value: 'zoom', label: 'Enlarged' },
    { value: 'fill', label: 'Stretched' },
    { value: '16:9', label: '16:9' },
    { value: '4:3', label: '4:3' },
];

/** The formats said in words; the others are their own label (« 16:9 »). */
const LABEL_KEYS: Readonly<Record<string, string>> = {
    no: 'EMBEDDED_MPV.PLAYER.ASPECT_DEFAULT',
    cover: 'EMBEDDED_MPV.PLAYER.ASPECT_FILLED',
    zoom: 'EMBEDDED_MPV.PLAYER.ASPECT_ENLARGED',
    fill: 'EMBEDDED_MPV.PLAYER.ASPECT_STRETCHED',
};

/** The translation key of a format, or null when its label is the word. */
export function pictureFormatLabelKey(format: string): string | null {
    return LABEL_KEYS[pictureFormatName(format)] ?? null;
}

/** One of {@link PICTURE_FORMATS}, whatever cut the format carries. */
export function pictureFormatName(format: string): string {
    return format.startsWith('zoom:') ? 'zoom' : format;
}

/** The enlarged format for the bars measured; unknown, the widest film's. */
export function enlargedFormat(bars: PictureBars | null): string {
    if (!bars) {
        return 'zoom';
    }
    const { height, width } = hasPictureBars(bars)
        ? bars
        : { height: 0, width: 0 };
    return `zoom:${(height * 100).toFixed(2)}:${(width * 100).toFixed(2)}`;
}

/** The button's round; the formats that distort never come up in it. */
const BUTTON_ROUND = ['no', 'cover', 'zoom'];

/**
 * The widest film format in use. A film of that shape inside a 16:9 file
 * loses the bars above and below it; a 4:3 series inside a 16:9 file loses
 * the ones beside it too (enlarged 2.39 / 1.78 = 1.34 times, 1.33 needed).
 */
const WIDEST_PICTURE = 2.39;

/** From it on each side, in percent, no picture would be left. */
const WHOLE_CUT = 50;

/** Under 2 %, two formats look the same: the button skips the second. */
const SEEN = 1.02;

/**
 * The format one press of the button goes to: whole → filled → enlarged →
 * whole, skipping a step that would change nothing on screen (a 16:9 film
 * already fills a 16:9 screen). From a format chosen in ⚙: back to whole.
 */
export function nextPictureFormat(
    current: string,
    formats: ReadonlyArray<PlayerPreset<string>>,
    /** Width / height of the picture; missing while nothing is known. */
    picture: number | undefined,
    /** Width / height of the player. */
    screen: number
): string {
    const known =
        picture !== undefined && picture > 0 && screen > 0 && screen < Infinity;
    // How large each step draws the picture, for the same player and file.
    const sizes: Record<string, number> = known
        ? {
              no: Math.min(screen, picture),
              cover: Math.max(screen, picture),
              zoom: Math.max(screen, picture, WIDEST_PICTURE),
          }
        : { no: 1, cover: 2, zoom: 3 };
    const at = BUTTON_ROUND.indexOf(current);
    if (at < 0) {
        return 'no';
    }
    return (
        BUTTON_ROUND.slice(at + 1).find(
            (step) =>
                sizes[step] > sizes[current] * SEEN &&
                formats.some((format) => format.value === step)
        ) ?? 'no'
    );
}

/** `object-view-box`, which cuts the file's own bars (Chromium 104). */
function canEnlarge(): boolean {
    return (
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('object-view-box', 'inset(10% 0)')
    );
}

/** The formats this browser can draw. */
export function supportedPictureFormats(): ReadonlyArray<PlayerPreset<string>> {
    return canEnlarge()
        ? PICTURE_FORMATS
        : PICTURE_FORMATS.filter((format) => format.value !== 'zoom');
}

/**
 * The format drawn for the one wanted: filled where this browser cannot
 * enlarge, none when it has neither.
 */
export function drawnPictureFormat(
    wanted: string | undefined,
    formats: ReadonlyArray<PlayerPreset<string>>
): string | undefined {
    if (wanted === undefined) {
        return undefined;
    }
    const name = pictureFormatName(wanted);
    return (name === 'zoom' ? [wanted, 'cover'] : [wanted]).find((step) =>
        formats.some(({ value }) => value === pictureFormatName(step))
    );
}

/** Width / height of the picture, once the element knows it. */
export function pictureRatioOf(video: HTMLVideoElement): number | undefined {
    const { videoWidth, videoHeight } = video;
    return videoWidth > 0 && videoHeight > 0
        ? videoWidth / videoHeight
        : undefined;
}

/** The shares of the file « enlarged » leaves out on each side. */
export function pictureCutOf(video: HTMLVideoElement): PictureBars {
    const share = (name: string) => {
        const cut = parseFloat(video.style.getPropertyValue(name));
        const enlarged = video.dataset['pictureFormat'] === 'zoom';
        return enlarged && Number.isFinite(cut) ? cut / 100 : 0;
    };
    return { height: share('--picture-cut'), width: share('--picture-sides') };
}

/**
 * Tells the sheet which format to draw. The enlarged one also needs how much
 * of the file to leave out: what was measured, else what its size alone gives,
 * read again at each media event, since a stream can change size on the way.
 */
export function applyPictureFormat(
    video: HTMLVideoElement,
    format: string
): void {
    const name = pictureFormatName(format);
    if (name === 'no') {
        delete video.dataset['pictureFormat'];
    } else if (video.dataset['pictureFormat'] !== name) {
        video.dataset['pictureFormat'] = name;
    }
    const cut =
        name === 'zoom' ? cutOf(video, format) : { height: 0, width: 0 };
    setCut(video, '--picture-cut', cut.height);
    setCut(video, '--picture-sides', cut.width);
}

/** The shares of the file to leave out on each side, in percent. */
function cutOf(
    video: HTMLVideoElement,
    format: string
): { height: number; width: number } {
    const measured = /^zoom:(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(format);
    if (measured) {
        const [height, width] = [Number(measured[1]), Number(measured[2])];
        if (height < WHOLE_CUT && width < WHOLE_CUT) {
            return { height, width };
        }
    }
    const picture = pictureRatioOf(video) ?? WIDEST_PICTURE;
    return {
        height: Math.max(0, (1 - picture / WIDEST_PICTURE) * 50),
        width: 0,
    };
}

function setCut(video: HTMLVideoElement, name: string, percent: number): void {
    const wanted = percent > 0 ? `${percent.toFixed(2)}%` : '';
    if (video.style.getPropertyValue(name) !== wanted) {
        video.style.setProperty(name, wanted);
    }
}
