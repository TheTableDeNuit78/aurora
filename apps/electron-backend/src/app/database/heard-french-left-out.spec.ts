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
