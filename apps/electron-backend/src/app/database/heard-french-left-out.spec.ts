import { HeardFrenchLeftOut, heardTitleId } from './heard-french-left-out';

/**
 * C614 A: which titles one film hides, from the row of copies the listening
 * wrote — the sheet's « Sources » offer them. The real base is in
 * `operations/title-sources-hidden-copies.sqlite.spec.ts`.
 */
describe('HeardFrenchLeftOut.beside', () => {
    const account = 'synthetic-x';
    const id = (xtreamId: number) => heardTitleId(account, 'movie', xtreamId);
    const copies = new HeardFrenchLeftOut(null);
    copies.replace(
        account,
        JSON.stringify({
            // Hidden beside its French copy, 11.
            'movie:13': {
                n: 'NL - Heat (1995)',
                c: [[11, 'FR - Heat (1995)']],
            },
            // Hidden beside 13, the heard title of the same film before it.
            'movie:15': {
                n: 'AR - Heat (1995)',
                c: [],
                h: [[13, 'NL - Heat (1995)']],
            },
            // The same copy, but not hidden now (its own copy taken away).
            'movie:16': {
                n: 'DE - Heat (1995)',
                c: [[11, 'FR - Heat (1995)']],
            },
            // Another film.
            'movie:21': { n: 'NL - Ghosts', c: [[20, 'FR - Ghosts']] },
            // Two heard titles each the French copy of the other.
            'movie:31': { n: 'Polder', c: [[32, 'Polder HD']] },
            'movie:32': { n: 'Polder HD', c: [[31, 'Polder']] },
        })
    );
    const left = new Set([id(13), id(15), id(21), id(31), id(32)]);
    const film = (xtreamId: number, ...names: string[]) => ({
        xtreamId,
        names,
    });

    it('gives the titles the film hides, then the ones those hide', () => {
        expect(
            copies.beside(left, account, 'movie', film(11, 'FR - Heat (1995)'))
        ).toEqual([
            { xtreamId: 13, title: 'NL - Heat (1995)' },
            { xtreamId: 15, title: 'AR - Heat (1995)' },
        ]);
    });

    it('reads every name the film has in its categories', () => {
        expect(
            copies.beside(
                left,
                account,
                'movie',
                film(11, 'FR - Heat', 'FR - Heat (1995)')
            )
        ).toHaveLength(2);
    });

    it('never gives the film itself', () => {
        expect(
            copies.beside(left, account, 'movie', film(13, 'NL - Heat (1995)'))
        ).toEqual([{ xtreamId: 15, title: 'AR - Heat (1995)' }]);
        // Even when the chain comes back to it.
        expect(
            copies.beside(left, account, 'movie', film(31, 'Polder'))
        ).toEqual([{ xtreamId: 32, title: 'Polder HD' }]);
    });

    it('gives nothing for a number another film took since', () => {
        expect(
            copies.beside(left, account, 'movie', film(11, 'FR - Canal (2010)'))
        ).toEqual([]);
    });

    it('gives nothing of another account, kind, or with nothing hidden', () => {
        const heat = film(11, 'FR - Heat (1995)');
        expect(copies.beside(left, 'synthetic-y', 'movie', heat)).toEqual([]);
        expect(copies.beside(left, account, 'series', heat)).toEqual([]);
        expect(copies.beside(new Set(), account, 'movie', heat)).toEqual([]);
    });
});

/**
 * 5-FILTRE-FRANCAIS-REDEMANDE-A-CHAQUE-LECTURE-F1: when the base is asked
 * which copies are listed. That SQLite tells every write apart is in
 * `heard-french-left-out.sqlite.spec.ts`.
 */
describe('HeardFrenchLeftOut.now', () => {
    const account = 'synthetic-x';
    const id = heardTitleId(account, 'movie', 13);
    const heard = new Map([[id, 'NL - Heat (1995)']]);
    const row = JSON.stringify({
        'movie:13': { n: 'NL - Heat (1995)', c: [[11, 'FR - Heat (1995)']] },
    });

    function setUp() {
        const base = { own: 5, others: 2, inTransaction: false };
        const listed = jest.fn(() => [{ id: 11, title: 'FR - Heat (1995)' }]);
        const source = {
            prepare: (text: string) =>
                text.includes('total_changes()')
                    ? { get: () => ({ own: base.own, others: base.others }) }
                    : { all: listed },
            get inTransaction() {
                return base.inTransaction;
            },
        };
        const copies = new HeardFrenchLeftOut(
            source as unknown as ConstructorParameters<
                typeof HeardFrenchLeftOut
            >[0]
        );
        copies.replace(account, row);
        expect([...copies.now(heard)]).toEqual([id]);
        expect(listed).toHaveBeenCalledTimes(1);
        listed.mockClear();
        return { base, copies, listed };
    }

    it('keeps its answer while nobody writes to the base', () => {
        const { copies, listed } = setUp();
        expect([...copies.now(heard)]).toEqual([id]);
        expect([...copies.now(heard)]).toEqual([id]);
        expect(listed).not.toHaveBeenCalled();
    });

    it.each(['own', 'others'] as const)(
        'asks again after a write (%s)',
        (writer) => {
            const { base, copies, listed } = setUp();
            base[writer] += 1;
            listed.mockReturnValueOnce([]);
            expect([...copies.now(heard)]).toEqual([]);
            expect([...copies.now(heard)]).toEqual([]);
            expect(listed).toHaveBeenCalledTimes(1);
        }
    );

    it('asks again when what it was told changes, the base as it was', () => {
        const { copies, listed } = setUp();
        copies.replace(account, null);
        expect([...copies.now(heard)]).toEqual([]);
        copies.replace(account, row);
        expect([...copies.now(heard)]).toEqual([id]);
        copies.forget();
        expect([...copies.now(heard)]).toEqual([id]);
        expect(listed).toHaveBeenCalledTimes(2);
    });

    it('asks each time inside a transaction, which may be taken back', () => {
        const { base, copies, listed } = setUp();
        base.inTransaction = true;
        copies.now(heard);
        copies.now(heard);
        expect(listed).toHaveBeenCalledTimes(2);
    });
});
