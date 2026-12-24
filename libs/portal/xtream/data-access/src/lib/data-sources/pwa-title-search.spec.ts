import {
    createSearchTitleMatcher,
    searchTextForms,
} from '@iptvnator/shared/interfaces';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import { searchTitles } from './pwa-title-search';

const named = (names: readonly string[]): XtreamCachedContentItem[] =>
    names.map((name) => ({ name }));
const namesOf = (list: readonly XtreamCachedContentItem[]) =>
    list.map(({ name }) => name);

// 5-TEL-RECHERCHE-REPLIE-TOUT-F8 — each title folded once finds what folding
// it at each search found (`createSearchTitleMatcher`), no more, no less.
describe('searchTitles', () => {
    it('finds the titles of the rule itself, in the same order', () => {
        // Always the same draws: a red one can be read again.
        let seed = 20261222;
        const draw = (count: number) => {
            seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
            return (seed >>> 8) % count;
        };
        // Few letters, so that terms do meet titles; every joiner, a full
        // width hyphen (it folds into a plain one), marks, letters of two.
        const signs = [..."aabbeeéÉœ1 --'’ \u2011\uff0dᴴÎ"];
        const text = (longest: number) =>
            Array.from(
                { length: 1 + draw(longest) },
                () => signs[draw(signs.length)]
            ).join('');
        const names = Array.from({ length: 1500 }, () => text(9));
        const list = named(names);

        let met = 0;
        let twoForms = 0;
        for (let round = 0; round < 1500; round += 1) {
            const term = text(4);
            const matches = createSearchTitleMatcher(term);
            const expected = names.filter((name) => matches(name));
            const found = namesOf(searchTitles(list, term));
            if (found.join('|') !== expected.join('|')) {
                expect({ term, found }).toEqual({ term, found: expected });
            }
            met += expected.length > 0 ? 1 : 0;
            const { spaced, glued } = searchTextForms(term);
            twoForms += spaced !== glued ? 1 : 0;
        }
        // The draws say something: most terms meet, many have two forms.
        expect(met).toBeGreaterThan(750);
        expect(twoForms).toBeGreaterThan(75);
    });

    it('never meets a glued term by the spaced form of a title', () => {
        const list = named(['Lami-E', 'L’ami est là', 'Mon ami']);
        expect(namesOf(searchTitles(list, 'l’ami e'))).toEqual([
            'L’ami est là',
        ]);
    });

    it('reads the name, else the title, else the name of the stream', () => {
        const list: XtreamCachedContentItem[] = [
            { name: 'Dune' },
            { name: '', title: 'Dune II' },
            { stream_display_name: 'Dune HD' },
            { title: 'Autre' },
            {},
        ];
        expect(searchTitles(list, 'dune')).toEqual(list.slice(0, 3));
        expect(searchTitles(list, ' - ')).toEqual([]);
        expect(searchTitles([], 'dune')).toEqual([]);
    });
});
