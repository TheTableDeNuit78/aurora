import { filterBySearchTerm } from './with-selection-content.util';
import { XtreamSelectionItem } from './with-selection.models';

const items = (...names: string[]): XtreamSelectionItem[] =>
    names.map((title, index) => ({ xtream_id: index + 1, title }));
const titles = (list: readonly XtreamSelectionItem[]): unknown[] =>
    list.map((item) => item.title);

// 3R-FILTRES-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' … il ne
// trouve pas ». The filter of the Direct's channels and of the grids.
describe('filterBySearchTerm', () => {
    const list = items(
        'FR - TF1 HD',
        'FR - FRANCE 2',
        'TÉLÉ-QUÉBEC',
        'L’ÉQUIPE',
        'Amélie'
    );

    it('finds a name typed without its accents, apostrophe or hyphen', () => {
        expect(titles(filterBySearchTerm(list, 'amelie'))).toEqual(['Amélie']);
        expect(titles(filterBySearchTerm(list, ' lequipe '))).toEqual([
            'L’ÉQUIPE',
        ]);
        expect(titles(filterBySearchTerm(list, "l'equipe"))).toEqual([
            'L’ÉQUIPE',
        ]);
        expect(titles(filterBySearchTerm(list, 'fr tf1'))).toEqual([
            'FR - TF1 HD',
        ]);
        expect(titles(filterBySearchTerm(list, 'telequebec'))).toEqual([
            'TÉLÉ-QUÉBEC',
        ]);
    });

    it('still finds a name typed as written, and keeps all for a blank term', () => {
        expect(titles(filterBySearchTerm(list, 'Télé-Québec'))).toEqual([
            'TÉLÉ-QUÉBEC',
        ]);
        expect(titles(filterBySearchTerm(list, 'FR - '))).toEqual([
            'FR - TF1 HD',
            'FR - FRANCE 2',
        ]);
        expect(filterBySearchTerm(list, '  ')).toBe(list);
    });
});
