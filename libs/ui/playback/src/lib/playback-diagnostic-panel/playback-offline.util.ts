import type { StreamProbeAnswer } from '@iptvnator/services';

/**
 * 4-27 (idea 57, Hugo, 9 Dec 2026 at 20:50: « 57. » — « Hors ligne, le
 * lecteur dit « Pas de connexion internet » au lieu de « Reconnexion… » et
 * propose les téléchargements »). The old Aurora's D692 (Hugo, 10 Oct 2026:
 * « il me dit reconnexion puis apres ile me dit le serveur refuse ce flux
 * […] alors que nan juste pas de connexion »): its player never read the
 * device's network and blamed the stream or its server.
 */
export const PLAYBACK_OFFLINE = 'PLAYBACK_DIAGNOSTICS.OFFLINE';

/** The address of the Downloads page (the bar's tab). */
export const DOWNLOADS_PAGE = '/workspace/downloads';

/**
 * An address read over the network: `http` or `https`. A downloaded file (a
 * disk path, `file://`) needs none, and is never told « no connection ».
 */
export function readsOverNetwork(url: string | undefined): boolean {
    return /^https?:\/\//i.test(url ?? '');
}

/**
 * A server that answered with an HTTP status since the device went offline
 * proves the connection: its answer goes first (the old Aurora's rule) —
 * `navigator.onLine` false is a hint, not a proof.
 */
export function answeredSince(
    answer: StreamProbeAnswer | null,
    offlineSince: number
): boolean {
    return (
        !!answer &&
        !answer.unreachable &&
        answer.httpStatus > 0 &&
        answer.at >= offlineSince
    );
}
