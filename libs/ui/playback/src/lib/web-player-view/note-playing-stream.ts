import { effect, inject, untracked, type Signal } from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { PlayingStreamsService } from './playing-streams.service';
import { refusedAtFirstRequest } from './refused-at-first-request';

/**
 * Called once in a player view's constructor: notes the stream it reads, and
 * gives it back when the address changes or the view closes. 3R-C361A-EXE-
 * SANS-WARN: a failure (`diagnostic`) after its server answered — a 2xx,
 * closed without a picture, or once `started` — is noted too ({@link PlayingStreamsService.answered}),
 * and so is a wait given up ({@link PlayingStreamsService.silences}).
 * Gives back the note, to call right before the failure is told.
 */
export function notePlayingStream(
    streamUrl: Signal<string>,
    diagnostic?: () => PlaybackDiagnostic | null,
    started?: () => boolean
): () => void {
    const streams = inject(PlayingStreamsService);
    effect((onCleanup) => {
        const url = streamUrl();
        if (url) onCleanup(untracked(() => streams.begin(url)));
    });
    if (!diagnostic) return () => undefined;
    const note = () => {
        const issue = diagnostic();
        if (!issue) return;
        const url = streamUrl();
        const status = getDiagnosticHttpStatus(issue);
        const answered =
            (status !== undefined && status >= 200 && status < 300) ||
            // A .ts closed without a picture: answered, its status unknown to
            // the page (3R-VERSIONS-CHAINE-VIDE-TS-F4).
            issue.sourceAnsweredEmpty === true ||
            started?.() === true;
        if (url && answered) streams.answered(url);
        else if (url && refusedAtFirstRequest(issue, status))
            streams.refused(url, status);
        else if (url) streams.silences.note(url, issue);
    };
    effect(() => {
        if (diagnostic()) untracked(note);
    });
    // 3R-WARN-DES-ECHEC: the view notes its failure before it tells it, so
    // the page that hears the failure reads the answer at once — the
    // effect comes after.
    return () => untracked(note);
}
