import {
    titleLanguagePrefix,
    vodSourceLanguage,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';

/**
 * Filter logic for the sources popover's chip row.
 *
 * Pure functions over descriptors so the menu component stays a thin view and
 * the composition rules (filters AND each other and the host search) can be
 * tested without a fixture.
 *
 * The language a row filters on is `vodSourceLanguage`: the stream title's
 * own prefix ("EN| Movie") when it has one, else the language its categories
 * unambiguously carry ("EN | Netflix") — both parsed guesses, both browse-only.
 */

export { titleLanguagePrefix, vodSourceLanguage };

export interface VodSourceFilterState {
    /** Keep the copies a probe verified; see {@link filterVodSources}. */
    availableOnly: boolean;
    /** Keep only copies whose stated quality is 1080p or better. */
    hdOnly: boolean;
    /** Keep only copies carrying this language (title or category); null = all. */
    language: string | null;
}

export const EMPTY_VOD_SOURCE_FILTERS: VodSourceFilterState = {
    availableOnly: false,
    hdOnly: false,
    language: null,
};

export function hasActiveVodSourceFilters(
    filters: VodSourceFilterState
): boolean {
    return filters.availableOnly || filters.hdOnly || filters.language !== null;
}

/** Every language present in the list, in first-seen order. */
export function collectLanguagePrefixes(
    sources: readonly VodSourceDescriptor[]
): string[] {
    const languages: string[] = [];
    for (const source of sources) {
        const language = vodSourceLanguage(source);
        if (language && !languages.includes(language)) {
            languages.push(language);
        }
    }
    return languages;
}

/**
 * `1080p` → 1080. Only the `NNNp` labels both the parser and the API
 * normalization emit are readable; anything else is not a comparable quality.
 */
export function qualityPixels(value: string | undefined): number | null {
    const match = /^(\d{3,4})[pi]$/i.exec(value ?? '');
    return match ? Number(match[1]) : null;
}

/**
 * Whether one copy survives the HD+ and language chips.
 *
 * HD+ reads the quality tag whether stated or guessed — this is a browse
 * filter the user drives, not an automatic decision, and hiding a copy whose
 * own title says 1080p would make the filter look broken.
 */
function sourceMatchesTags(
    source: VodSourceDescriptor,
    filters: VodSourceFilterState
): boolean {
    if (filters.hdOnly) {
        const pixels = qualityPixels(source.quality?.value);
        if (pixels === null || pixels < 1080) {
            return false;
        }
    }

    if (
        filters.language !== null &&
        vodSourceLanguage(source) !== filters.language
    ) {
        return false;
    }

    return true;
}

export interface FilteredVodSources {
    sources: VodSourceDescriptor[];
    /**
     * "Available" is on and no copy answered yes: the ones listed are those
     * no check could settle, and the list must say so.
     */
    unconfirmed: boolean;
}

/**
 * The copies the chip filters leave.
 *
 * "Available" lists what a probe verified, and the copies being checked: they
 * say so themselves, and hiding them would claim "nothing matches" for as long
 * as the server takes to answer. When not one copy is verified — a server that
 * cuts every check still plays its films — the copies without an answer stay
 * too, flagged `unconfirmed`; only the ones a server refused go.
 *
 * A copy the app would not open to check, its account in use, always stays:
 * its row says so, and hiding it would read as « it does not work ».
 *
 * Judged on what the other chips leave: a verified SD copy says nothing about
 * the HD ones being looked for.
 */
export function filterVodSources(
    sources: readonly VodSourceDescriptor[],
    filters: VodSourceFilterState
): FilteredVodSources {
    const matching = sources.filter((source) =>
        sourceMatchesTags(source, filters)
    );
    if (!filters.availableOnly) {
        return { sources: matching, unconfirmed: false };
    }

    const noneVerified = !matching.some(({ probe }) => probe.status === 'ok');
    const kept = matching.filter(
        ({ probe }) =>
            probe.status === 'ok' ||
            probe.status === 'probing' ||
            probe.placeTaken === true ||
            (noneVerified && probe.status !== 'fail')
    );
    return {
        sources: kept,
        // Not while one is still being checked: it may be the first yes.
        unconfirmed:
            noneVerified &&
            kept.length > 0 &&
            kept.every(({ probe }) => probe.status !== 'probing'),
    };
}

/** True while no source has a probe verdict or one in flight. */
export function noChecksRunYet(
    sources: readonly VodSourceDescriptor[]
): boolean {
    return sources.every(
        (source) =>
            source.probe.status === 'idle' || source.probe.status === 'unknown'
    );
}
