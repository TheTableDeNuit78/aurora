import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import {
    createSearchTitleMatcher,
    searchTextForms,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    XtreamApiService,
    type XtreamCredentials,
} from '../services/xtream-api.service';
import { keptListsReader } from './provider-kept-view';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    followTitles,
    prepareTitles,
    rankTwoLetters,
    searchTitles,
    SearchTurn,
} from './pwa-title-search';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type { XtreamContentItem } from './xtream-data-source.interface';

const named = (names: readonly string[]): XtreamCachedContentItem[] =>
    names.map((name) => ({ name }));
const namesOf = (list: readonly XtreamCachedContentItem[]) =>
    list.map(({ name }) => name);

// 5-TEL-RECHERCHE-REPLIE-TOUT-F8, then 3.47: the PC's rule, on titles folded
// once for as long as their list is kept.
describe('searchTitles', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        delete (globalThis as { scheduler?: unknown }).scheduler;
        delete (globalThis as { requestIdleCallback?: unknown })
            .requestIdleCallback;
    });

    // Hugo, 9 Dec 2026: « si je mets pas d'accent ou de ' par exemple a l'homme
    // … il ne trouve pas le film » ; 23 Dec at 03:13, on his phone: « copie pas
    // exactement mission impossible comme tu l'as écrit, je ne trouve pas les 3
    // français » (the term was read as one block, its signs included).
    it('finds a title word by word, its accents and signs aside, the best first', async () => {
        const amelie = 'Le Fabuleux Destin d’Amélie Poulain';
        const laughs = 'À l’homme qui rit';
        const reckoning =
            'FR - Mission : Impossible - Dead Reckoning Partie 1 (2023)';
        const almost = 'FR - Une mission presque impossible';
        const robbers = 'FR - Le Lion et les Trois Brigands (2022)';
        const list = named([
            amelie,
            laughs,
            'Spider-Man',
            'Homme de fer',
            almost,
            robbers,
            reckoning,
            'Retour à l’Hôtel',
            'FR - Up (2009)',
            'FR - Le Roi lion (1994)',
            'Super Upgrade',
            'FR - Alba Elena',
            'FR - A&E',
            'FR - ʼÉté indien',
        ]);
        const terms: [string, string[]][] = [
            [reckoning, [reckoning]],
            [reckoning.slice('FR - '.length), [reckoning]],
            ['mission: impossible dead reckoning', [reckoning]],
            ['reckoning mission', [reckoning]],
            ['amelie', [amelie]],
            ["d'amelie", [amelie]],
            ["a l'homme", [laughs]],
            ['a l homme', [laughs]],
            ['a lhomme', [laughs]],
            ['A LHOMME', [laughs]],
            ['spiderman', ['Spider-Man']],
            ['spider man', ['Spider-Man']],
            ['homme', [laughs, 'Homme de fer']],
            ['   ', []],
            // The name that starts with it before the one that only holds it.
            ['mission impossible', [reckoning, almost]],
            ['le roi lion', ['FR - Le Roi lion (1994)', robbers]],
            // Two letters start a name; a word typed halfway in the middle of
            // a title is still found, last.
            ['up', ['FR - Up (2009)']],
            ["a l'ho", [laughs, 'Retour à l’Hôtel']],
            // A letter alone is a word of the title, not the start of any;
            // after a real word, still being typed, it may start one.
            ['a&e', ['FR - A&E']],
            ['reckoning m', [reckoning]],
            // « ʼ » is a letter too: pasted before a word, it stays on it.
            ['ʼÉté', ['FR - ʼÉté indien']],
        ];
        for (const [term, titles] of terms) {
            const found = namesOf(await searchTitles(list, term));
            expect([term, found]).toEqual([term, titles]);
        }
        // The same from titles not folded yet, the page never idle.
        Object.assign(globalThis, { requestIdleCallback: jest.fn() });
        const unfolded = [...list];
        for (const [term, titles] of terms) {
            const found = namesOf(await searchTitles(unfolded, term));
            expect([term, found]).toEqual([term, titles]);
        }
    });

    it('loses nothing the rule of before found, the term as one block', async () => {
        // Always the same draws: a red one can be read again.
        let seed = 20261222;
        const draw = (count: number) => {
            seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
            return (seed >>> 8) % count;
        };
        const oneOf = (all: readonly string[]) => all[draw(all.length)];
        const words =
            "Été L’ami d'Or Cœur Spider-Man MISSION Impossible Roi lion à Les Île A&E 1999 ᴴᴰ Up".split(
                ' '
            );
        const signs = [' ', ' ', ' ', ' - ', ' : ', ', ', '-', '’', '\u2011'];
        const names = Array.from({ length: 300 }, () => {
            let name = oneOf(words);
            for (let more = draw(5); more > 0; more -= 1)
                name += oneOf(signs) + oneOf(words);
            return name;
        });
        // « é » in two characters, « Σ » at the end of a word.
        names.push('FR - Ame\u0301lie Nothomb', 'L’ΟΔΥΣΣΕΑΣ ΟΔΥΣ');
        const list = named(names);
        const unfolded = named(names);
        // A slow phone: the list takes more than one slice to fold.
        let clock = 0;
        const slow = jest
            .spyOn(performance, 'now')
            .mockImplementation(() => (clock += 50));
        await searchTitles(list, names[0]);
        // The page is never idle, its list never folded ahead.
        Object.assign(globalThis, { requestIdleCallback: jest.fn() });
        const first = await searchTitles(unfolded, names[0]);
        expect(namesOf(first)).toContain(names[0]);
        slow.mockRestore();

        let met = 0;
        let twoForms = 0;
        for (let round = 0; round < 1500; round += 1) {
            // What is copied of a title, or left of one being typed.
            const name = oneOf(names);
            const from = draw(name.length);
            const term = name.slice(from, from + 3 + draw(14));
            if (term.replace(/[^\p{L}\p{N}]/gu, '').length < 3) continue;
            const matches = createSearchTitleMatcher(term);
            // In no title: the next term is looked for in the whole list.
            await searchTitles(list, 'zqzq');
            const answer = namesOf(await searchTitles(list, term));
            const found = new Set(answer);
            const lost = names.filter(
                (title) => matches(title) && !found.has(title)
            );
            if (lost.length > 0) {
                expect({ term, lost }).toEqual({ term, lost: [] });
            }
            // The same answer, in the same order, from titles not folded yet,
            // and, one term in ten, typed letter by letter.
            for (
                let typed = 2;
                round % 10 === 0 && typed < term.length;
                typed++
            )
                await searchTitles(unfolded, term.slice(0, typed));
            const later = namesOf(await searchTitles(unfolded, term));
            expect([term, later]).toEqual([term, answer]);
            met += 1;
            const { spaced, glued } = searchTextForms(term);
            twoForms += spaced !== glued ? 1 : 0;
        }
        // The draws say something: most terms are read, many have two forms.
        expect(met).toBeGreaterThan(750);
        expect(twoForms).toBeGreaterThan(75);
    });

    // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: the page searches at each letter. Read
    // whole each time, 153,983 titles would hold the typing.
    it('the next letter reads only the titles that held the word before it', async () => {
        const names = Array.from({ length: 1000 }, (_, at) => `Film ${at}`);
        const list = named([
            ...names,
            'Dune',
            'Le duo',
            'FR - Dune II',
            'Dunkerque',
        ]);
        const reads = jest.spyOn(String.prototype, 'includes');
        const readFor = async (term: string) => {
            reads.mockClear();
            const found = namesOf(await searchTitles(list, term));
            return { found, whole: reads.mock.calls.length > 1000 };
        };
        const found = expect.arrayContaining([
            'FR - Dune II',
            'Dune',
            'Dunkerque',
        ]);
        expect((await readFor('du')).whole).toBe(true);
        expect(await readFor('dun')).toEqual({ found, whole: false });
        expect(await readFor('dune i')).toEqual({
            found: ['FR - Dune II'],
            whole: false,
        });
        // Letters taken back, then another word: the whole list again.
        expect(await readFor('dun')).toEqual({ found, whole: true });
        expect(await readFor('duo')).toEqual({
            found: ['Le duo'],
            whole: true,
        });
    });

    it('a search stops where the next letter finds it', async () => {
        const list = named(
            Array.from({ length: 2000 }, (_, at) => `Film ${at}`)
        );
        // Each look at the clock says the turn is over.
        let clock = 0;
        jest.spyOn(performance, 'now').mockImplementation(() => (clock += 50));
        const letter = new AbortController();
        setTimeout(() => letter.abort());
        await expect(
            searchTitles(list, 'film', new SearchTurn(letter.signal))
        ).rejects.toMatchObject({ name: 'AbortError' });
        // What it had not read is not taken for read: « 19 », anywhere.
        expect(await searchTitles(list, 'film 19')).toHaveLength(139);

        // Nor is what two letters find, thousands of titles, ranked in one go.
        await expect(
            rankTwoLetters(list, 'fi', new SearchTurn(letter.signal))
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(await rankTwoLetters(list, 'fi')).toEqual(list);

        // Short turns, each a task of the browser where it has them: from the
        // fifth in a row on, a timer waits 4 ms.
        const postTask = jest.fn((run: () => void) => setTimeout(run));
        Object.assign(globalThis, { scheduler: { postTask } });
        jest.spyOn(performance, 'now').mockImplementation(() => (clock += 5));
        expect(await searchTitles([...list], 'film')).toHaveLength(2000);
        expect(postTask.mock.calls.length).toBeGreaterThan(6);
    });

    it('never meets a glued term by the spaced form of a title', async () => {
        const list = named(['Lami-E', 'L’ami est là', 'Mon ami']);
        expect(namesOf(await searchTitles(list, 'l’ami e'))).toEqual([
            'L’ami est là',
        ]);
    });

    it('reads the name, else the title, else the name of the stream', async () => {
        const list: XtreamCachedContentItem[] = [
            { name: 'Dune' },
            { name: '', title: 'Dune II' },
            { stream_display_name: 'Dune HD' },
            { title: 'Autre' },
            {},
        ];
        expect(await searchTitles(list, 'dune')).toEqual(list.slice(0, 3));
        expect(await searchTitles(list, ' - ')).toEqual([]);
        expect(await searchTitles([], 'dune')).toEqual([]);
    });

    // A row replaced by the same title with more told about it: the list is
    // another array, its titles are not another text.
    it('a list goes on from what was folded of the one it replaces', async () => {
        const idle: ((deadline: { timeRemaining(): number }) => void)[] = [];
        Object.assign(globalThis, {
            requestIdleCallback: (run: (typeof idle)[0]) => idle.push(run),
        });
        const run = (ms: number) => idle.shift()?.({ timeRemaining: () => ms });
        let reads = 0;
        const list = Array.from({ length: 500 }, (_, at) => ({
            get name() {
                reads += 1;
                return `Film ${at}`;
            },
        }));

        // Not begun: the waiting list gives its place.
        prepareTitles(list);
        const second = [...list];
        followTitles(list, second);
        // 5-TEL-1RE-RECHERCHE-PLIE-TOUS-LES-NOMS-F7: searched by then, it
        // gives its answer without being folded; its turn still comes.
        const folds = jest.spyOn(String.prototype, 'trim');
        expect(namesOf(await searchTitles(second, '499'))).toEqual([
            'Film 499',
        ]);
        expect(folds.mock.calls.length).toBeLessThan(20);
        folds.mockRestore();
        // The one it folded stays so: the last is not read again.
        reads = 1;
        run(0);
        expect(reads).toBe(201);

        // Begun: the other goes on from there.
        const third = [...second];
        followTitles(second, third);
        run(50);
        expect(reads).toBe(500);
        expect(idle).toHaveLength(0);

        // Done: asked again, nothing is left to fold, and a search finds the
        // new list's rows.
        const last: XtreamCachedContentItem[] = [...third];
        last[499] = { name: 'Film 499' };
        followTitles(third, last);
        prepareTitles(last);
        expect(idle).toHaveLength(0);
        const found = await searchTitles(last, 'film 499');
        expect(found).toHaveLength(1);
        expect(found[0]).toBe(last[499]);
        expect(reads).toBe(500);
    });
});

// 5-TEL-RECHERCHE-REPLIE-TOUT-F8 — every title was folded again at every
// search. The lock of the cause: a title is read once for as long as its
// list is kept, a sheet opened in between included.
describe('PwaXtreamDataSource, each title folded once', () => {
    let dataSource: PwaXtreamDataSource;
    let cache: Map<string, XtreamContentItem[]>;
    let reads: number;

    /** Each read of a listed title, counted from here on. */
    const countReads = (type: string) => {
        for (const row of cache.get(`p-${type}-content`) ?? []) {
            const name = row.name;
            Object.defineProperty(row, 'name', {
                configurable: true,
                enumerable: true,
                get: () => {
                    reads += 1;
                    return name;
                },
            });
        }
    };

    beforeEach(async () => {
        reads = 0;
        const getStreams = async (_: XtreamCredentials, type: string) =>
            [1, 2, 3].map((id) => ({
                ...(type === 'series' ? { series_id: id } : { stream_id: id }),
                name: `Été ${type} ${id}`,
            }));
        const playlists = {
            getPlaylistById: () => of(undefined),
            transformPlaylistMeta: () => of(null),
        };
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                { provide: XtreamApiService, useValue: { getStreams } },
                { provide: PlaylistsService, useValue: playlists },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: signal(true) },
                },
            ],
        });
        dataSource = TestBed.inject(PwaXtreamDataSource);
        cache = (dataSource as unknown as { contentCache: typeof cache })
            .contentCache;
        for (const type of ['live', 'movie', 'series'] as const) {
            await dataSource.getContent(
                'p',
                {
                    serverUrl: 'http://localhost:3211',
                    username: 'demo',
                    password: 'secret',
                },
                type
            );
            countReads(type);
        }
    });

    afterEach(() => {
        jest.restoreAllMocks();
        delete (globalThis as { requestIdleCallback?: unknown })
            .requestIdleCallback;
    });

    it('a second search folds no title again', async () => {
        expect(
            await dataSource.searchContent('p', 'ete movie', ['movie'])
        ).toHaveLength(3);
        reads = 0;
        const found = await dataSource.searchContent('p', 'movie 2', ['movie']);
        // The one found alone, for the language label before its name.
        expect(reads).toBe(1);
        expect(found).toHaveLength(1);
        expect(found[0]).toBe(cache.get('p-movie-content')?.[1]);

        // Nor do the titles he waits for (4.47), looked for one after the
        // other in lists nobody folds ahead: each title is read once for all.
        Object.assign(globalThis, { requestIdleCallback: jest.fn() });
        type Lent = Parameters<typeof keptListsReader>;
        const kept = keptListsReader(
            dataSource as unknown as Lent[0],
            {} as Lent[1],
            jest.fn()
        );
        reads = 0;
        const arrived = await kept.search(
            { playlistId: 'p', types: ['series'] },
            ['Alien', 'Dune', 'Solaris'].map((term) => ({
                term,
                types: ['series'],
                excludeHidden: false,
            }))
        );
        expect([...arrived.values()]).toEqual([[], [], []]);
        expect(reads).toBe(3);
    });

    // Idea 115: « Une faute de frappe ne cache plus le film ».
    it('nor does a mistyped one, which gives the nearest titles to the page that asks for them', async () => {
        const near = async (term: string) =>
            (
                await dataSource.searchContent(
                    'p',
                    term,
                    ['movie'],
                    false,
                    true
                )
            ).map(({ name, nearMatch }) => [name, nearMatch]);
        expect(await near('movie 2')).toEqual([['Été movie 2', undefined]]);

        reads = 0;
        // What waits goes in before the typos are counted.
        const waiting = jest.fn();
        setTimeout(waiting);
        expect(await near('moive 2')).toEqual([['Été movie 2', true]]);
        expect(waiting).toHaveBeenCalled();
        // The three it counted the typos of, then the one given.
        expect(reads).toBe(4);
        expect(
            await dataSource.searchContent('p', 'moive 2', ['movie'])
        ).toEqual([]);

        // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: the next letter is there, the
        // typos of this one are not counted.
        const letter = new AbortController();
        const askTyped = ({ signal }: AbortController) =>
            dataSource.searchContent(
                'p',
                'moive 2',
                ['movie'],
                false,
                true,
                signal
            );
        const ask = askTyped(letter);
        letter.abort();
        reads = 0;
        await expect(ask).rejects.toMatchObject({ name: 'AbortError' });
        expect(reads).toBe(0);

        // No title is read before the image of the letter just typed. A
        // hidden page draws none, and is answered all the same.
        const images: FrameRequestCallback[] = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) =>
            images.push(draw)
        );
        const typed = askTyped(new AbortController());
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect([images.length, reads]).toEqual([1, 0]);
        images[0](0);
        expect(await typed).toHaveLength(1);
        expect(reads).toBe(4);
        expect(await askTyped(new AbortController())).toHaveLength(1);
    });

    it('nor does a search after a sheet told more about a title', async () => {
        await dataSource.searchContent('p', 'ete', ['movie', 'series']);
        const movies = cache.get('p-movie-content');
        const series = cache.get('p-series-content');
        const patch = { tmdbId: 100, backdropUrl: 'https://e.com/b.png' };
        await dataSource.setContentMetadataIfMissing(
            { id: 2, type: 'movie' },
            'p',
            patch
        );

        // The store holds the old list: it is replaced, never changed.
        const enriched = cache.get('p-movie-content');
        expect(enriched).not.toBe(movies);
        expect(movies?.[1].tmdb_id).toBeUndefined();
        expect(enriched?.[1].tmdb_id).toBe(100);
        expect(cache.get('p-series-content')).toBe(series);

        reads = 0;
        const [found] = await dataSource.searchContent('p', 'movie 2', [
            'movie',
        ]);
        expect(found).toBe(enriched?.[1]);
        expect(reads).toBe(0);

        // The same sheet again tells nothing new: the list stays.
        await dataSource.setContentMetadataIfMissing(
            { id: 2, type: 'movie' },
            'p',
            patch
        );
        expect(cache.get('p-movie-content')).toBe(enriched);
    });

    it('the three lists are folded ahead, the page idle, before a search', async () => {
        const idle: ((deadline: unknown) => void)[] = [];
        Object.assign(globalThis, {
            requestIdleCallback: (run: (typeof idle)[0]) => idle.push(run),
        });
        dataSource.prepareSearch('p');
        await new Promise((done) => setTimeout(done));
        expect(idle).toHaveLength(1);
        expect(reads).toBe(0);
        idle[0]({ timeRemaining: () => 50 });
        expect(reads).toBe(9);

        reads = 0;
        const found = await dataSource.searchContent('p', 'ete', [
            'live',
            'movie',
            'series',
        ]);
        // Each one found, for its label alone: folded again, twice.
        expect(reads).toBe(9);
        expect(found.map(({ type }) => type)).toEqual([
            ...Array(3).fill('live'),
            ...Array(3).fill('movie'),
            ...Array(3).fill('series'),
        ]);
    });
});
