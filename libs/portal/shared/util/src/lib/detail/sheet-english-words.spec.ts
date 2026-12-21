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

// 3B-ROLES-C192B (Hugo 29 Nov 2026 at 07:59, choice C192 b): « translate
// only safe words, alone or after a comma ». The real roles are TMDB's, seen
// in the exe by window 5 (« Le Château de ma mère », Koh-Lanta) and on
// « Vice-versa 2 »; a character's name or a first name never moves.
describe('sheetRoleName: safe words (C192 b)', () => {
    it.each([
        ['François, father of Lili', 'François, père de Lili'],
        ['Dominique, gardener', 'Dominique, jardinier'],
        ['Mom', 'Maman'],
        ['Dad', 'Papa'],
        ['Mom (voice)', 'Maman (voix)'],
        ['Dad (voice)', 'Papa (voix)'],
        ['Self - Host', 'Dans son propre rôle - Présentation'],
    ])('words the real role « %s » « %s » in French', (english, french) => {
        expect(sheetRoleName(english, 'fr')).toBe(french);
    });

    it('keeps a real role whose words are not all listed', () => {
        // « Count » and « Colonel » are no listed title, as « Uncle » is.
        expect(sheetRoleName('Count Colonel', 'fr')).toBe('Count Colonel');
        // « Drunkard » alone is listed, the pair is not: never half-worded.
        expect(sheetRoleName('Drunkard guard', 'fr')).toBe('Drunkard guard');
        expect(sheetRoleName('Bouzigue, hunting whip', 'fr')).toBe(
            'Bouzigue, hunting whip'
        );
    });

    it.each([
        'Joy',
        'Sadness',
        'Anger',
        'Fear',
        'Disgust',
        'Anxiety',
        'Envy',
        'Ennui',
        'Embarrassment',
        'Hope',
        'Grace',
        'Faith',
        'Will',
        'Mark',
    ])('keeps « %s », a character or a first name', (name) => {
        expect(sheetRoleName(name, 'fr')).toBe(name);
        expect(sheetRoleName(`${name} (voice)`, 'fr')).toBe(`${name} (voix)`);
        expect(sheetRoleName(`Riley, ${name}`, 'fr')).toBe(`Riley, ${name}`);
    });

    it('words « Mom » and « Dad » only as the whole role', () => {
        expect(sheetRoleName("Mom's friend", 'fr')).toBe("Mom's friend");
        expect(sheetRoleName('Riley, Mom', 'fr')).toBe('Riley, Mom');
        expect(sheetRoleName('Dad of Riley', 'fr')).toBe('Dad of Riley');
        expect(sheetRoleName('mom', 'fr')).toBe('maman');
    });

    it('words « family word of Name », and only before a name', () => {
        expect(sheetRoleName('Father of Lili', 'fr')).toBe('Père de Lili');
        expect(sheetRoleName('mother of Joy', 'fr')).toBe('mère de Joy');
        expect(sheetRoleName('son of Antoine', 'fr')).toBe("fils d'Antoine");
        expect(sheetRoleName('aunt of Émile', 'fr')).toBe("tante d'Émile");
        expect(sheetRoleName('sister of Yves', 'fr')).toBe("sœur d'Yves");
        expect(sheetRoleName('daughter of Yolande', 'fr')).toBe(
            'fille de Yolande'
        );
        expect(sheetRoleName('brother of Lili des Bellons', 'fr')).toBe(
            'frère de Lili des Bellons'
        );
        // No name after « of », or no family word before it: as written.
        expect(sheetRoleName('father of the bride', 'fr')).toBe(
            'father of the bride'
        );
        expect(sheetRoleName('Son of God', 'fr')).toBe('Son of God');
        expect(sheetRoleName('Mary, mother of God', 'fr')).toBe(
            'Mary, mother of God'
        );
        expect(sheetRoleName('Secretary of State', 'fr')).toBe(
            'Secretary of State'
        );
    });

    it.each([
        ['Gardener', 'Jardinier'],
        ['gardener', 'jardinier'],
        ['Father', 'Père'],
        ['Sister', 'Sœur'],
        ['Wife', 'Épouse'],
        ['Waitress', 'Serveuse'],
        ['Old Man', 'Vieil homme'],
        ['police officer', 'policier'],
        ['Soldier #2', 'Soldat #2'],
        ['Guard 1', 'Garde 1'],
        ['Policeman #3 (uncredited)', 'Policier #3 (non crédité)'],
        ['Uncle Jules, gardener', 'Oncle Jules, jardinier'],
        ['Marie,  doctor', 'Marie,  médecin'],
    ])('words « %s » « %s », first letter kept', (english, french) => {
        expect(sheetRoleName(english, 'fr')).toBe(french);
    });

    it('keeps a word it does not list, and the empty role', () => {
        expect(sheetRoleName('Dominique, falconer', 'fr')).toBe(
            'Dominique, falconer'
        );
        // Before the first comma is the name: never worded.
        expect(sheetRoleName('Gardener, Lili', 'fr')).toBe('Gardener, Lili');
        expect(sheetRoleName('Doctor, Lili', 'fr')).toBe('Doctor, Lili');
        // Left out: its French needs the gender, which TMDB does not give.
        expect(sheetRoleName('Nurse', 'fr')).toBe('Nurse');
        expect(sheetRoleName('', 'fr')).toBe('');
        expect(sheetRoleName('   ', 'fr')).toBe('');
        expect(sheetRoleName('François, father of Lili', 'en')).toBe(
            'François, father of Lili'
        );
        expect(sheetRoleName('Mom', 'en')).toBe('Mom');
    });

    it("keeps « constructor » and « __proto__ », Object's own keys", () => {
        expect(sheetRoleName('Constructor', 'fr')).toBe('Constructor');
        expect(sheetRoleName('__proto__', 'fr')).toBe('__proto__');
        expect(sheetRoleName('Mara (constructor)', 'fr')).toBe(
            'Mara (constructor)'
        );
        expect(sheetGenreName('constructor', 'fr')).toBe('constructor');
        expect(sheetGenreNames('Drama, __proto__', 'fr')).toEqual([
            'Drame',
            '__proto__',
        ]);
    });
});
