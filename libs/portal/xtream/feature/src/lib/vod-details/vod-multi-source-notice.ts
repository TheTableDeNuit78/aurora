import {
    dubMayDiffer,
    spokenLanguage,
} from '@iptvnator/portal/shared/data-access';
import {
    playlistDisplayLabel,
    type VodSourceCandidate,
} from '@iptvnator/shared/interfaces';

/** What a switch tells the user. Lives with the code that builds it. */
export interface VodMultiSourceSwitchNotice {
    playlistName: string;
    /** The other copy is in the account that just failed: its name says nothing. */
    sameAccount: boolean;
    /** What this copy says it is, « FR · ~720p »; empty when it says nothing. */
    version: string;
    resumeSeconds: number;
    /** Each copy says the language it is heard in, and they differ. */
    audioMayDiffer: boolean;
}

/**
 * Builds what the user is told after a switch.
 *
 * A switch is never silent, so this always produces a notice. The dub warning
 * needs a language on BOTH sides (`dubMayDiffer`). A quality read off a name
 * keeps the « ~ » it wears in the list of the sources: a guess.
 */
export function buildSwitchNotice(
    candidate: VodSourceCandidate,
    resolved: VodSourceCandidate,
    previous: VodSourceCandidate | null | undefined,
    resumeSeconds: number
): VodMultiSourceSwitchNotice {
    const { quality } = resolved;
    return {
        // Safe by construction, not by call site: users routinely name a
        // playlist after the URL they pasted, credentials and all, and this
        // string goes into a toast that sits over the video.
        playlistName: playlistDisplayLabel(
            candidate.playlistName,
            candidate.playlistId
        ),
        sameAccount: candidate.playlistId === previous?.playlistId,
        version: [
            spokenLanguage(resolved)?.toUpperCase(),
            quality &&
                `${quality.provenance === 'parsed' ? '~' : ''}${quality.value}`,
        ]
            .filter(Boolean)
            .join(' · '),
        resumeSeconds,
        audioMayDiffer: dubMayDiffer(previous, resolved),
    };
}
