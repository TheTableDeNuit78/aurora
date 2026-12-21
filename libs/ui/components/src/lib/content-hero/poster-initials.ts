import { titleDisplay } from '@iptvnator/shared/interfaces';

/**
 * A poster that has not painted yet, or has none: the old Aurora's avatar
 * (`common.tsx:545-570`, `PosterFallback`; films.md:665-669,
 * fiche-serie.md:421-428) — two letters of the title on a colour of its own,
 * so a poster is never an empty frame (its D84) and two posterless titles do
 * not look alike. The Films and Series cards draw it (`gridPosterInitials`,
 * which reads it from here), and so does the sheet's head: one source for
 * the letters and the colour, so a card's poster lands on the same avatar.
 */
export interface PosterInitials {
    /** « PW » for « PL - Pustynny wojownik ». */
    readonly letters: string;
    /** The hue of the avatar's gradient, drawn from the whole title. */
    readonly hue: number;
}

/** Words that name a version, not the title (the old card's list). */
const VERSION_WORD = /\b(?:FR|EN|HD|FHD|UHD|4K|VF|VOSTFR)\b/giu;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** The old `hueFor` (`common.tsx:109-113`): one title, one colour. */
export function posterHue(title: string): number {
    let hue = 0;
    for (let index = 0; index < title.length; index += 1) {
        hue = (hue * 31 + title.charCodeAt(index)) % 360;
    }
    return hue;
}

/**
 * The letters come from the name the showcase writes (`titleDisplay`): the
 * language tag, the quality tags and the closing year set apart. The old
 * card only set the language apart, and « FR - Dune (2021) » gave « D2 ».
 */
export function posterInitials(title: string): PosterInitials {
    const name = titleDisplay(title).name || title;
    const letters =
        name
            .replace(VERSION_WORD, '')
            .split(/\s+/u)
            .filter((word) => LETTER_OR_DIGIT.test(word))
            .slice(0, 2)
            .map((word) => LETTER_OR_DIGIT.exec(word)?.[0] ?? '')
            .join('')
            .toUpperCase() || title.slice(0, 1).toUpperCase();
    return { letters, hue: posterHue(title) };
}
