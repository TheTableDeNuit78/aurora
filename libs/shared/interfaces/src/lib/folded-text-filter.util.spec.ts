import {
    buildFoldedTextIndex,
    createFoldedTextFilter,
    rowsHoldingFoldedTerm,
} from './folded-text-filter.util';

type IdleCallback = (deadline: { timeRemaining(): number }) => void;

/** A fake `requestIdleCallback`: each call waits in `idle` until run. */
const fakeIdle = () => {
    const idle: IdleCallback[] = [];
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (
        callback: IdleCallback
    ) => idle.push(callback);
    /**
     * Runs the oldest waiting call with `ms` of idle time all along: 0 is a
     * call fired by its timeout, which still folds one slice.
     */
    const run = (ms: number) => {
        idle.shift()?.({ timeRemaining: () => ms });
    };
    return { idle, run };
};

afterEach(() => {
    delete (globalThis as { requestIdleCallback?: unknown })
        .requestIdleCallback;
});

const rows = (count: number, at: (row: number) => string) =>
    Array.from({ length: count }, (_, row) => at(row));

// 3R-FILTRES-PLI-LENTEUR-F5 — the rows folded once, end to end.
describe('rowsHoldingFoldedTerm', () => {
    // Built in each test, never at collection: a call outside a test is
    // one Stryker counts for no test (appels-au-chargement.cjs, C441 A).
    let index: ReturnType<typeof buildFoldedTextIndex>;
    beforeEach(() => {
        index = buildFoldedTextIndex([
            'Amélie',
            'L’Été meurtrier',
            'Dune',
            'ab',
            'cd',
            'été été',
        ]);
    });

    it('gives the rows holding the term, in order, each once', () => {
        expect(rowsHoldingFoldedTerm(index, 'ete')).toEqual([1, 5]);
        expect(rowsHoldingFoldedTerm(index, 'amelie')).toEqual([0]);
        expect(rowsHoldingFoldedTerm(index, 'zzz')).toEqual([]);
    });

    it('never finds a term across two rows', () => {
        expect(rowsHoldingFoldedTerm(index, 'bc')).toEqual([]);
        expect(rowsHoldingFoldedTerm(index, 'duneab')).toEqual([]);
    });

    it('drops a U+0000 from a row, so that no row bleeds into the next', () => {
        const withNul = buildFoldedTextIndex(['a\u0000b', 'c']);
        expect(rowsHoldingFoldedTerm(withNul, 'ab')).toEqual([0]);
        expect(rowsHoldingFoldedTerm(withNul, 'bc')).toEqual([]);
    });

    it('finds the last row and an empty row list', () => {
        expect(rowsHoldingFoldedTerm(index, 'ete ete')).toEqual([5]);
        expect(rowsHoldingFoldedTerm(buildFoldedTextIndex([]), 'a')).toEqual(
            []
        );
    });
});

describe('createFoldedTextFilter', () => {
    it('finds a title typed without accents or apostrophe; blank keeps the list', () => {
        const filter = createFoldedTextFilter<string>((title) => title);
        const list = ['Amélie', 'L’Été meurtrier', 'Dune'];
        expect(filter(list, ' amelie ')).toEqual(['Amélie']);
        expect(filter(list, "l'ete")).toEqual(['L’Été meurtrier']);
        expect(filter(list, '   ')).toBe(list);
        const empty: string[] = [];
        expect(filter(empty, 'a')).toBe(empty);
    });

    // The lock of the cause: a list's rows are read and folded once, not at
    // each letter (folding every title at every letter: 83.9 ms a letter on
    // Hugo's films against 14.7 for IPTVnator, banc-liste-1334).
    it('reads each row once, however many letters are typed', () => {
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf);
        const list = rows(1000, (row) => `Titre ${row}`);
        filter(list, 't');
        filter(list, 'ti');
        filter(list, 'titre 99');
        expect(filter(list, 'titre 999')).toEqual(['Titre 999']);
        expect(textOf).toHaveBeenCalledTimes(1000);

        // Another list (another array) is folded on its own.
        const other = [...list];
        expect(filter(other, 'titre 5')).toHaveLength(111);
        expect(textOf).toHaveBeenCalledTimes(2000);
    });

    it('without requestIdleCallback, prepare does nothing: the first letter folds', () => {
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf);
        const list = rows(10, (row) => `Film ${row}`);
        filter.prepare(list);
        expect(textOf).not.toHaveBeenCalled();
        expect(filter(list, 'film 3')).toEqual(['Film 3']);
    });

    it('prepare folds the list by slices while the page is idle', () => {
        const { idle, run } = fakeIdle();
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf);
        const list = rows(1200, (row) => `Série ${row}`);

        filter.prepare(list);
        filter.prepare(list);
        expect(idle).toHaveLength(1);
        expect(textOf).not.toHaveBeenCalled();

        // No time left: one slice, the rest waits for the next idle.
        run(0);
        expect(textOf).toHaveBeenCalledTimes(512);
        expect(idle).toHaveLength(1);

        run(1000);
        expect(textOf).toHaveBeenCalledTimes(1200);
        expect(idle).toHaveLength(0);

        // Folded already: the letters read no row again.
        expect(filter(list, 'serie 1199')).toEqual(['Série 1199']);
        expect(textOf).toHaveBeenCalledTimes(1200);
        filter.prepare(list);
        expect(idle).toHaveLength(0);
    });

    it('a letter typed mid-way finishes the folding: the same rows as without prepare', () => {
        const { run } = fakeIdle();
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf);
        const plain = createFoldedTextFilter<string>((title) => title);
        const list = rows(1200, (row) =>
            row % 7 ? `Film ${row}` : `Été ${row}`
        );

        filter.prepare(list);
        run(0);
        expect(textOf).toHaveBeenCalledTimes(512);
        expect(filter(list, 'ete')).toEqual(plain(list, 'ete'));
        expect(textOf).toHaveBeenCalledTimes(1200);
        run(1000);
        expect(textOf).toHaveBeenCalledTimes(1200);
    });

    it('reads a list given by a function only once idle, and keeps the last two asked', () => {
        const { run } = fakeIdle();
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf);
        const first = rows(3, (row) => `A ${row}`);
        const second = rows(4, (row) => `B ${row}`);
        const third = rows(5, (row) => `C ${row}`);
        const readThird = jest.fn(() => third);

        filter.prepare(first);
        filter.prepare(second);
        filter.prepare(readThird);
        expect(readThird).not.toHaveBeenCalled();

        run(1000);
        // « first » was dropped for the two asked after it.
        expect(readThird).toHaveBeenCalled();
        expect(textOf).toHaveBeenCalledTimes(4 + 5);
        expect(filter(third, 'c 4')).toEqual(['C 4']);
        expect(filter(second, 'b 0')).toEqual(['B 0']);
        expect(textOf).toHaveBeenCalledTimes(4 + 5);
        expect(filter(first, 'a 2')).toEqual(['A 2']);
        expect(textOf).toHaveBeenCalledTimes(4 + 5 + 3);
    });

    // 5-TEL-RECHERCHE-REPLIE-TOUT-F8 — the phone's search: its own fold, its
    // terms folded already, its three lists folded ahead.
    it('folds the rows and the term as told, and keeps as many lists waiting', () => {
        const { run } = fakeIdle();
        const textOf = jest.fn((title: string) => title);
        const filter = createFoldedTextFilter<string>(textOf, {
            fold: (text) => `<${text}>`,
            foldTerm: (term) => term,
            waiting: 3,
        });
        const lists = [['a', 'b'], ['c'], ['d']];
        lists.forEach((list) => filter.prepare(list));
        run(1000);
        expect(textOf).toHaveBeenCalledTimes(4);

        expect(filter(lists[0], '<b')).toEqual(['b']);
        expect(filter(lists[0], 'A')).toEqual([]);
        expect(textOf).toHaveBeenCalledTimes(4);

        // Without a fold of its own, a term is folded as the rows.
        const both = createFoldedTextFilter<string>((title) => title, {
            fold: (text) => text.replace('x', 'y'),
        });
        expect(both(['axe', 'bol'], 'ax')).toEqual(['axe']);
    });

    // A row replaced by the same title with more told about it: the list is
    // another array, its titles are not another text.
    it('follow gives a list what was folded of the one it replaces', () => {
        const { idle, run } = fakeIdle();
        const textOf = jest.fn(({ title }: { title: string }) => title);
        const filter = createFoldedTextFilter<{ title: string }>(textOf);
        const list = rows(1200, (row) => `Film ${row}`).map((title) => ({
            title,
        }));

        // Not begun: the waiting list gives its place.
        filter.prepare(list);
        const second = [...list];
        filter.follow(list, second);
        run(0);
        expect(textOf).toHaveBeenCalledTimes(512);

        // Begun: the other goes on from there.
        const third = [...second];
        filter.follow(second, third);
        run(1000);
        expect(textOf).toHaveBeenCalledTimes(1200);
        expect(idle).toHaveLength(0);

        // Done: a letter reads no row again, and finds the new list's rows.
        const last = [...third];
        last[1199] = { title: 'Film 1199' };
        filter.follow(third, last);
        const found = filter(last, 'film 1199');
        expect(found).toHaveLength(1);
        expect(found[0]).toBe(last[1199]);
        expect(textOf).toHaveBeenCalledTimes(1200);
    });
});
