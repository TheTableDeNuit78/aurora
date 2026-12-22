import { setCardTitleTranslator } from '@iptvnator/shared/interfaces';
import { filterBySearchTerm } from './with-selection-content.util';
import { XtreamSelectionItem } from './with-selection.models';

const items = (...names: string[]): XtreamSelectionItem[] =>
    names.map((title, index) => ({ xtream_id: index + 1, title }));
const titles = (list: readonly XtreamSelectionItem[]): unknown[] =>
    list.map((item) => item.title);

// 3R-FILTRES-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' … il ne
// trouve pas ». The filter of the Direct's channels and of the grids.
describe.each(['live', 'vod', 'series'] as const)(
    'filterBySearchTerm (%s)',
    (type) => {
        const list = items(
            'FR - TF1 HD',
            'FR - FRANCE 2',
            'TÉLÉ-QUÉBEC',
            'L’ÉQUIPE',
            'Amélie'
        );

        it('finds a name typed without its accents, apostrophe or hyphen', () => {
            expect(titles(filterBySearchTerm(list, 'amelie', type))).toEqual([
                'Amélie',
            ]);
            expect(titles(filterBySearchTerm(list, ' lequipe ', type))).toEqual(
                ['L’ÉQUIPE']
            );
            expect(titles(filterBySearchTerm(list, "l'equipe", type))).toEqual([
                'L’ÉQUIPE',
            ]);
            expect(titles(filterBySearchTerm(list, 'fr tf1', type))).toEqual([
                'FR - TF1 HD',
            ]);
            expect(
                titles(filterBySearchTerm(list, 'telequebec', type))
            ).toEqual(['TÉLÉ-QUÉBEC']);
        });

        it('still finds a name typed as written, and keeps all for a blank term', () => {
            expect(
                titles(filterBySearchTerm(list, 'Télé-Québec', type))
            ).toEqual(['TÉLÉ-QUÉBEC']);
            expect(titles(filterBySearchTerm(list, 'FR - ', type))).toEqual([
                'FR - TF1 HD',
                'FR - FRANCE 2',
            ]);
            expect(filterBySearchTerm(list, '  ', type)).toBe(list);
        });

        // 3R-LISTE-CHERCHE-TITRE-MONTRE-F1 (Hugo, 3 Dec 2026 at 14:14: « si le nom
        // a été traduit en français … je ne le trouverai pas »): « Le Masque »,
        // read on the card, found nothing; a channel only answers to its name.
        it('finds a film or a series by the name its card shows too', () => {
            const MASK = 'FR - The Masked Scammer (2022)';
            setCardTitleTranslator((title) =>
                title === MASK ? 'Le Masqué de Noël' : null
            );
            try {
                const named = items(MASK, 'FR - Lucy (2014)');
                const byCard = type === 'live' ? [] : [MASK];
                const found = (term: string) =>
                    titles(filterBySearchTerm(named, term, type));

                expect(found('le masque de noel')).toEqual(byCard);
                expect(found('masked scammer')).toEqual([MASK]);
                // The two names stay two: no term runs from one into the other.
                expect(found('(2022)le masque')).toEqual([]);
                expect(found('(2022) le masque')).toEqual([]);
            } finally {
                setCardTitleTranslator(null);
            }
        });
    }
);
