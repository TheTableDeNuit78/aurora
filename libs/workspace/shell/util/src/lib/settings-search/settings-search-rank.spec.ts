import { rankSearchMatch, tokenizeSearchQuery } from './settings-search-rank';

describe('tokenizeSearchQuery', () => {
    it('folds case and splits on whitespace', () => {
        expect(tokenizeSearchQuery('  Video   PLAYER ')).toEqual([
            'video',
            'player',
        ]);
    });

    it('returns no tokens for a blank query', () => {
        expect(tokenizeSearchQuery('   ')).toEqual([]);
    });

    it('folds the Turkish dotted capital I like the list filters do', () => {
        // 3R-FILTRES-SANS-ACCENTS-F5: the list filters now drop accents too
        // (« ş » → « s »), so the same fold gives « insaat » — still a plain
        // « i », never « i » + U+0307.
        expect(tokenizeSearchQuery('İnşaat')).toEqual(['insaat']);
    });

    // Hugo, 29 Dec 2026 (#3214): a setting is found by the words he types.
    it('drops the small words while another is left', () => {
        expect(tokenizeSearchQuery('Couper le son')).toEqual(['couper', 'son']);
        expect(tokenizeSearchQuery('taille de l’image')).toEqual([
            'taille',
            'image',
        ]);
        expect(tokenizeSearchQuery('le')).toEqual(['le']);
    });
});

describe('rankSearchMatch', () => {
    const rank = (
        query: string,
        fields: Parameters<typeof rankSearchMatch>[1]
    ) => rankSearchMatch(tokenizeSearchQuery(query), fields);

    it('returns 0 without tokens or without a match', () => {
        expect(rank('', { label: 'Theme' })).toBe(0);
        expect(rank('volume', { label: 'Theme', keywords: ['dark'] })).toBe(0);
    });

    it('requires every token to match somewhere', () => {
        const fields = {
            label: 'Video player',
            keywords: ['mpv'],
            context: ['Playback'],
        };

        expect(rank('player mpv', fields)).toBeGreaterThan(0);
        expect(rank('player vlc', fields)).toBe(0);
    });

    it('ranks label prefix over word start over inner substring', () => {
        const prefix = rank('play', { label: 'Playback bar' });
        const wordStart = rank('play', { label: 'External playback bar' });
        const inner = rank('play', { label: 'Autoplay' });

        expect(prefix).toBeGreaterThan(wordStart);
        expect(wordStart).toBeGreaterThan(inner);
        expect(inner).toBeGreaterThan(0);
    });

    it('prefers a word-start occurrence that follows an inner one', () => {
        const laterWordStart = rank('art', { label: 'Smart artplayer' });

        expect(laterWordStart).toBe(rank('art', { label: 'x artplayer' }));
        expect(laterWordStart).toBeGreaterThan(rank('art', { label: 'Smart' }));
    });

    it('weights label hits over keywords over context', () => {
        const label = rank('dark', { label: 'Dark mode' });
        const keyword = rank('dark', { label: 'Theme', keywords: ['dark'] });
        const context = rank('dark', {
            label: 'Theme',
            context: ['dark or light'],
        });

        expect(label).toBeGreaterThan(keyword);
        expect(keyword).toBeGreaterThan(context);
        expect(context).toBeGreaterThan(0);
    });

    it('rewards the whole query as a label phrase', () => {
        const phrase = rank('video player', { label: 'Video player' });
        const scattered = rank('video player', {
            label: 'Player',
            keywords: ['video'],
        });

        expect(phrase).toBeGreaterThan(scattered);
    });

    it('matches case-insensitively, accented letters included', () => {
        expect(rank('epg', { label: 'EPG sources' })).toBeGreaterThan(0);
        expect(rank('ÉPG', { label: 'épg' })).toBeGreaterThan(0);
    });

    // 3R-FILTRES-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « si je mets
    // pas d'accent ou de ' … il ne trouve pas ».
    it('finds a word typed without its accents, still a word after an apostrophe', () => {
        const label = { label: 'Lecture de l’épisode suivant' };

        expect(rank('episode', label)).toBeGreaterThan(0);
        expect(rank('épisode', label)).toBe(rank('episode', label));
        // « épisode » starts a word after « l’ »: it beats a hit inside one.
        expect(rank('episode', label)).toBeGreaterThan(rank('pisode', label));
    });

    it('finds the singular by its plural', () => {
        const label = { label: 'Téléchargement' };

        expect(rank('téléchargements', label)).toBe(
            rank('téléchargement', label)
        );
        expect(rank('jeux', { label: 'Jeu' })).toBeGreaterThan(0);
    });

    it('finds no short word inside another of a description', () => {
        expect(rank('son', { label: 'x', context: ['personne'] })).toBe(0);
        expect(
            rank('son', { label: 'x', context: ['le son'] })
        ).toBeGreaterThan(0);
    });

    it('forgives a letter or two only when asked, never the first one', () => {
        const typed = (query: string, typos: boolean) =>
            rankSearchMatch(
                tokenizeSearchQuery(query),
                { label: 'Sauvegarde' },
                typos
            );

        for (const query of ['sauvgarde', 'suavegarde', 'sauvegrade']) {
            expect(typed(query, true)).toBeGreaterThan(0);
            expect(typed(query, false)).toBe(0);
        }
        expect(typed('mauvegarde', true)).toBe(0);
        expect(typed('sauv', true)).toBeGreaterThan(0);
        expect(typed('soir', true)).toBe(0);
    });
});
