/**
 * C313 (Hugo, 3 Dec. 2026 at 11:47 and 11:50: « toujours VFF pour français,
 * si un québécois VFQ ») — a French audio track is named by its version, never
 * « Français 2 »: « VFQ » for Quebec French (a `fr-CA` tag, or a title that
 * says VFQ, QC, Québec, Canadien), « VFF » for any other French track. Two
 * untitled French tracks nothing tells apart: the first « VFF », the next
 * « VF (autre) » — their order alone proves nothing.
 */

export type FrenchVersion = 'VFF' | 'VFQ';

/** A French track that tells nothing of its version, next to a VFF. */
export const OTHER_FRENCH = 'VF (autre)';

/** Words a track title uses for Quebec French. */
const VFQ_WORDS =
    /(?:^|[^\p{L}\p{N}])(?:vfq|qc|qu[ée]b[ée]c(?:ois|oise)?|canad(?:a|ien|ienne|ian)|fr[-_ ]?ca)(?![\p{L}\p{N}])/iu;

/** Words a track title uses for the French of France (or international). */
const VFF_WORDS =
    /(?:^|[^\p{L}\p{N}])(?:vff|vfi|true ?french|france|fr[-_ ]?fr)(?![\p{L}\p{N}])/iu;

/** Titles that make an untagged track French: the release tags. */
const FRENCH_RELEASE_TAG =
    /(?:^|[^\p{L}\p{N}])(?:vf|vff|vfq|vfi|true ?french)(?![\p{L}\p{N}])/iu;

/** What a title may hold besides its version and still say nothing more. */
const ONLY_FRENCH_WORDS =
    /vfq|vff|vfi|vf|qc|true ?french|qu[ée]b[ée]c(?:ois|oise)?|canad(?:a|ien|ienne|ian)|france|fran[cç]ais(?:e)?|french|fr[-_ ]?(?:ca|fr)|fre|fra|fr|version|audio|langue|piste/giu;

/** The language's own name in a French title, which the version replaces. */
const FRENCH_NAME =
    /(?:^|[^\p{L}\p{N}])(?:fran[cç]ais(?:e)?|french)(?![\p{L}\p{N}])/giu;

/**
 * A French title without the language's name, which the version already
 * says: « Français 5.1 » → « 5.1 », so the menu reads « VFF · 5.1 ».
 */
export function withoutFrenchName(title: string): string {
    return title
        .replace(FRENCH_NAME, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-·:,]+|[\s\-·:,]+$/g, '');
}

/** What naming a track reads to find its version. */
export interface FrenchTrackFacts {
    /** Its `languageTag`: `fr`, `fr-CA`, `en`… ; `''` when it has none. */
    tag: string;
    /** Its raw title, trimmed (`''` when none). */
    title: string;
    /** Whether its title says more than its language (« Commentaires »). */
    titled: boolean;
}

/** Whether the track is French: its tag, else a release tag in its title. */
export function isFrenchTrack(facts: FrenchTrackFacts): boolean {
    return facts.tag
        ? facts.tag.split('-')[0] === 'fr'
        : FRENCH_RELEASE_TAG.test(facts.title);
}

/** Whether a text says Quebec French: « VFQ », « QC », « Québécois »… */
export function saysQuebec(text: string): boolean {
    return VFQ_WORDS.test(text);
}

/** The version a French track says it is; `null` when it says none. */
export function statedFrenchVersion(
    facts: FrenchTrackFacts
): FrenchVersion | null {
    if (saysQuebec(facts.title)) {
        return 'VFQ';
    }
    if (VFF_WORDS.test(facts.title)) {
        return 'VFF';
    }
    const region = (facts.tag.split('-')[1] ?? '').toUpperCase();
    if (region === 'CA') {
        return 'VFQ';
    }
    return region === 'FR' ? 'VFF' : null;
}

/**
 * Whether a French title says nothing its version does not (« VFQ »,
 * « Français (Canada) », « TRUEFRENCH »): the menu then shows the version
 * alone, never « VFQ · VFQ ».
 */
export function saysOnlyItsVersion(title: string): boolean {
    return !title
        .replace(ONLY_FRENCH_WORDS, '')
        .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The version label of each track of a menu, in its order; `null` for a
 * track that is not French. A track that states its version keeps it; a
 * titled one that does not is VFF (its title tells it apart); an untitled
 * one is VFF unless a VFF is already there, then « VF (autre) ».
 */
export function frenchVersionLabels(
    tracks: readonly FrenchTrackFacts[]
): (string | null)[] {
    const stated = tracks.map((facts) =>
        isFrenchTrack(facts) ? statedFrenchVersion(facts) : null
    );
    let vffGiven = stated.includes('VFF');
    return tracks.map((facts, index) => {
        if (!isFrenchTrack(facts)) {
            return null;
        }
        const version = stated[index];
        if (version) {
            return version;
        }
        if (facts.titled) {
            return 'VFF';
        }
        if (!vffGiven) {
            vffGiven = true;
            return 'VFF';
        }
        return OTHER_FRENCH;
    });
}
