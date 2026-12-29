import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import {
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import type { TmdbPersonDetails } from '@iptvnator/shared/tmdb';
import {
    SerialDetailsCreatorService,
    creatorCredits,
    ownersOf,
    pickCreators,
} from './serial-details-creator.service';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

// 3B-SAGA-SERIES (Hugo, 29 Nov 2026 at 01:48: « J'espère qu'il y a un lien
// avec le film ou la série que je regarde et pas des titres au pif »): the
// row of the person who made the show — their other shows, then the films
// they directed, only those a catalog has.

const GILLIGAN = 66633;
const GOULD = 29779;
const THIRD = 1223;
/** Vince Gilligan as TMDB answers in French: El Camino's title translated. */
const GILLIGAN_FR = 66634;
const EL_CAMINO_FR = 'El Camino : Un film Breaking Bad';
const EL_CAMINO_ORIGINAL = 'El Camino: A Breaking Bad Movie';

type Credit = Record<string, string | number | null>;

const show = (id: number, name: string, year: number, job = 'Creator') => ({
    id,
    media_type: 'tv',
    name,
    job,
    first_air_date: `${year}-01-20`,
    poster_path: null,
});

const film = (id: number, title: string, year: number, job = 'Director') => ({
    id,
    media_type: 'movie',
    title,
    job,
    release_date: `${year}-10-11`,
    poster_path: null,
});

function person(id: number, crew: Credit[], cast: Credit[] = []) {
    return {
        id,
        name: `Person ${id}`,
        combined_credits: { cast, crew },
    } as unknown as TmdbPersonDetails;
}

const PEOPLE: Record<number, TmdbPersonDetails> = {
    [GILLIGAN]: person(
        GILLIGAN,
        [
            show(1396, 'Breaking Bad', 2008),
            show(60059, 'Better Call Saul', 2015),
            show(201834, 'Pluribus', 2025),
            show(1906, 'The Lone Gunmen', 2001),
            // Produced, not created: never on the row.
            show(4087, 'The X-Files', 1993, 'Producer'),
            // One episode directed, not the show: never on the row either.
            show(4088, 'Battlestar Galactica', 2004, 'Director'),
            film(559969, 'El Camino', 2019),
            film(9001, 'Le Film Absent', 2010),
        ],
        // He also plays in his show: the crew job still counts.
        [{ ...show(60059, 'Better Call Saul', 2015), character: 'Self' }]
    ),
    [GOULD]: person(GOULD, [show(60059, 'Better Call Saul', 2015)]),
    [THIRD]: person(THIRD, [show(5000, 'Rien Ici', 2020)]),
    // 3B-SAGA-TITRE-ORIGINAL: his film under its French title, which no
    // catalog writes; a stream carries its original title.
    [GILLIGAN_FR]: person(GILLIGAN_FR, [
        {
            ...film(559969, EL_CAMINO_FR, 2019),
            original_title: EL_CAMINO_ORIGINAL,
        },
    ]),
};

/** This playlist's shows: the open one, three by him, one he produced. */
const SERIES_CATALOG = [
    ['Breaking Bad', 1],
    ['Better Call Saul', 2],
    ['Pluribus', 3],
    ['The X-Files', 4],
    ['Battlestar Galactica', 8],
].map(([name, id]) => ({ series_id: id, name, category_id: '3' }));

/** Its film: El Camino, under an id no show of the playlist has. */
const FILM_CATALOG = [{ stream_id: 7, name: 'El Camino', category_id: '5' }];

/** The same film as an English-language catalog names it. */
const EL_CAMINO_STREAM = {
    stream_id: 70,
    name: `EN - ${EL_CAMINO_ORIGINAL}`,
    category_id: '5',
};

const creator = (name: string, tmdbPersonId?: number) => ({
    name,
    ...(tmdbPersonId ? { tmdbPersonId } : {}),
});

function serie(
    options: {
        seriesId?: number;
        tmdbId?: number;
        creators?: ReturnType<typeof creator>[];
    } = {}
): XtreamSerieDetailsView {
    return {
        series_id: options.seriesId ?? 1,
        info: {
            name: 'Breaking Bad',
            tmdb_id: options.tmdbId ?? 1396,
            tmdb_directors: options.creators ?? [
                creator('Vince Gilligan', GILLIGAN),
            ],
        },
        episodes: {},
        seasons: [],
    } as unknown as XtreamSerieDetailsView;
}

function inPortal(
    title: string,
    xtreamId: number,
    type: 'movie' | 'series'
): CrossPortalSimilarItem {
    return {
        title,
        posterUrl: null,
        year: 2001,
        match: {
            playlistId: 'pl-2',
            playlistName: 'Backup',
            type,
            categoryId: 9,
            xtreamId,
        },
    } as CrossPortalSimilarItem;
}

describe('SerialDetailsCreatorService', () => {
    afterEach(() => localStorage.clear());

    const setUp = (
        options: {
            series?: CrossPortalSimilarItem[];
            films?: CrossPortalSimilarItem[];
        } = {}
    ) => {
        // The real return type: TMDB may know nobody (null).
        const getPersonDetails = jest.fn(
            (id: number): Promise<TmdbPersonDetails | null> =>
                Promise.resolve(PEOPLE[id] ?? null)
        );
        const matchRecommendations = jest.fn(
            (_: TmdbRecommendation[], type: 'movie' | 'series') =>
                Promise.resolve(
                    (type === 'series' ? options.series : options.films) ?? []
                )
        );
        const navigate = jest.fn().mockResolvedValue(true);
        const prefetch = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                SerialDetailsCreatorService,
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
                { provide: Router, useValue: { navigate } },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'pl-1' }),
                        serialStreamsPlaylistId: signal('pl-1'),
                        serialStreams: signal(SERIES_CATALOG),
                        vodStreamsPlaylistId: signal('pl-1'),
                        vodStreams: signal(FILM_CATALOG),
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { getPersonDetails },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        matchRecommendations,
                        visible: <T>(items: T[]) => items,
                        buildLink: (item: CrossPortalSimilarItem) => [
                            '/workspace/xtreams',
                            item.match.playlistId,
                            String(item.match.xtreamId),
                        ],
                    },
                },
            ],
        });
        const selectedItem = signal<XtreamSerieDetailsView | null>(serie());
        const service = TestBed.inject(SerialDetailsCreatorService);
        const leaveOut = service.bind({ selectedItem });
        return {
            service,
            selectedItem,
            leaveOut,
            getPersonDetails,
            matchRecommendations,
            navigate,
            prefetch,
        };
    };

    /** The people's answers, then the other accounts' lookups they start. */
    const settle = async () => {
        for (let round = 0; round < 5; round += 1) {
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    };

    const keys = (service: SerialDetailsCreatorService) =>
        service.railItems().map((item) => item.key);

    /** The TMDB ids one lookup of the other accounts was asked for. */
    const askedFor = (
        calls: [TmdbRecommendation[], 'movie' | 'series'][],
        type: 'movie' | 'series'
    ) =>
        [...calls]
            .reverse()
            .find((call) => call[1] === type)?.[0]
            .map((recommendation) => recommendation.tmdbId);

    it("shows the creator's other shows this playlist has, then the films they directed", async () => {
        const { service } = setUp();
        await settle();

        expect(keys(service)).toEqual(['cs3', 'cs2', 'cm7']);
        expect(service.railItems().map((item) => item.title)).toEqual([
            'Pluribus',
            'Better Call Saul',
            'El Camino',
        ]);
        expect(service.title()).toEqual({
            key: 'XTREAM.SAME_CREATOR',
            params: { name: 'Vince Gilligan' },
        });
    });

    it('never shows the open show, nor a title the creator only produced', async () => {
        const { service, matchRecommendations } = setUp();
        await settle();

        const titles = service.railItems().map((item) => item.title);
        expect(titles).not.toContain('Breaking Bad');
        expect(titles).not.toContain('The X-Files');
        expect(titles).not.toContain('Battlestar Galactica');
        // The other accounts are not asked for them either.
        expect(askedFor(matchRecommendations.mock.calls, 'series')).toEqual([
            201834, 60059, 1906,
        ]);
        expect(askedFor(matchRecommendations.mock.calls, 'movie')).toEqual([
            559969, 9001,
        ]);
    });

    // 3R-SIMILAIRES-TITRE-MASQUE-F3, as the old sheet's rows (D1204).
    it('leaves out a show or a film hidden by hand, each in its own list, until it is shown again', async () => {
        const { service, matchRecommendations } = setUp();
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const film = hidden.hide('vod', 'FR - El Camino (2019)');
        hidden.hide('series', 'FR - Pluribus (2025)');
        // A film of that name is not the show.
        hidden.hide('vod', 'Better Call Saul');
        await settle();
        expect(keys(service)).toEqual(['cs2']);
        const calls = matchRecommendations.mock.calls;
        expect(askedFor(calls, 'series')).toEqual([60059, 1906]);
        expect(askedFor(calls, 'movie')).toEqual([9001]);

        if (film) hidden.unhide(film);
        await settle();
        expect(keys(service)).toEqual(['cs2', 'cm7']);
    });

    it('gives a title two creators made one card, and names both', async () => {
        const { service, selectedItem } = setUp();
        selectedItem.set(
            serie({
                creators: [
                    creator('Vince Gilligan', GILLIGAN),
                    creator('Peter Gould', GOULD),
                ],
            })
        );
        await settle();

        expect(keys(service)).toEqual(['cs3', 'cs2', 'cm7']);
        expect(service.shownNames()).toEqual(['Vince Gilligan', 'Peter Gould']);
        expect(service.title()).toEqual({
            key: 'XTREAM.SAME_CREATORS',
            params: { first: 'Vince Gilligan', second: 'Peter Gould' },
        });
    });

    it('names only the creators whose titles are on the row', async () => {
        const { service, selectedItem } = setUp();
        selectedItem.set(
            serie({
                creators: [
                    creator('Vince Gilligan', GILLIGAN),
                    creator('Personne Trois', THIRD),
                ],
            })
        );
        await settle();

        expect(service.shownNames()).toEqual(['Vince Gilligan']);
        expect(service.title().key).toBe('XTREAM.SAME_CREATOR');
    });

    it('asks TMDB for the first two creators with a person id, never more', async () => {
        const { getPersonDetails, selectedItem } = setUp();
        selectedItem.set(
            serie({
                creators: [
                    creator('Sans Id'),
                    creator('Vince Gilligan', GILLIGAN),
                    creator('Peter Gould', GOULD),
                    creator('Personne Trois', THIRD),
                ],
            })
        );
        await settle();

        expect(getPersonDetails.mock.calls.map((call) => call[0])).toEqual([
            GILLIGAN,
            GOULD,
        ]);
    });

    it('shows no row and throws nothing when TMDB fails or knows nobody', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation();
        const { service, getPersonDetails, selectedItem } = setUp();
        getPersonDetails.mockImplementation(() =>
            Promise.reject(new Error('offline'))
        );
        await expect(settle()).resolves.toBeUndefined();
        expect(service.railItems()).toEqual([]);
        expect(service.title().params).toEqual({ name: '' });

        getPersonDetails.mockImplementation(() => Promise.resolve(null));
        selectedItem.set(serie({ creators: [creator('Inconnu', 4242)] }));
        await settle();
        expect(service.railItems()).toEqual([]);
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
    });

    it("drops show A's row at once, and its late answer never lands on show B", async () => {
        const { service, getPersonDetails, selectedItem } = setUp();
        let answer: (value: TmdbPersonDetails) => void = () => undefined;
        getPersonDetails.mockImplementationOnce(
            () =>
                new Promise<TmdbPersonDetails>((resolve) => (answer = resolve))
        );
        await settle();
        // Show B: another series by another creator.
        selectedItem.set(
            serie({
                seriesId: 9,
                tmdbId: 777,
                creators: [creator('Peter Gould', GOULD)],
            })
        );
        await settle();
        expect(keys(service)).toEqual(['cs2']);

        answer(PEOPLE[GILLIGAN]);
        await settle();
        expect(keys(service)).toEqual(['cs2']);
        expect(service.shownNames()).toEqual(['Peter Gould']);
    });

    it('asks nothing more for the next show of the same creator', async () => {
        const { service, getPersonDetails, selectedItem } = setUp();
        await settle();
        // Better Call Saul, by the same man: Breaking Bad comes in.
        selectedItem.set(serie({ seriesId: 2, tmdbId: 60059 }));
        await settle();

        expect(getPersonDetails).toHaveBeenCalledTimes(1);
        expect(keys(service)).toEqual(['cs3', 'cs1', 'cm7']);
    });

    it('shows fourteen cards at most', async () => {
        const { service, getPersonDetails } = setUp({
            series: Array.from({ length: 20 }, (_, index) =>
                inPortal(`Série ${index + 1}`, 100 + index, 'series')
            ),
        });
        getPersonDetails.mockImplementation(() =>
            Promise.resolve(
                person(
                    GILLIGAN,
                    Array.from({ length: 20 }, (_, index) =>
                        show(500 + index, `Série ${index + 1}`, 2000 + index)
                    )
                )
            )
        );
        await settle();
        expect(service.railItems()).toHaveLength(14);
    });

    it('leaves out only its shows for « Séries similaires »', async () => {
        const { service, leaveOut } = setUp({
            series: [inPortal('The Lone Gunmen', 40, 'series')],
            films: [inPortal('Le Film Absent', 41, 'movie')],
        });
        expect(leaveOut().keys.size).toBe(0);
        await settle();

        expect(keys(service)).toEqual([
            'cs3',
            'cs2',
            'sxpl-2-40',
            'cm7',
            'mxpl-2-41',
        ]);
        expect([...leaveOut().catalogIds]).toEqual([3, 2]);
        expect([...leaveOut().keys]).toEqual(['xpl-2-40']);
        expect(leaveOut().titles.size).toBe(2);
        expect(leaveOut()).toBe(service.shownInRow());
    });

    it("opens a card in this playlist's sheet, or in the account that has it", async () => {
        const { service, navigate } = setUp({
            films: [inPortal('Le Film Absent', 41, 'movie')],
        });
        await settle();
        const items = service.railItems();
        const card = (key: string) =>
            items.find((item) => item.key === key) ?? items[0];

        service.open(card('cs3'));
        service.open(card('cm7'));
        service.open(card('mxpl-2-41'));

        expect(navigate.mock.calls).toEqual([
            [['/workspace/xtreams', 'pl-1', 'series', '3', '3']],
            [['/workspace/xtreams', 'pl-1', 'vod', '5', '7']],
            [['/workspace/xtreams', 'pl-2', '41']],
        ]);
    });

    it('asks ahead only for a sheet this playlist opens, with its kind', async () => {
        const { service, prefetch } = setUp({
            films: [inPortal('Le Film Absent', 41, 'movie')],
        });
        await settle();
        const [series, , film, other] = service.railItems();

        service.prefetch(series, true);
        service.prefetch(film, false);
        service.prefetch(other, true);

        expect(prefetch.mock.calls).toEqual([
            [{ kind: 'series', id: 3, categoryId: '3' }, true],
            [{ kind: 'vod', id: 7, categoryId: '5' }, false],
        ]);
    });

    it('writes nothing once the page is gone', async () => {
        const { service, getPersonDetails } = setUp();
        let answer: (value: TmdbPersonDetails) => void = () => undefined;
        getPersonDetails.mockImplementationOnce(
            () =>
                new Promise<TmdbPersonDetails>((resolve) => (answer = resolve))
        );
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.resetTestingModule();

        answer(PEOPLE[GILLIGAN]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(service.railItems()).toEqual([]);
    });

    // 3B-SAGA-TITRE-ORIGINAL (seen in the app on 1 Dec 2026 at 13:14): TMDB
    // answers in French, the catalog writes the film's original title. He
    // comes second, after a creator with no card, so the « first creator »
    // fallback of a credit not found would name the wrong person.
    const elCaminoCreators = () =>
        serie({
            creators: [
                creator('Personne Trois', THIRD),
                creator('Vince Gilligan', GILLIGAN_FR),
            ],
        });

    // C — integration (red until the catalogue piece is assembled): El
    // Camino is in the row and the creator owns it
    it('shows a film this playlist names by its original title, and names its creator', async () => {
        const { service, selectedItem, navigate } = setUp();
        const store = TestBed.inject(XtreamStore) as unknown as {
            vodStreams: WritableSignal<object[]>;
        };
        store.vodStreams.set([...FILM_CATALOG, EL_CAMINO_STREAM]);
        selectedItem.set(elCaminoCreators());
        await settle();

        expect(keys(service)).toEqual(['cm70']);
        expect(service.shownNames()).toEqual(['Vince Gilligan']);
        expect(service.title()).toEqual({
            key: 'XTREAM.SAME_CREATOR',
            params: { name: 'Vince Gilligan' },
        });
        service.open(service.railItems()[0]);
        expect(navigate.mock.calls).toEqual([
            [['/workspace/xtreams', 'pl-1', 'vod', '5', '70']],
        ]);
    });

    it('names the creator of a film another account names by its original title, and asks with it', async () => {
        const { service, selectedItem, matchRecommendations } = setUp({
            films: [inPortal(`EN - ${EL_CAMINO_ORIGINAL}`, 70, 'movie')],
        });
        selectedItem.set(elCaminoCreators());
        await settle();

        expect(keys(service)).toEqual(['mxpl-2-70']);
        expect(service.shownNames()).toEqual(['Vince Gilligan']);
        const asked = [...matchRecommendations.mock.calls]
            .reverse()
            .find((call) => call[1] === 'movie')?.[0];
        expect(asked).toEqual([
            expect.objectContaining({
                tmdbId: 559969,
                title: EL_CAMINO_FR,
                originalTitle: EL_CAMINO_ORIGINAL,
            }),
        ]);
    });
});

describe('pickCreators', () => {
    it('keeps the first two with a person id and a name, each once', () => {
        expect(
            pickCreators([
                { name: 'Sans Id' },
                { name: 'A', tmdbPersonId: 1 },
                { name: 'A encore', tmdbPersonId: 1 },
                { name: ' ', tmdbPersonId: 5 },
                { name: 'B', tmdbPersonId: 2 },
                { name: 'C', tmdbPersonId: 3 },
            ] as unknown as Parameters<typeof pickCreators>[0])
        ).toEqual([
            { id: 1, name: 'A' },
            { id: 2, name: 'B' },
        ]);
        expect(pickCreators(undefined)).toEqual([]);
    });
});

// 3B-SAGA-TITRE-ORIGINAL: TMDB's original title, for a catalog that names a
// film « EN - El Camino: A Breaking Bad Movie » where TMDB writes « El
// Camino : Un film Breaking Bad ».
describe('creatorCredits', () => {
    it("keeps TMDB's original title beside the translated one", () => {
        const person = PEOPLE[GILLIGAN_FR];

        // A — creatorCredits keeps TMDB's original title
        expect(creatorCredits(person, 'movie')).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    tmdbId: 559969,
                    title: 'El Camino : Un film Breaking Bad',
                    originalTitle: 'El Camino: A Breaking Bad Movie',
                }),
            ])
        );
        // The same answer each time, from the same person.
        expect(creatorCredits(person, 'movie')).toEqual(
            creatorCredits(person, 'movie')
        );
    });

    it('gives the same recommendation as before when TMDB has no original title', () => {
        const personWithoutOriginal = person(GILLIGAN, [
            film(559969, EL_CAMINO_FR, 2019),
        ]);

        // B — no original title, no field
        expect(
            creatorCredits(personWithoutOriginal, 'movie')[0]
        ).not.toHaveProperty('originalTitle');
        expect(creatorCredits(personWithoutOriginal, 'movie')).toEqual([
            {
                tmdbId: 559969,
                title: EL_CAMINO_FR,
                year: 2019,
                posterUrl: null,
            },
        ]);
    });

    it('adds no field when the original title reads as the translated one', () => {
        const sameTitles = person(GILLIGAN, [
            {
                ...show(1396, 'Breaking Bad', 2008),
                original_name: 'Breaking Bad',
            },
            { ...show(201834, 'Pluribus', 2025), original_name: 'PLURIBUS' },
            { ...show(1906, 'The Lone Gunmen', 2001), original_name: ' ' },
        ]);

        const credits = creatorCredits(sameTitles, 'series');

        expect(credits.map((credit) => credit.tmdbId)).toEqual([
            201834, 1396, 1906,
        ]);
        credits.forEach((credit) =>
            expect(credit).not.toHaveProperty('originalTitle')
        );
    });
});

describe('ownersOf', () => {
    const credit = (
        tmdbId: number,
        title: string,
        owners: number[],
        originalTitle?: string
    ) => ({
        tmdbId,
        title,
        year: 2019,
        posterUrl: null,
        owners,
        ...(originalTitle ? { originalTitle } : {}),
    });

    it('finds a credit by its original title, as a stream « EN - … » writes it', () => {
        const credits = [
            credit(1396, 'Breaking Bad', [0]),
            credit(559969, EL_CAMINO_FR, [1], EL_CAMINO_ORIGINAL),
        ];

        expect(ownersOf(credits, `EN - ${EL_CAMINO_ORIGINAL}`)).toEqual([1]);
        expect(ownersOf(credits, EL_CAMINO_FR)).toEqual([1]);
    });

    it("keeps the credit a translated title names before another's original title", () => {
        const credits = [
            credit(1, 'Un Autre Titre', [1], 'The Same Name'),
            credit(2, 'The Same Name', [0]),
        ];

        expect(ownersOf(credits, 'The Same Name')).toEqual([0]);
    });

    it('falls back on the first creator, never on an empty title', () => {
        const credits = [credit(1396, 'Breaking Bad', [1])];

        expect(ownersOf(credits, 'Rien Ici')).toEqual([0]);
        expect(ownersOf(credits, '')).toEqual([0]);
        expect(ownersOf([], EL_CAMINO_ORIGINAL)).toEqual([0]);
    });

    it('finds a credit by the stream title without its year, as the catalog does (3B-SAGA-OWNERS-BASE)', () => {
        const credits = [
            credit(60059, 'Better Call Saul', [0]),
            credit(1, 'Pluribus', [1]),
            credit(2, 'Un Titre Traduit', [1], 'Original Name'),
        ];

        expect(ownersOf(credits, 'Pluribus 2025')).toEqual([1]);
        expect(ownersOf(credits, 'EN - Original Name 2020')).toEqual([1]);
        // The whole title still comes first
        expect(
            ownersOf(
                [credit(1, 'Heat', [1]), credit(2, 'Heat 1995', [0])],
                'Heat 1995'
            )
        ).toEqual([0]);
    });
});
