import type { AudioRelaySubtitlePicture } from '@iptvnator/shared/interfaces';
import type { PictureBars } from '../player-controls/picture-bars';

/**
 * Where a subtitle that is a picture goes on the film (idea 17). It was drawn
 * for a plane — a Blu-ray's 1920 × 1080, a DVD's 720 × 576 — and the film is
 * rarely that shape any more: its black bars were cut off the file. So the
 * plane goes back around the film, centred, and the picture where the disc put
 * it: at its size, in the bar below the film when there is one. Then inside
 * the player, whatever the format: a line is never cut.
 */

/** The film in the player, as it is drawn now, in px. */
export interface FilmView {
    /** The player's room; a place is told from its top left. */
    readonly room: { readonly width: number; readonly height: number };
    /** The <video> in it: a forced shape leaves bars around it. */
    readonly video: {
        readonly left: number;
        readonly top: number;
        readonly width: number;
        readonly height: number;
    };
    /** Width / height of the film. */
    readonly ratio: number;
    /** The element's `object-fit`. */
    readonly fit: string;
    /** The shares of it left out on each side (`pictureCutOf`). */
    readonly cut: PictureBars;
}

export interface PicturePlace {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    /** The room under it: what the dock may take before it has to go up. */
    readonly below: number;
}

/** The tallest DVD: its pixels are not square, only the film tells its shape. */
const DVD_LINES = 576;
/** Between 4:3 and 16:9, the two shapes a DVD has. */
const WIDE_FILM = 1.5;

export function subtitlePicturePlace(
    picture: AudioRelaySubtitlePicture,
    view: FilmView
): PicturePlace {
    const { room, video, ratio } = view;
    const film = filmSize(view);
    const plane = planeRatio(picture, ratio);
    const across =
        (film.width * Math.max(1, plane / ratio)) / picture.planeWidth;
    const down =
        (film.height * Math.max(1, ratio / plane)) / picture.planeHeight;

    // The middle and the foot of the picture, from the plane's centre.
    const middle =
        video.left +
        video.width / 2 +
        (picture.x + picture.width / 2 - picture.planeWidth / 2) * across;
    const foot =
        video.top +
        video.height / 2 +
        (picture.y + picture.height - picture.planeHeight / 2) * down;

    const full = {
        width: picture.width * across,
        height: picture.height * down,
    };
    const shrink = Math.min(
        1,
        room.width / full.width,
        room.height / full.height
    );
    const width = full.width * shrink;
    const height = full.height * shrink;
    const left = within(middle - width / 2, room.width - width);
    const top = within(foot - height, room.height - height);
    return { left, top, width, height, below: room.height - top - height };
}

/** The whole film as drawn, what the format leaves out included. */
function filmSize({ video, ratio, fit, cut }: FilmView): {
    width: number;
    height: number;
} {
    if (fit === 'fill') return { width: video.width, height: video.height };
    // Its width when the part that is seen is as wide as the element, or as high.
    const byWidth = video.width / (1 - 2 * cut.width);
    const byHeight = (video.height * ratio) / (1 - 2 * cut.height);
    const width = (fit === 'cover' ? Math.max : Math.min)(byWidth, byHeight);
    return { width, height: width / ratio };
}

function planeRatio(
    { planeWidth, planeHeight }: AudioRelaySubtitlePicture,
    film: number
): number {
    if (planeHeight > DVD_LINES) return planeWidth / planeHeight;
    return film > WIDE_FILM ? 16 / 9 : 4 / 3;
}

function within(value: number, most: number): number {
    return Math.max(0, Math.min(value, most));
}
