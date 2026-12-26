/** By their value: « II » is at 2. « I » is left out, most often a word. */
const ROMAN = ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** « Scream III » and « Scream 3 »: the one the name does not write. */
function otherNumber(title: string): string {
    const digits = title.replace(
        / (II|III|IV|V|VI|VII|VIII|IX|X)$/i,
        (_, roman: string) => ` ${ROMAN.indexOf(roman.toUpperCase())}`
    );
    return digits === title
        ? title.replace(/ (10|[2-9])$/, (_, digit) => ` ${ROMAN[+digit]}`)
        : digits;
}

/**
 * The other spellings of a file's name, for TMDB's search: « Fast and
 * Furious 5 » is its « Fast & Furious 5 », « Scream III » its « Scream 3 ».
 * They are asked in turn once the name itself has found nothing, and held to
 * the same rule: the whole title, the year when there is one, a single film.
 *
 * A name that says its year has two more, which that year proves: a saga's
 * first film without its number (« Iron Man I »), and an episode without its
 * own (« Star Wars Episode VIII The Last Jedi »).
 */
export function pcLibraryTitleForms(title: string, year?: number): string[] {
    const ampersand = title.replace(/ (?:and|et) /gi, ' & ');
    const forms = [ampersand, otherNumber(title), otherNumber(ampersand)];
    if (year) {
        forms.push(
            title.replace(/ (?:I|1)$/, ''),
            title.replace(/ [eé]pisode (?:\d+|[IVX]+)(?= )/i, '')
        );
    }
    return [...new Set(forms)].filter((form) => form !== title);
}
