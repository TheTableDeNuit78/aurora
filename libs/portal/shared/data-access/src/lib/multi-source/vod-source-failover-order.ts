import {
    isFrenchAudioLanguage,
    isKnownLanguageTag,
    titleLanguageLabel,
    vodSourceLanguage,
    type VodSourceCandidate,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { canonicalLanguage, factualOnly } from './vod-source-metadata.util';

/**
 * Which copy takes over from the one that just failed (Hugo, 31 Dec 2026 at
 * 19:12: « avoir une qualité inférieure si celle qu'on regarde ne marche
 * pas »): the closest to what was being watched — the same language first,
 * then the same picture or the one just under it.
 *
 * What a name SAYS counts here, unlike in `factualOnly`: no copy states its
 * quality or its language as a fact before its sheet is asked for. A name can
 * be wrong, so nothing is claimed from it: it only orders the copies, and the
 * switch is announced with its Undo.
 */

/**
 * A copy that writes no quality is taken for full HD: so are nearly all (6,810
 * of the 7,144 films with another copy in Hugo's catalog, 31 Dec 2026).
 */
const UNSTATED_LINES = 1080;
/** Filmed in a cinema: after every real copy, whatever else its name says. */
const IN_CINEMA = 0;
const FILMED_IN_CINEMA =
    /(?<![\p{L}\p{N}])(?:(?:HD)?CAM(?:RIP)?|HDTS|TELESYNC)(?![\p{L}\p{N}])/iu;
/** Heard in its own language: not a French version, whatever its tag. */
const SUBTITLED_IN_FRENCH =
    /(?<![\p{L}\p{N}])(?:VOSTFR|SUBFRENCH)(?![\p{L}\p{N}])/iu;
const FRENCH = 'fr';
const FRENCH_SUBTITLES = 'vostfr';

/** The language a copy is heard in, as far as it says; null when it does not. */
export function spokenLanguage(source: VodSourceCandidate): string | null {
    const fact = source.audioLanguage?.value;
    if (!fact && SUBTITLED_IN_FRENCH.test(source.rawTitle)) {
        return FRENCH_SUBTITLES;
    }

    const stated =
        fact ??
        vodSourceLanguage(source) ??
        titleLanguageLabel(source.rawTitle).language;
    if (isFrenchAudioLanguage(stated)) {
        return FRENCH;
    }
    // « VIP| », « NF - »: a bouquet. « MULTI »: French may be in it.
    if (!stated || /^multi$/i.test(stated)) {
        return null;
    }
    if (!fact && !isKnownLanguageTag(stated)) {
        return null;
    }
    return canonicalLanguage(stated) ?? (fact ? null : stated.toLowerCase());
}

/**
 * Whether the switch from one copy to the other may change the dub: each says
 * its language, and they differ. As a fact or in its name: a « VF » followed by
 * a « VOSTFR » is never done without a word (Hugo, 31 Dec 2026 at 19:12).
 *
 * Never read off `audio`, which holds a codec: AAC and AC3 carry the same dub.
 * Silent when either side says nothing.
 */
export function dubMayDiffer(
    from: VodSourceCandidate | null | undefined,
    to: VodSourceCandidate | null | undefined
): boolean {
    const before = from ? spokenLanguage(from) : null;
    const after = to ? spokenLanguage(to) : null;
    return before !== null && after !== null && before !== after;
}

/**
 * 0, the same language; then a copy that says none — an untagged title is no
 * foreign one (`content-language.util`) —, French, French subtitles, the others.
 */
function languageRank(failed: string | null, other: string | null): number {
    if (other === failed) {
        return 0;
    }
    if (other === null || (failed === null && other === FRENCH)) {
        return 1;
    }
    if (other === FRENCH) {
        return 2;
    }
    return other === FRENCH_SUBTITLES ? 3 : 4;
}

function pictureLines(source: VodSourceCandidate): number {
    if (FILMED_IN_CINEMA.test(source.rawTitle)) {
        return IN_CINEMA;
    }
    return Number.parseInt(source.quality?.value ?? '', 10) || UNSTATED_LINES;
}

/** What tells the copies apart, the first that differs deciding; low wins. */
function ranksOf(
    source: VodSourceDescriptor,
    failedLanguage: string | null,
    failedLines: number
): number[] {
    const lines = pictureLines(source);
    const facts = factualOnly(source);
    return [
        // His own choice for this film, over anything read about the others.
        source.isPinned ? 0 : 1,
        source.probe.status === 'fail' ? 1 : 0,
        languageRank(failedLanguage, spokenLanguage(source)),
        source.matchConfidence === 'exact' ? 0 : 1,
        source.lastFailedAt ? 1 : 0,
        // A real copy: the same picture, the nearest under it, then over it.
        lines === IN_CINEMA ? 1 : 0,
        lines <= failedLines ? 0 : 1,
        Math.abs(failedLines - lines),
        source.probe.status === 'ok' ? 0 : 1,
        -[facts.quality, facts.codec, facts.container, facts.audio].filter(
            Boolean
        ).length,
    ];
}

function compareRanks(a: number[], b: number[]): number {
    const at = a.findIndex((rank, index) => rank !== b[index]);
    return at < 0 ? 0 : a[at] - b[at];
}

/** The best of `copies` to follow `failed`; the list's own order breaks a tie. */
export function bestCopyAfter(
    failed: VodSourceCandidate | null,
    copies: readonly VodSourceDescriptor[]
): VodSourceDescriptor | null {
    const language = failed ? spokenLanguage(failed) : null;
    const lines = failed ? pictureLines(failed) : UNSTATED_LINES;
    let best: { copy: VodSourceDescriptor; ranks: number[] } | null = null;
    for (const copy of copies) {
        const ranks = ranksOf(copy, language, lines);
        if (!best || compareRanks(ranks, best.ranks) < 0) {
            best = { copy, ranks };
        }
    }
    return best?.copy ?? null;
}
