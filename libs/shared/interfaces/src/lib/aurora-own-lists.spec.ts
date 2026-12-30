import * as syncEntry from '../aurora-sync';
import * as barrel from '../index';
import { mergeAuroraOwnList, type AuroraOwnListName } from './aurora-own-lists';

/**
 * DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (Hugo, 29 Dec 2026 at 20:32):
 * a title hidden or shown again, a version chosen, a search waited for or
 * stopped on one of his devices is so on the others.
 */
type Entries = readonly unknown[];

/** `kept`: null when `mine` says it all already. */
function merge(name: AuroraOwnListName, mine: Entries, theirs: Entries) {
    const { text, more } = mergeAuroraOwnList(
        name,
        JSON.stringify(mine),
        JSON.stringify(theirs)
    );
    return { kept: text === null ? null : JSON.parse(text), more };
}

const TF1 = 'FR - TF1';
const hidden = (name: string, at?: number, type = 'live') =>
    at === undefined ? { type, name } : { type, name, at };
const shown = (name: string, at: number, off = 'live') => ({ off, name, at });
const waits = (term: string, since: number, more = {}) => ({
    term,
    playlistId: 'acc-1',
    types: ['movie'],
    excludeHidden: true,
    since,
    ...more,
});
const stopped = (gone: string, at: number) => ({
    gone,
    playlistId: 'acc-1',
    at,
});

describe('aurora-own-lists', () => {
    it('is in the sync entry, never in the main one, which the launch reads', () => {
        expect(typeof syncEntry.mergeAuroraOwnList).toBe('function');
        expect('mergeAuroraOwnList' in barrel).toBe(false);
        expect(barrel.AURORA_OWN_LISTS_EVENT).toBe('aurora-own-lists-changed');
    });

    it('a channel hidden, then shown again on his PC is so on a phone that had an empty list', () => {
        const pc = [hidden(TF1, 10)];
        expect(merge('hiddenTitles', [], pc)).toEqual({
            kept: pc,
            more: false,
        });
        expect(merge('hiddenTitles', pc, [shown(TF1, 20)])).toEqual({
            kept: [shown(TF1, 20)],
            more: false,
        });
        // Hidden again on the phone since: the PC has to learn it.
        expect(
            merge('hiddenTitles', [hidden(TF1, 30)], [shown(TF1, 20)])
        ).toEqual({ kept: null, more: true });
    });

    it('compares names as the app does, each type apart; at the same time, hidden wins', () => {
        expect(
            merge(
                'hiddenTitles',
                [hidden('Amélie', 10, 'vod'), hidden('Amélie', 10, 'series')],
                [shown(' AMELIE ', 20, 'vod')]
            ).kept
        ).toEqual([
            hidden('Amélie', 10, 'series'),
            shown(' AMELIE ', 20, 'vod'),
        ]);
        expect(
            merge('hiddenTitles', [shown(TF1, 10)], [hidden(TF1, 10)]).kept
        ).toEqual([hidden(TF1, 10)]);
        expect(
            merge('hiddenTitles', [hidden(TF1, 10)], [shown(TF1, 10)]).kept
        ).toBeNull();
    });

    it('two lists of an app from before keep all that either holds; an undated entry loses to any dated gesture', () => {
        expect(
            merge('hiddenTitles', [hidden('A')], [hidden('B'), hidden('a')])
        ).toEqual({ kept: [hidden('A'), hidden('B')], more: false });
        expect(merge('hiddenTitles', [hidden(TF1)], [shown(TF1, 5)])).toEqual({
            kept: [shown(TF1, 5)],
            more: false,
        });
        expect(merge('hiddenTitles', [shown(TF1, 5)], [hidden(TF1)])).toEqual({
            kept: null,
            more: true,
        });
    });

    it('the version chosen last for a channel wins, its date beside a pair an app from before reads', () => {
        const chose = (name: string, at: number) => [
            ['fr|tf1', name],
            { channel: 'fr|tf1', at },
        ];
        expect(
            merge('liveVersions', chose('tf1 hd', 10), chose('tf1 4k', 20))
        ).toEqual({ kept: chose('tf1 4k', 20), more: false });
        expect(
            merge('liveVersions', chose('tf1 hd', 30), chose('tf1 4k', 20))
        ).toEqual({ kept: null, more: true });
        const undated = [['fr|tf1', 'tf1 fhd']];
        expect(
            merge('liveVersions', undated, chose('tf1 4k', 20)).kept
        ).toEqual(chose('tf1 4k', 20));
        // Neither says when: each keeps its own, and nobody answers.
        expect(merge('liveVersions', undated, [['fr|tf1', 'tf1 hd']])).toEqual({
            kept: null,
            more: false,
        });
    });

    it('a search waits, or no longer does, on every device, the latest first', () => {
        expect(
            merge(
                'waitedSearches',
                [waits('dune', 10)],
                [waits('orbite', 20), stopped('DUNE', 15)]
            )
        ).toEqual({
            kept: [waits('orbite', 20), stopped('DUNE', 15)],
            more: false,
        });
        expect(
            merge('waitedSearches', [stopped('dune', 15)], [waits('dune', 30)])
                .kept
        ).toEqual([waits('dune', 30)]);
    });

    it('an arrival is the one found first, and seen on a device it is seen on all', () => {
        const arrived = (at: number, seen: boolean) =>
            waits('dune', 10, {
                arrived: { at, title: 'Dune', count: 1 },
                seen,
            });
        const phone = [arrived(50, false)];
        const pc = [arrived(40, true)];
        expect(merge('waitedSearches', phone, pc)).toEqual({
            kept: pc,
            more: false,
        });
        expect(merge('waitedSearches', pc, phone)).toEqual({
            kept: null,
            more: true,
        });
        expect(
            merge('waitedSearches', [arrived(40, false)], [arrived(50, true)])
                .kept
        ).toEqual(pc);
        // Not found there yet: nothing to take, something to tell.
        expect(merge('waitedSearches', phone, [waits('dune', 10)])).toEqual({
            kept: null,
            more: true,
        });
    });

    it('two devices end with the same list, and stop answering each other', () => {
        let mine = JSON.stringify([hidden('A', 10), shown('B', 30)]);
        let theirs = JSON.stringify([hidden('B', 20), hidden('C', 40)]);
        let turns = 0;
        for (let more = true; more && turns < 6; turns++) {
            const answer = mergeAuroraOwnList('hiddenTitles', mine, theirs);
            [mine, theirs] = [theirs, answer.text ?? mine];
            more = answer.more;
        }
        expect(turns).toBe(2);
        expect(mine).toBe(theirs);
        expect(JSON.parse(mine)).toEqual([
            hidden('A', 10),
            hidden('C', 40),
            shown('B', 30),
        ]);
    });

    it('a full list drops its oldest entry, and never leaves again', () => {
        const full = Array.from({ length: 5000 }, (_, i) =>
            hidden(`Film ${i + 1}`, i + 1, 'vod')
        );
        const { kept, more } = merge('hiddenTitles', full, [
            hidden('Last', 9999, 'vod'),
        ]);
        expect(kept).toHaveLength(5000);
        expect(kept[0].name).toBe('Film 2');
        expect(kept[4999].name).toBe('Last');
        expect(more).toBe(false);
    });

    it('skips what it does not know, and a text that is no list', () => {
        const unknown = [
            null,
            'x',
            hidden('RTL', 5, 'radio'),
            hidden('  ', 5),
            { off: 'live', name: TF1 },
        ];
        expect(merge('hiddenTitles', [], unknown)).toEqual({
            kept: null,
            more: false,
        });
        for (const broken of ['{nope', '7', '{"a":1}'])
            expect(mergeAuroraOwnList('hiddenTitles', '[]', broken)).toEqual({
                text: null,
                more: false,
            });
    });
});
