import {
    BAR_SCREEN_DEFAULT_ORDER,
    normalizeBarOrder,
} from './settings.interface';

/**
 * 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »): the
 * top bar's order saved in Settings is always the seven screens, each once,
 * whatever was stored — an older profile, a hand-edited or a broken value.
 */
describe('normalizeBarOrder (4-20)', () => {
    it('is the order of origin without a value', () => {
        for (const value of [undefined, null, '', 'home', 42, {}, []]) {
            expect(normalizeBarOrder(value)).toEqual([
                'home',
                'movies',
                'series',
                'live',
                'favorites',
                'downloads',
                'history',
            ]);
        }
    });

    it('keeps a whole chosen order as it is', () => {
        const chosen = [
            'live',
            'history',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
        ];
        expect(normalizeBarOrder(chosen)).toEqual(chosen);
    });

    it('drops unknown names and repeats', () => {
        expect(
            normalizeBarOrder([
                'live',
                'accounts',
                'live',
                'm3u',
                7,
                'home',
                'movies',
                'series',
                'favorites',
                'downloads',
                'history',
                'home',
            ])
        ).toEqual([
            'live',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
            'history',
        ]);
    });

    it('puts a missing screen back after the one it follows at origin', () => {
        // « Téléchargements » missing: after « Favoris », wherever it stands.
        expect(
            normalizeBarOrder([
                'favorites',
                'live',
                'home',
                'movies',
                'series',
                'history',
            ])
        ).toEqual([
            'favorites',
            'downloads',
            'live',
            'home',
            'movies',
            'series',
            'history',
        ]);
        // « Accueil » has none before it at origin: first.
        expect(
            normalizeBarOrder([
                'history',
                'movies',
                'series',
                'live',
                'favorites',
                'downloads',
            ])
        ).toEqual([
            'home',
            'history',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
        ]);
        // Several missing in a row keep their order of origin.
        expect(normalizeBarOrder(['history', 'home'])).toEqual([
            'history',
            'home',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
        ]);
    });

    it('never hands out the shared order of origin', () => {
        const order = normalizeBarOrder(undefined);
        order.reverse();
        expect(BAR_SCREEN_DEFAULT_ORDER[0]).toBe('home');
    });
});
