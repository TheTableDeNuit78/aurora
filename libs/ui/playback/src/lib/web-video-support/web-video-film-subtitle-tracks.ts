import { markPictureSubtitleTrack } from './web-video-subtitle-pictures';

/**
 * The tracks `WebVideoFilmSubtitles` makes on the element, for the subtitle
 * menu: which ones no film uses now, and the one ⚙ chose before its relay.
 * Out of `web-video-film-subtitles.ts`, which reads and places the lines.
 */

interface FilmTrackRecord {
    readonly track: TextTrack;
    readonly label: string;
    readonly language: string;
    /** Idea 17: its lines are pictures. */
    readonly pictures: boolean;
}

/** Every film track each element got, for good: `addTextTrack` has no undo. */
const filmTracksByVideo = new WeakMap<HTMLVideoElement, FilmTrackRecord[]>();

/** The film tracks no film uses now: kept off the subtitle menu. */
const retiredTracks = new WeakSet<TextTrack>();

/** True for a film track whose relay stopped: the menu leaves it out. */
export function isRetiredFilmSubtitleTrack(track: TextTrack): boolean {
    return retiredTracks.has(track);
}

/** Its relay stopped: off the menu, until a film takes it back. */
export function retireFilmSubtitleTrack(track: TextTrack): void {
    // Retired first: the menu re-reads on the mode's `change`.
    retiredTracks.add(track);
    track.mode = 'disabled';
}

/** A retired track of the same name, language and kind, or a new one. */
export function takeFilmSubtitleTrack(
    video: HTMLVideoElement,
    label: string,
    language: string,
    pictures: boolean
): TextTrack | null {
    let records = filmTracksByVideo.get(video);
    if (!records) {
        records = [];
        filmTracksByVideo.set(video, records);
    }
    for (const record of records) {
        if (
            record.label === label &&
            record.language === language &&
            record.pictures === pictures &&
            retiredTracks.has(record.track)
        ) {
            retiredTracks.delete(record.track);
            // The mode of a track `addTextTrack` just made.
            record.track.mode = 'hidden';
            return record.track;
        }
    }
    try {
        const track = video.addTextTrack('subtitles', label, language);
        if (pictures) markPictureSubtitleTrack(track);
        records.push({ track, label, language, pictures });
        return track;
    } catch {
        return null;
    }
}

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the track ⚙ chose before its relay, shown
 * at the relay's first list — the subtitle menu takes it as its choice, as if
 * touched there (an « off » kept from before would hide it again).
 */
const chosenTracks = new WeakMap<HTMLVideoElement, TextTrack>();

/** ⚙ chose it before its relay, which lists it now. */
export function chooseFilmSubtitleTrack(
    video: HTMLVideoElement,
    track: TextTrack
): void {
    chosenTracks.set(video, track);
}

/** The film track ⚙ chose before its relay, until the menu takes it. */
export function chosenFilmSubtitleTrack(
    video: HTMLVideoElement
): TextTrack | null {
    return chosenTracks.get(video) ?? null;
}

/** The menu took it, or another choice came: forgotten. */
export function forgetChosenFilmSubtitleTrack(video: HTMLVideoElement): void {
    chosenTracks.delete(video);
}
