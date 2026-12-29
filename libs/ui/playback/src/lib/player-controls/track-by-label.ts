import type { PlayerTrack } from './player-controls.model';
import {
    documentLocale,
    languageTag,
    trackLanguageNames,
} from '../web-video-support/web-video-native-audio-tracks';
import { cleanTrackTitle } from '../web-video-support/web-video-track-title';

/**
 * The name a choice is kept under. Idea 17: a film may hold the same subtitles
 * as text and as pictures, both « Français ». « PGS » is a format: a film with
 * only one of the two finds it all the same ({@link namedOnce}).
 */
export function keptLabel({ label, picture }: PlayerTrack): string {
    return picture ? `${label} · PGS` : label;
}

/** The track a remembered line names (`TitleChoices`): by its exact name, else by an older one. */
export function trackByLabel(
    tracks: PlayerTrack[],
    label: string | undefined
): PlayerTrack | undefined {
    return label === undefined
        ? undefined
        : (tracks.find((track) => keptLabel(track) === label) ??
              (label
                  ? tracks.find((track) => namedOnce(track, label))
                  : undefined));
}

/**
 * Whether a choice was kept under an older name of this track: the names
 * changed (3R-NOMS-PISTES-REDITE-F5: « Français · French SDH - SubRip » is
 * now « Français · SDH »), and both, cleaned of the track's language and
 * format, still say the same.
 */
function namedOnce(track: PlayerTrack, label: string): boolean {
    const raw = track.language ?? '';
    const names = trackLanguageNames(raw, languageTag(raw), documentLocale());
    return (
        cleanTrackTitle(label, names) === cleanTrackTitle(track.label, names)
    );
}
