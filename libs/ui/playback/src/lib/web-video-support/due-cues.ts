import { isPictureSubtitleTrack } from './web-video-subtitle-pictures';

/** The lines on at the film's second, on the tracks `video` shows. */
export interface DueCues {
    readonly cues: readonly TextTrackCue[];
    /** The film's second at which they change; `Infinity`: they never do. */
    readonly until: number;
}

/**
 * Read here, by the film's own time, never from `activeCues`: that list
 * follows the page's timers, slowed down while it is hidden, and stays empty
 * on an element that plays nothing itself (a film of Android's, 4.19).
 */
export function dueCues(video: HTMLVideoElement): DueCues {
    const time = video.currentTime;
    const found: TextTrackCue[] = [];
    let until = Infinity;
    for (const track of Array.from(video.textTracks ?? [])) {
        const cues = track.mode === 'showing' ? track.cues : null;
        const due: TextTrackCue[] = [];
        // In the order of their start: past the film's time, none is on.
        for (let index = 0; cues && index < cues.length; index++) {
            const cue = cues[index];
            if (cue.startTime > time) {
                until = Math.min(until, cue.startTime);
                break;
            }
            if (cue.endTime > time) {
                until = Math.min(until, cue.endTime);
                due.push(cue);
            }
        }
        // Of pictures, the last alone: one goes as the next one comes.
        found.push(...(isPictureSubtitleTrack(track) ? due.slice(-1) : due));
    }
    return { cues: found, until };
}
