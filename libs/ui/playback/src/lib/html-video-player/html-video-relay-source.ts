import {
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { Channel } from '@iptvnator/shared/interfaces';
import type {
    AudioRelaySourceRequest,
    HtmlVideoAudioRelayConfig,
} from './html-video-audio-relay.types';

/**
 * What the HTML5 player gives its audio relay, moved out of
 * `html-video-player.component.ts` (its 400 lines of `max-lines`).
 */

/** The headers its playlist asks for, given to a relay that reads it. */
export function relayHeaders(channel: Channel) {
    return {
        userAgent: channel.http?.['user-agent'],
        referer: channel.http?.referrer,
        origin: channel.http?.origin,
    };
}

/** The film the relay watches: its address, headers and what is known. */
export function filmForRelay(
    url: string,
    mimeType: string | undefined,
    channel: Channel,
    film: {
        readonly audioCodec: () => string | null;
        readonly videoNalLengthSize: () => number | null;
        readonly knownDurationSeconds: () => number | null;
    }
): AudioRelaySourceRequest {
    return {
        url,
        mimeType,
        ...relayHeaders(channel),
        audioCodec: film.audioCodec(),
        videoNalLengthSize: film.videoNalLengthSize(),
        knownDurationSeconds: film.knownDurationSeconds(),
    };
}

/** What {@link relaySourceReach} asks of `StreamProbeService`. */
export interface RelaySourceProbes {
    readonly onDemandAvailable: boolean;
    probeOnDemand(url: string, method: 'HEAD'): Promise<unknown>;
    isUnreachable(url: string): boolean;
}

/** The server's root — never the film's path, which holds the account. */
function serverRoot(url: string): string | null {
    try {
        const { origin } = new URL(url);
        return origin === 'null' ? null : `${origin}/`;
    } catch {
        return null;
    }
}

/**
 * 3R-SAUT-BLOQUE-RELAIS-F4: when the relay failed, whether the film's server
 * lets no connection in — asked of its root by HEAD, on the PC by its own
 * probe, on the phone by its PC (C510 B). Never the film's own address: the
 * probe's GET after a refused HEAD would open the stream, and an account
 * with one place would refuse the film given back. Unreachable: the player
 * says it as a failure of the film it read (`NetworkError`), which the
 * panel words « Ton fournisseur ne répond pas » (PROVIDER_UNREACHABLE).
 *
 * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: a relay's stream cut on an account
 * is said as what the element says of a film cut without a relay (« A network
 * error », code 2): the view brings both back the same way.
 */
export function relaySourceReach(
    probes: RelaySourceProbes,
    emit: (issue: PlaybackDiagnostic) => void
): Pick<
    HtmlVideoAudioRelayConfig,
    'sourceUnreachable' | 'onSourceUnreachable' | 'onCut'
> {
    const say = (code: number, url: string): void =>
        emit(
            classifyNativePlaybackIssue(
                { code },
                createPlaybackSourceMetadata({
                    url,
                    player: InlinePlaybackPlayer.Html5,
                }),
                { sourceReadBefore: true }
            )
        );
    return {
        sourceUnreachable: async (url) => {
            const root = serverRoot(url);
            if (!root || !probes.onDemandAvailable) return false;
            await probes.probeOnDemand(root, 'HEAD');
            return probes.isUnreachable(url);
        },
        // What a <source> that failed tells: its failure alone.
        onSourceUnreachable: (url) => say(4, url),
        onCut: (url) => say(2, url),
    };
}
