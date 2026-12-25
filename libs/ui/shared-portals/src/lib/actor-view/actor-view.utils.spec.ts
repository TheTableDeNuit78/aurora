import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActorProfile } from '@iptvnator/services';
import {
    actorAge,
    actorOriginParam,
    cardBadge,
    isActorOrigin,
    leadBeforeTitle,
    originLine,
    parseActorOrigin,
    resumeTitle,
    cardProgress,
    cardSubline,
    careerTexts,
    factTexts,
    filmographyCounts,
    filterByKind,
    formatActorDate,
    sortByFame,
    type ActorFilmographyEntry,
} from './actor-view.utils';

// The filmography of the validated mock-up (frame 2): « Toute sa
// filmographie », its pills « Tout · 48 », « Films · 41 », « Séries · 7 »,
// « 7 dans ton IPTV, 41 non · les plus connus d'abord (popularité TMDB) ».
describe('the filmography rows', () => {
    const entry = (
        name: string,
        rest: Partial<ActorFilmographyEntry> = {}
    ): ActorFilmographyEntry & { name: string } => ({
        name,
        mediaType: 'movie',
        year: 2020,
        available: false,
        ...rest,
    });

    it('puts the best known first, then the newest; no popularity goes last', () => {
        const sorted = sortByFame([
            entry('a', { popularity: 3, year: 2001 }),
            entry('b', { year: 2025 }),
            entry('c', { popularity: 9, year: 1999 }),
            entry('d', { popularity: 3, year: 2010 }),
            entry('e', { year: 2025 }),
            entry('f', { popularity: Number.NaN, year: 2030 }),
        ]);
        expect(sorted.map((item) => item.name)).toEqual([
            'c',
            'd',
            'a',
            'f',
            'b',
            'e',
        ]);
    });

    it('counts each pill and what the IPTV has', () => {
        const items = [
            entry('a', { available: true }),
            entry('b', { mediaType: 'tv', available: true }),
            entry('c', { mediaType: 'tv' }),
            entry('d'),
        ];
        expect(filmographyCounts(items)).toEqual({
            all: 4,
            movie: 2,
            tv: 2,
            inIptv: 2,
        });
        expect(filmographyCounts([])).toEqual({
            all: 0,
            movie: 0,
            tv: 0,
            inIptv: 0,
        });
        expect(filterByKind(items, 'tv').map((item) => item.name)).toEqual([
            'b',
            'c',
        ]);
        expect(filterByKind(items, 'movie').map((item) => item.name)).toEqual([
            'a',
            'd',
        ]);
        expect(filterByKind(items, 'all')).toHaveLength(4);
        // One kind left, its row hides the pills: the one chosen before
        // must not empty it.
        expect(filterByKind(items.slice(1, 3), 'movie')).toHaveLength(2);
    });

    it('words the grey line of a card: « Série · 2022 · Léger »', () => {
        expect(
            cardSubline(
                entry('Brigade Nord', {
                    mediaType: 'tv',
                    year: 2022,
                    character: ' Léger ',
                })
            )
        ).toEqual([
            { key: 'XTREAM.ACTOR_KIND_SERIES' },
            { key: null, text: '2022' },
            { key: null, text: 'Léger' },
        ]);
        expect(
            cardSubline(
                entry('Le Dernier Phare', {
                    year: 2021,
                    character: 'Inès Garnier',
                })
            )
        ).toEqual([
            { key: null, text: '2021' },
            { key: null, text: 'Inès Garnier' },
        ]);
        expect(
            cardSubline(
                entry('Petite Lumière', {
                    year: null,
                    character: '',
                    crewJob: 'Director',
                })
            )
        ).toEqual([{ key: 'XTREAM.ACTOR_CREDIT_DIRECTOR' }]);
        expect(
            cardSubline(entry('Les Saisons', { crewJob: 'Creator' }))
        ).toEqual([
            { key: null, text: '2020' },
            { key: 'XTREAM.CREW_JOB_CREATOR' },
        ]);
    });

    it('says « Réalisation » for a film the person directed, as the validated mock-up', () => {
        // fiche-acteur.html:196 and :237, « 2023 · Réalisation ».
        const i18n = (lang: string) =>
            JSON.parse(
                readFileSync(
                    join(
                        process.cwd(),
                        'apps/web/src/assets/i18n',
                        `${lang}.json`
                    ),
                    'utf8'
                )
            ).XTREAM;
        expect(i18n('fr').ACTOR_CREDIT_DIRECTOR).toBe('Réalisation');
        expect(i18n('en').ACTOR_CREDIT_DIRECTOR).toBe('Director');
        expect(i18n('fr').CREW_JOB_CREATOR).toBe('Créateur');
    });
});

// Where the viewer is with a title the account has (A4, the mock-up's
// cards): « Sur le disque » or « Nouveau » on the poster, the bar of a
// title started, « vu » in green in the grey line — and no number (Hugo,
// 20 Nov 2026 at 04:11: no figure of what he watches, so no « 62 % vu »).
describe('where the viewer is', () => {
    it('marks a title on the disk before a new one; a played one is not new', () => {
        expect(cardBadge({ onDisk: true, isNew: true })).toBe('disk');
        expect(cardBadge({ isNew: true })).toBe('new');
        expect(cardBadge({ isNew: true, progress: 30 })).toBeNull();
        expect(cardBadge({ isNew: true, watched: true })).toBeNull();
        expect(cardBadge({})).toBeNull();
    });

    it('draws the bar of a title started and not finished', () => {
        expect(cardProgress({ progress: 62 })).toBe(62);
        expect(cardProgress({ progress: 140 })).toBe(100);
        expect(cardProgress({ progress: 0 })).toBeNull();
        expect(cardProgress({ progress: 97, watched: true })).toBeNull();
        expect(cardProgress({ progress: Number.NaN })).toBeNull();
        expect(cardProgress({})).toBeNull();
    });

    // A2b: « ▶ Reprendre « X » » in the head.
    it('resumes the film started most recently that the IPTV has', () => {
        const film = (
            title: string,
            rest: Partial<Parameters<typeof resumeTitle>[0][number]> = {}
        ) => ({
            title,
            mediaType: 'movie' as const,
            available: true,
            ...rest,
        });
        const items = [
            film('Older', { progress: 40, playedAt: 100 }),
            film('Latest', { progress: 62, playedAt: 300 }),
            film('Seen', { progress: 97, watched: true, playedAt: 500 }),
            film('Gone', { progress: 30, playedAt: 400, available: false }),
            film('No time', { progress: 20 }),
            film('Show', { mediaType: 'tv', playedAt: 600 }),
        ];

        expect(resumeTitle(items)?.title).toBe('Latest');
        expect(resumeTitle([film('Fresh')])).toBeNull();
        expect(resumeTitle([])).toBeNull();
    });

    it('says « vu » after the year: « 2024 · vu · Marthe Kessler »', () => {
        const seen = {
            mediaType: 'movie' as const,
            year: 2024,
            character: 'Marthe Kessler',
            available: true,
            watched: true,
        };
        expect(cardSubline(seen)).toEqual([
            { key: null, text: '2024' },
            { key: 'XTREAM.ACTOR_WATCHED', tone: 'watched' },
            { key: null, text: 'Marthe Kessler' },
        ]);
        expect(cardSubline({ ...seen, year: null })).toEqual([
            { key: 'XTREAM.ACTOR_WATCHED', tone: 'watched' },
            { key: null, text: 'Marthe Kessler' },
        ]);
    });
});

// The head of the actor sheet (notes/maquettes-validees/fiche-acteur.html,
// frame 1): « Devant la caméra depuis 2004 · 46 rôles · 2 réalisations »,
// then the pills « Naissance : 12 mars 1979 », « 47 ans », « Lyon, France ».

const mara: ActorProfile = {
    tmdbId: 7701,
    name: 'Mara Delvaux',
    biography: '',
    birthday: '1979-03-12',
    deathday: null,
    placeOfBirth: 'Lyon, France',
    photoUrl: null,
    career: { since: 2004, roles: 46, directed: 2 },
};

describe('formatActorDate', () => {
    it('writes a TMDB day in the UI language, whatever the time zone', () => {
        expect(formatActorDate('1979-03-12', 'fr')).toBe('12 mars 1979');
        expect(formatActorDate('1979-03-12', 'en')).toBe('March 12, 1979');
        expect(formatActorDate('1979-01-01', 'fr')).toBe('1 janvier 1979');
    });

    it('drops what is not a day', () => {
        expect(formatActorDate(null, 'fr')).toBeNull();
        expect(formatActorDate('1979', 'fr')).toBeNull();
        expect(formatActorDate('1979-13-01', 'fr')).toBeNull();
    });
});

describe('actorAge', () => {
    it('counts whole years, the birthday of this year included', () => {
        expect(actorAge('1979-03-12', null, new Date(2026, 10, 20))).toBe(47);
        expect(actorAge('1979-11-21', null, new Date(2026, 10, 20))).toBe(46);
        expect(actorAge('1979-11-20', null, new Date(2026, 10, 20))).toBe(47);
    });

    it('stops at the death', () => {
        expect(
            actorAge('1940-10-09', '1980-12-08', new Date(2026, 10, 20))
        ).toBe(40);
    });

    it('has no age without a birthday', () => {
        expect(actorAge(null, null, new Date(2026, 10, 20))).toBeNull();
    });
});

describe('careerTexts', () => {
    it('gives the line above the name, without what is zero', () => {
        expect(careerTexts(mara.career)).toEqual([
            { key: 'XTREAM.ACTOR_SINCE', params: { year: 2004 } },
            { key: 'XTREAM.ACTOR_ROLES', params: { count: 46 } },
            { key: 'XTREAM.ACTOR_DIRECTED', params: { count: 2 } },
        ]);
        expect(careerTexts({ since: null, roles: 1, directed: 1 })).toEqual([
            { key: 'XTREAM.ACTOR_ROLES_ONE' },
            { key: 'XTREAM.ACTOR_DIRECTED_ONE' },
        ]);
        expect(careerTexts({ since: null, roles: 0, directed: 0 })).toEqual([]);
    });
});

describe('factTexts', () => {
    it('gives the birth, the age and the place, as TMDB wrote it', () => {
        expect(factTexts(mara, 'fr', new Date(2026, 10, 20))).toEqual([
            { key: 'XTREAM.ACTOR_BORN_ON', params: { date: '12 mars 1979' } },
            { key: 'XTREAM.ACTOR_AGE', params: { age: 47 } },
            { key: null, text: 'Lyon, France' },
        ]);
    });

    // #28 of window 5: « Sydney, New South Wales, Australia » in a French app.
    it("names the birthplace's country in the UI language", () => {
        const sydney = {
            ...mara,
            placeOfBirth: 'Sydney, New South Wales, Australia',
        };
        expect(factTexts(sydney, 'fr', new Date(2026, 10, 20))).toContainEqual({
            key: null,
            text: 'Sydney, New South Wales, Australie',
        });
        expect(factTexts(sydney, 'en', new Date(2026, 10, 20))).toContainEqual({
            key: null,
            text: 'Sydney, New South Wales, Australia',
        });
    });

    it('adds the death, and shows nothing it does not know', () => {
        expect(
            factTexts(
                {
                    ...mara,
                    birthday: null,
                    deathday: '1980-12-08',
                    placeOfBirth: '  ',
                },
                'en',
                new Date(2026, 10, 20)
            )
        ).toEqual([
            {
                key: 'XTREAM.ACTOR_DIED_ON',
                params: { date: 'December 8, 1980' },
            },
        ]);
    });
});

// A5 (fiche-acteur.html, frame 1): the sheet the viewer came from — kept in
// the page's address (`from=movie-550`), so a reload keeps it.
describe('where the viewer came from', () => {
    it('writes and reads the title in the address', () => {
        expect(actorOriginParam('movie', 550)).toBe('movie-550');
        expect(actorOriginParam('tv', '1399')).toBe('tv-1399');
        expect(actorOriginParam('movie', null)).toBeNull();
        expect(actorOriginParam('movie', 0)).toBeNull();
        expect(actorOriginParam('tv', 'abc')).toBeNull();

        expect(parseActorOrigin('movie-550')).toEqual({
            mediaType: 'movie',
            tmdbId: 550,
        });
        expect(parseActorOrigin('tv-1399')).toEqual({
            mediaType: 'tv',
            tmdbId: 1399,
        });
        for (const wrong of [
            null,
            undefined,
            '',
            'film-550',
            'movie-',
            'movie-0',
            'movie-5.5',
            'movie-550x',
            ['movie-550'],
        ]) {
            expect(parseActorOrigin(wrong)).toBeNull();
        }
    });

    it('knows the credit of that title, of that kind', () => {
        const origin = { mediaType: 'movie' as const, tmdbId: 550 };
        expect(isActorOrigin({ mediaType: 'movie', tmdbId: 550 }, origin)).toBe(
            true
        );
        expect(isActorOrigin({ mediaType: 'tv', tmdbId: 550 }, origin)).toBe(
            false
        );
        expect(isActorOrigin({ mediaType: 'movie', tmdbId: 551 }, origin)).toBe(
            false
        );
        expect(isActorOrigin({ mediaType: 'movie', tmdbId: 550 }, null)).toBe(
            false
        );
    });

    it('marks that title first on its card', () => {
        expect(cardBadge({ onDisk: true, isNew: true }, true)).toBe('origin');
        expect(cardBadge({}, true)).toBe('origin');
        expect(cardBadge({ onDisk: true }, false)).toBe('disk');
    });

    // « Distribution de Les Nuits de Corail · rôle : Marthe Kessler ·
    // 2e nom de l'affiche »
    it('says the role and the billing on the way back', () => {
        const credit = {
            tmdbId: 550,
            mediaType: 'movie' as const,
            title: 'Les Nuits de Corail',
            year: 2024,
            posterUrl: null,
            character: 'Marthe Kessler',
            crewJob: null,
        };
        expect(originLine({ ...credit, billing: 2 })).toEqual({
            lead: 'XTREAM.ACTOR_FROM_CAST',
            title: 'Les Nuits de Corail',
            role: 'Marthe Kessler',
            billing: { key: 'XTREAM.ACTOR_FROM_BILLED', params: { n: 2 } },
        });
        expect(originLine({ ...credit, billing: 1 }).billing).toEqual({
            key: 'XTREAM.ACTOR_FROM_BILLED_FIRST',
            params: { n: 1 },
        });
        expect(originLine(credit).billing).toBeNull();
        // Directed only: the crew, no role, no billing.
        expect(
            originLine({ ...credit, character: null, crewJob: 'Director' })
        ).toEqual({
            lead: 'XTREAM.ACTOR_FROM_CREW',
            title: 'Les Nuits de Corail',
            role: null,
            billing: null,
        });
    });

    // Seen in the exe on 20 Nov 2026 (TESTS.md, the actor's page):
    // « Équipe de Allen » — French elides « de » before a vowel sound.
    it('elides « de » before a title that starts with a vowel', () => {
        const lead = (title: string, crewJob: 'Director' | null = null) =>
            originLine({ title, character: null, crewJob }).lead;

        expect(lead('Allen', 'Director')).toBe('XTREAM.ACTOR_FROM_CREW_ELIDED');
        for (const title of [
            'Allen',
            'amour',
            'Écrans noirs',
            'Île de Corail',
            'Œdipe roi',
            'Uptown',
            'Yves Saint Laurent',
            '« Ordet »',
            '  Insecure',
        ]) {
            expect([title, lead(title)]).toEqual([
                title,
                'XTREAM.ACTOR_FROM_CAST_ELIDED',
            ]);
        }
        // An h, a Y before a vowel, a digit or nothing keep « de ».
        for (const title of [
            'Harry et Sally',
            'Hélène',
            'Yasmina',
            'Les Nuits de Corail',
            '1917',
            '(500) jours ensemble',
            '',
        ]) {
            expect([title, lead(title)]).toEqual([
                title,
                'XTREAM.ACTOR_FROM_CAST',
            ]);
        }
        expect(lead('Hélène', 'Director')).toBe('XTREAM.ACTOR_FROM_CREW');
    });

    // The translated lead is followed by a space, unless it ends on an
    // apostrophe (« Équipe d'Allen »).
    it('joins the lead to the title without a space after an apostrophe', () => {
        expect(leadBeforeTitle("Équipe d'")).toBe("Équipe d'");
        expect(leadBeforeTitle('Équipe d’')).toBe('Équipe d’');
        expect(leadBeforeTitle('Distribution de')).toBe('Distribution de ');
        expect(leadBeforeTitle('Cast of')).toBe('Cast of ');
        expect(leadBeforeTitle('Crew of  ')).toBe('Crew of ');
    });
});
