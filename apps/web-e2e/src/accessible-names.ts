/**
 * A catalog card's or a source row's accessible name says what it shows, its
 * title first, then the rest after commas — « Black Harbor, 8.2 », « Mock
 * Xtream Portal, Xtream, added Nov 20, http://… » (axe
 * « label-content-name-mismatch », WCAG 2.5.3, 20 Nov 2026).
 *
 * Matches the name of the one titled `title`: its title whole, nothing else
 * before it, then a comma or the end — never a longer title that only starts
 * the same way (« Dune » is not « Dune Part Two »).
 */
export function titledName(title: string): RegExp {
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped}(?:, |$)`);
}
