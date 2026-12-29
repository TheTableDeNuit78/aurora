import { PlaybackDiagnosticCode } from '@iptvnator/playback/util';
import type {
    StreamProbeAnswer,
    StreamProbeService,
} from '@iptvnator/services';
import { isLocalFilmUrl } from '@iptvnator/shared/interfaces';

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
 * disk path, `file://`, or this PC’s own address for it) needs none, and is
 * never told « no connection ».
 */
export function readsOverNetwork(url: string | undefined): boolean {
    return /^https?:\/\//i.test(url ?? '') && !isLocalFilmUrl(url);
}

/**
 * The failures a server that lets no connection in gives, or no network at
 * all (measured in the app's Chromium on 10 Dec 2026: a refused load is a
 * native 4, read as « container »; lecteur-mkv/mesure-chromium) — never a
 * decode, a codec or a DRM error, which had the file's bytes.
 */
export const TRANSPORT_FAILURES: ReadonlySet<string> = new Set([
    PlaybackDiagnosticCode.NetworkError,
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.UnknownPlaybackError,
    PlaybackDiagnosticCode.BrowserAccessError,
]);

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

/**
 * The device has no network and `url` is read over it, with no server's
 * answer since to prove the opposite: the player's « Pas de connexion
 * Internet », and Direct's bar of other versions, which waits under it
 * (none of them would play either).
 */
export function missesConnection(
    url: string | undefined,
    offlineSince: number | null,
    probes: Pick<StreamProbeService, 'onDemandAvailable' | 'lastAnswer'>
): boolean {
    if (offlineSince === null || !readsOverNetwork(url)) return false;
    const answer = probes.onDemandAvailable ? probes.lastAnswer(url) : null;
    return !answeredSince(answer, offlineSince);
}
