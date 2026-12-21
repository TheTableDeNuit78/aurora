import {
    languageDisplayNames,
    PREFERRED_TRACK_LANGUAGES,
} from '@iptvnator/shared/interfaces';

/** One choice of the preferred track language lists (idea 36). */
export interface TrackLanguageOption {
    /** A code of `PREFERRED_TRACK_LANGUAGES`, `''` for « none ». */
    readonly code: string;
    readonly label: string;
}

/**
 * « None », then the languages of the list in its order (French and English
 * first), each named in the app's own language by Unicode
 * (`languageDisplayNames`: « français », « anglais »; in English « French »,
 * « English »), with a capital letter as the other lists of the page. No
 * table of names to keep: a code the engine cannot name keeps its code.
 */
export function trackLanguageOptions(
    uiLanguage: string,
    noneLabel: string
): readonly TrackLanguageOption[] {
    const nameOf = languageDisplayNames(uiLanguage);
    return [
        { code: '', label: noneLabel },
        ...PREFERRED_TRACK_LANGUAGES.map((code) => {
            const name = nameOf?.(code) ?? code;
            // The app speaks French or English: no locale-specific casing.
            return {
                code,
                label: name.charAt(0).toUpperCase() + name.slice(1),
            };
        }),
    ];
}
