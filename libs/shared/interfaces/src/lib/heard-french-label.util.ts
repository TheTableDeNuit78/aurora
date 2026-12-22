import { classifyTitleLanguage } from './content-language.util';
import type { TitleDisplay } from './content-title-display.util';

/**
 * Hugo, 20 Dec 2026 at 01:31 (« on le met dans fr ») and 01:55 (« les mettre
 * en français et changer l'étiquette en français »): a film or a series of
 * another language whose sound was heard in French wears « FR » — « NL -
 * Amélie (2021) » under « Aussi en français » was framed « NL » —, wherever
 * its label is written: posters, sheet, rows, search.
 *
 * The renderer installs the answer (`provideHeardFrenchLabels`); the database
 * worker never does: its search and its filter read the provider's own label.
 * The answer may read an Angular signal, as the cards' translator does.
 */
export const HEARD_FRENCH_LABEL = 'FR';

export type HeardInFrench = (providerTitle: string) => boolean;

let heardInFrench: HeardInFrench | null = null;

export function setHeardFrenchLabel(next: HeardInFrench | null): void {
    heardInFrench = next;
}

/**
 * Does this title wear « FR » for having been heard in French? One already
 * labelled in French keeps its own words (« Québec »).
 */
export function isLabelledHeardFrench(
    providerTitle: string | null | undefined
): boolean {
    return (
        !!providerTitle &&
        heardInFrench?.(providerTitle) === true &&
        classifyTitleLanguage(providerTitle) !== 'french-tagged'
    );
}

const heardOf = new WeakMap<TitleDisplay, TitleDisplay>();

/**
 * The title's display, under « FR » when it was heard in French; the same
 * object each time, so a card asking again does not change.
 */
export function heardFrenchDisplay(
    providerTitle: string | null | undefined,
    display: TitleDisplay
): TitleDisplay {
    if (!isLabelledHeardFrench(providerTitle)) return display;
    let heard = heardOf.get(display);
    if (!heard) {
        heard = { ...display, language: HEARD_FRENCH_LABEL };
        heardOf.set(display, heard);
    }
    return heard;
}
