import type {
    AudioRelaySubtitleCue,
    AudioRelaySubtitlePicture,
} from '@iptvnator/shared/interfaces';

/**
 * Idea 17 (Hugo, 23 Dec 2026 at 00:13): the subtitles of a Blu-ray or a DVD
 * are pictures. Their track is one of the element's like any other — the menu,
 * the title's memory and the delay hold it as they hold a text one — but its
 * cues are empty: the element draws nothing, and `SubtitlePictureLayer` shows
 * the picture each one stands for.
 */

/** The picture a cue stands for, and where the relay gives it. */
export interface SubtitleCuePicture extends AudioRelaySubtitlePicture {
    readonly url: string;
}

const pictureTracks = new WeakSet<TextTrack>();
const cuePictures = new WeakMap<TextTrackCue, SubtitleCuePicture>();

export function markPictureSubtitleTrack(track: TextTrack): void {
    pictureTracks.add(track);
}

/** True for a track whose lines are pictures: no size nor colour to set. */
export function isPictureSubtitleTrack(track: TextTrack): boolean {
    return pictureTracks.has(track);
}

export function pictureOfCue(cue: TextTrackCue): SubtitleCuePicture | null {
    return cuePictures.get(cue) ?? null;
}

/**
 * Puts the picture of `line` on its track; null when there is nothing to put.
 * `shift`: from the film's seconds to the element's. `relayUrl`: the relay's
 * address of the film, which has its pictures under it.
 */
export function addPictureCue(
    track: TextTrack,
    Cue: new (start: number, end: number, text: string) => VTTCue,
    line: AudioRelaySubtitleCue,
    shift: number,
    relayUrl: string
): VTTCue | null {
    const { picture } = line;
    const end = line.endSeconds + shift;
    // Over before the relay's start: it can never show.
    if (end <= 0 || !isPicture(picture)) return null;
    try {
        const cue = new Cue(Math.max(0, line.startSeconds + shift), end, '');
        cuePictures.set(cue, {
            ...picture,
            url: `${relayUrl}/subtitle/${picture.id}.png`,
        });
        track.addCue(cue);
        return cue;
    } catch {
        // A line the runtime refuses costs only itself.
        return null;
    }
}

/**
 * The line of a picture already told, with its true end this time (a Blu-ray
 * tells it with the next subtitle): it takes the place of the one before in
 * `lines`, and its cue in `placed` ends then. False: it is on no cue.
 */
export function endPictureLine(
    line: AudioRelaySubtitleCue,
    shift: number,
    lines: AudioRelaySubtitleCue[],
    placed: readonly VTTCue[]
): boolean {
    const id = line.picture?.id;
    const at = lines.findIndex(({ picture }) => picture?.id === id);
    if (at >= 0) lines[at] = line;
    const cue = placed.find((one) => pictureOfCue(one)?.id === id);
    if (cue) cue.endTime = Math.max(0, line.endSeconds + shift);
    return cue !== undefined;
}

/** The phone reads it from its server: only what can be placed. */
function isPicture(
    picture: AudioRelaySubtitlePicture | undefined
): picture is AudioRelaySubtitlePicture {
    if (!picture || !Number.isInteger(picture.id)) return false;
    const { planeWidth, planeHeight, x, y, width, height } = picture;
    return (
        [x, y].every((value) => Number.isFinite(value)) &&
        [planeWidth, planeHeight, width, height].every(
            (value) => Number.isFinite(value) && value > 0
        )
    );
}
