import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type {
    AskPlaceAfterCut,
    CutStream,
    NotePlaybackCut,
} from '@iptvnator/services';
import type { PlayingStreamsService } from './playing-streams.service';

/** Where the film was. */
export type CutMoment =
    | Pick<
          NonNullable<PlaybackDiagnostic['moment']>,
          'positionSeconds' | 'durationSeconds'
      >
    | undefined;

/** What `WebPlayerCutRestart` borrows of the player's view. */
export interface WebPlayerCutRestartDeps {
    readonly isLive: () => boolean;
    readonly offline: () => boolean;
    /** What is asked about: the stream as its engine reads it. */
    readonly stream: () => CutStream;
    /** The address this view noted in `PlayingStreamsService`. */
    readonly notedUrl: () => string;
    readonly ask: AskPlaceAfterCut;
    /** Told of each cut once it is over, for the PC to keep. */
    readonly note: NotePlaybackCut;
    readonly places: Pick<
        PlayingStreamsService,
        'placeLost' | 'placeBack' | 'placeRested'
    >;
    /** Starts the film again at its second; false when it could not. */
    readonly restart: () => boolean;
    /** The player says the cut, and drops the film unless he paused it. */
    readonly letGo: () => void;
    /** Shows the failure, as if it had just come. */
    readonly giveUp: (issue: PlaybackDiagnostic) => void;
    /** A try is about to start: what would follow it can be readied. */
    readonly filmCut: () => void;
}

/** The second a cut is noted at; null: the player gave none. */
export function wholeSeconds(value: number | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.floor(value)
        : null;
}
