import { InjectionToken } from '@angular/core';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';

export type NotePlaybackCut = (cut: PlaybackCut) => void;

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B): told of each cut of a film once
 * it is over, for the PC to keep. The app provides it
 * (`notePlaybackCutFactory`); without it, nothing is kept.
 */
export const NOTE_PLAYBACK_CUT = new InjectionToken<NotePlaybackCut>(
    'NOTE_PLAYBACK_CUT',
    { providedIn: 'root', factory: () => () => undefined }
);
