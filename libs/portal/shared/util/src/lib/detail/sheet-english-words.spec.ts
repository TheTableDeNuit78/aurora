import {
    sheetGenreName,
    sheetGenreNames,
    sheetRoleName,
} from './sheet-english-words';

// S2-16: the English words a sheet showed in a French app — « Reality » on a
// series' sheet, « Uncle Jules » and « Aunt Rose » in the cast of « Le
// Château de ma mère » (the exe, 23 Nov 2026).

describe('sheetGenreName', () => {
    it.each([
        ['Reality', 'Téléréalité'],
        ['Drama', 'Drame'],
        ['comedy', 'Comédie'],
        ['Sci-Fi & Fantasy', 'Science-Fiction & Fantastique'],
        ['Action and Adventure', 'Action & Aventure'],
        ['War & Politics', 'Guerre & Politique'],
        ['TV Movie', 'Téléfilm'],
        ['Kids', 'Enfants'],
        ['  Science  Fiction ', 'Science-Fiction'],
    ])('names « %s » « %s » in French', (english, french) => {
        expect(sheetGenreName(english, 'fr')).toBe(french);
        expect(sheetGenreName(english, 'fr-FR')).toBe(french);
    });

    it('keeps a French name, or a word it does not know, as written', () => {
        expect(sheetGenreName('Drame', 'fr')).toBe('Drame');
        expect(sheetGenreName('Kung-fu', 'fr')).toBe('Kung-fu');
    });

    it('keeps the English in an English app, or with no language', () => {
        expect(sheetGenreName('Reality', 'en')).toBe('Reality');
        expect(sheetGenreName('Reality', null)).toBe('Reality');
        expect(sheetGenreName('Reality', undefined)).toBe('Reality');
    });
});

describe('sheetGenreNames', () => {
    it("splits a provider's list and names each genre once", () => {
        expect(
            sheetGenreNames('Drama, Comedy / Reality | Reality TV', 'fr')
        ).toEqual(['Drame', 'Comédie', 'Téléréalité']);
    });

    it('keeps the list as it was in English, empty parts out', () => {
        expect(sheetGenreNames('Drama, , Comedy', 'en')).toEqual([
            'Drama',
            'Comedy',
        ]);
        expect(sheetGenreNames(null, 'fr')).toEqual([]);
    });
});

describe('sheetRoleName', () => {
    it.each([
        ['Uncle Jules', 'Oncle Jules'],
        ['Aunt Rose', 'Tante Rose'],
        ['Mr. Bertrand', 'M. Bertrand'],
        ['Mrs Bertrand', 'Mme Bertrand'],
        ['Self', 'Dans son propre rôle'],
        ['Himself', 'Dans son propre rôle'],
        ['Themselves', 'Dans leur propre rôle'],
        ['Narrator', 'Narration'],
        ['Mara (voice)', 'Mara (voix)'],
        ['Self (archive footage)', "Dans son propre rôle (images d'archives)"],
        ['Joseph (voice) (uncredited)', 'Joseph (voix) (non crédité)'],
        ['Marcel / Narrator', 'Marcel / Narration'],
    ])('words « %s » « %s » in French', (english, french) => {
        expect(sheetRoleName(english, 'fr')).toBe(french);
    });

    it("keeps the character's name, and a note it does not know", () => {
        expect(sheetRoleName('Marcel Pagnol', 'fr')).toBe('Marcel Pagnol');
        expect(sheetRoleName('Uncleman', 'fr')).toBe('Uncleman');
        // « uncle » not before a name: a word of the role, left alone.
        expect(sheetRoleName('Uncle of the bride', 'fr')).toBe(
            'Uncle of the bride'
        );
        expect(sheetRoleName('Joseph (as Joe)', 'fr')).toBe('Joseph (as Joe)');
    });

    // S2-cases-f5-self-host (29 Nov 2026, case Fiches 7): TMDB writes a TV
    // show's people as « Self - Host » (Koh-Lanta), the role and its job
    // apart. Each side of a spaced dash is worded alone; the separator, a
    // name or a job not listed stays as written; a gendered French word
    // (« Invité », « Candidat ») is left out, since TMDB's role says no gender.
    it.each([
        ['Self - Host', 'Dans son propre rôle - Présentation'],
        ['Self - Narrator (voice)', 'Dans son propre rôle - Narration (voix)'],
        ['Host', 'Présentation'],
        ['Co-Host', 'Coprésentation'],
        ['Presenter', 'Présentation'],
        ['Judge', 'Juge'],
        ['Judge Renslayer', 'Juge Renslayer'],
        ["Judge - Frank's First Trial", "Juge - Frank's First Trial"],
        ['Self – Host', 'Dans son propre rôle – Présentation'],
        [
            'Mobster #2 - Curtain Shop / Self - Host',
            'Mobster #2 - Curtain Shop / Dans son propre rôle - Présentation',
        ],
    ])('words a show role « %s » « %s » in French', (english, french) => {
        expect(sheetRoleName(english, 'fr')).toBe(french);
    });

    it('keeps a dashed role it does not know, its dash and its spaces', () => {
        expect(sheetRoleName('Lalua - Goon 1', 'fr')).toBe('Lalua - Goon 1');
        expect(sheetRoleName('Jasmine  -  Bartender', 'fr')).toBe(
            'Jasmine  -  Bartender'
        );
        expect(sheetRoleName('Self - Guest', 'fr')).toBe(
            'Dans son propre rôle - Guest'
        );
        expect(sheetRoleName('Contestant', 'fr')).toBe('Contestant');
        // No spaces around it: a word of the name, never cut.
        expect(sheetRoleName('Jean-Self', 'fr')).toBe('Jean-Self');
        expect(sheetRoleName('Judge-Host', 'fr')).toBe('Judge-Host');
        expect(sheetRoleName('Self - Host', 'en')).toBe('Self - Host');
    });

    it('keeps the English in an English app', () => {
        expect(sheetRoleName('Uncle Jules (voice)', 'en')).toBe(
            'Uncle Jules (voice)'
        );
    });
});
