import { PC_CATALOG_FRENCH } from '@iptvnator/shared/interfaces';
import {
    foreignHiddenInBase,
    foreignHiddenInPcList,
    type ForeignHiddenDbRow,
    type ForeignHiddenPcRow,
} from './foreign-hidden-categories';

// 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »): what « ⊘ N d’une autre langue »
// counts — of another language, neither hidden nor shown by hand.
describe('foreign-hidden-categories (4-3)', () => {
    describe('foreignHiddenInBase (the PC)', () => {
        const rows: ForeignHiddenDbRow[] = [
            { xtream_id: 201, name: 'FR | Info', hidden: false },
            { xtream_id: 202, name: 'DE | Sport', hidden: false },
            { xtream_id: 203, name: 'IT | Cinema', hidden: false },
            { xtream_id: 204, name: 'PL | Kino', hidden: true },
            { xtream_id: 205, name: 'EN | Action', hidden: false },
            { xtream_id: 206, name: 'Nouveautés', hidden: false },
            { xtream_id: 207, name: null, hidden: false },
        ];

        it('counts those of another language the option alone keeps off', () => {
            // DE and EN: IT is shown by hand, PL hidden by hand, FR, the
            // unprefixed and the unnamed are not of another language.
            expect(foreignHiddenInBase(rows, new Set([203]))).toBe(2);
        });

        it('counts each of them while none is shown by hand', () => {
            expect(foreignHiddenInBase(rows, new Set())).toBe(3);
        });

        it('is 0 when every one is shown or hidden by hand', () => {
            expect(foreignHiddenInBase(rows, new Set([202, 203, 205]))).toBe(0);
            expect(foreignHiddenInBase([], new Set())).toBe(0);
        });

        it('reads a stored 1 as hidden, as the categories dialog does', () => {
            const stored = [
                { xtream_id: 202, name: 'DE | Sport', hidden: 1 },
            ] as unknown as ForeignHiddenDbRow[];
            expect(foreignHiddenInBase(stored, new Set())).toBe(0);
        });
    });

    describe('foreignHiddenInPcList (a phone its PC feeds)', () => {
        const list: ForeignHiddenPcRow[] = [
            { xtreamId: 201, name: 'FR | Info', hidden: false },
            {
                xtreamId: 202,
                name: 'DE | Sport',
                hidden: false,
                fr: PC_CATALOG_FRENCH.hidden,
            },
            {
                xtreamId: 203,
                name: 'IT | Cinema',
                hidden: false,
                fr: PC_CATALOG_FRENCH.kept,
            },
            { xtreamId: 204, name: 'PL | Kino', hidden: true },
            { xtreamId: 205, name: 'EN | Action', hidden: false },
        ];

        it('counts the PC’s categories of another language it did not keep', () => {
            // DE and EN; IT kept by hand on the PC, PL hidden by hand.
            expect(foreignHiddenInPcList(list)).toBe(2);
        });

        it('is 0 for a list of kept languages only', () => {
            expect(foreignHiddenInPcList([list[0]])).toBe(0);
            expect(foreignHiddenInPcList([])).toBe(0);
        });
    });
});
