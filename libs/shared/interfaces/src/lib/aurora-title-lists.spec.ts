import * as syncEntry from '../aurora-sync';
import * as barrel from '../index';
import {
    AURORA_LATER_LIST_ID as LATER,
    AURORA_LISTED_TITLES_CAP,
    AURORA_TITLE_LISTS_CAP,
    auroraListedTitleKey,
    auroraTitleListName,
    auroraTitleListsHoldMore,
    auroraTitleListsShown,
    auroraTitleListsText,
    dropAuroraTitleList,
    mergeAuroraTitleLists,
    nameAuroraTitleList,
    parseAuroraTitleLists,
    restoreAuroraTitleList,
    setAuroraListedTitle,
    type AuroraTitleList,
} from './aurora-title-lists';

/**
 * Idea 122 (Hugo, 22 Dec 2026): his own lists of films and series, the same on
 * each of his PCs whatever each one did apart.
 */
type Lists = readonly AuroraTitleList[];

const film = (id: string, account = 'compte') => ({
    account,
    type: 'movie' as const,
    id,
    name: `Film ${id}`,
    poster: `http://affiches/${id}.jpg`,
});
const serie = (id: string) => ({ ...film(id), type: 'series' as const });

/** One edit that must do something. */
function done(lists: AuroraTitleList[] | null): AuroraTitleList[] {
    if (!lists) throw new Error('nothing done');
    return lists;
}
const add = (lists: Lists, list: string, id: string, now: number) =>
    done(setAuroraListedTitle(lists, list, film(id), true, now));
const takeOff = (lists: Lists, list: string, id: string, now: number) =>
    done(setAuroraListedTitle(lists, list, film(id), false, now));
/** What he sees: each list's name, then its titles in order. */
const seen = (lists: Lists) =>
    auroraTitleListsShown(lists).map(({ id, name, titles }) =>
        [name || id, ...titles.map((title) => title.id)].join(' ')
    );

describe('aurora-title-lists', () => {
    it('is in the sync entry, never in the main one, which the launch reads', () => {
        expect(typeof syncEntry.mergeAuroraTitleLists).toBe('function');
        expect('mergeAuroraTitleLists' in barrel).toBe(false);
        expect(barrel.AURORA_TITLE_LISTS_STORAGE_KEY).toBe(
            'aurora-title-lists'
        );
        expect(barrel.AURORA_TITLE_LISTS_EVENT).toBe(
            'aurora-title-lists-changed'
        );
    });

    it('has « À voir plus tard » from the start, empty, and keeps nothing for it', () => {
        expect(seen([])).toEqual([LATER]);
        expect(auroraTitleListsText(auroraTitleListsShown([]))).toBe('[]');
    });

    it('puts a title in several lists, the latest first, and takes it off one', () => {
        let lists = add([], LATER, '1', 100);
        lists = done(
            nameAuroraTitleList(lists, 'potes', 'Avec les potes', 110)
        );
        lists = add(lists, 'potes', '1', 120);
        lists = add(lists, 'potes', '2', 130);
        expect(seen(lists)).toEqual(['later 1', 'Avec les potes 2 1']);

        // The same millisecond, then a clock behind: still the latest first.
        lists = add(lists, 'potes', '3', 130);
        lists = add(lists, 'potes', '10', 90);
        expect(seen(lists)[1]).toBe('Avec les potes 10 3 2 1');

        lists = takeOff(lists, 'potes', '1', 140);
        expect(seen(lists)).toEqual(['later 1', 'Avec les potes 10 3 2']);
    });

    it('tells a film from a series, and an account from another', () => {
        let lists = add([], LATER, '7', 1);
        lists = done(setAuroraListedTitle(lists, LATER, serie('7'), true, 2));
        lists = done(
            setAuroraListedTitle(lists, LATER, film('7', 'autre'), true, 3)
        );
        expect(
            auroraTitleListsShown(lists)[0].titles.map(auroraListedTitleKey)
        ).toEqual(['autre|movie|7', 'compte|series|7', 'compte|movie|7']);
    });

    it('does nothing for what is already so, or for a list he does not have', () => {
        const lists = add([], LATER, '1', 100);
        expect(setAuroraListedTitle(lists, LATER, film('1'), true, 200)).toBe(
            null
        );
        expect(setAuroraListedTitle(lists, LATER, film('2'), false, 200)).toBe(
            null
        );
        expect(setAuroraListedTitle(lists, 'x', film('1'), true, 200)).toBe(
            null
        );
        expect(dropAuroraTitleList(lists, 'x', 200)).toBe(null);
        expect(nameAuroraTitleList(lists, 'x', '  ', 200)).toBe(null);
        const gone = done(dropAuroraTitleList(lists, LATER, 200));
        expect(dropAuroraTitleList(gone, LATER, 300)).toBe(null);
        expect(nameAuroraTitleList(gone, LATER, 'Encore', 300)).toBe(null);
        expect(setAuroraListedTitle(gone, LATER, film('1'), true, 300)).toBe(
            null
        );
    });

    it('names a list on one line, 60 letters at most, and renames any', () => {
        expect(auroraTitleListName('  Avec \n les   potes ')).toBe(
            'Avec les potes'
        );
        expect(auroraTitleListName('🎬'.repeat(80))).toBe('🎬'.repeat(60));
        let lists = done(nameAuroraTitleList([], LATER, 'Ce soir', 5));
        expect(seen(lists)).toEqual(['Ce soir']);
        lists = done(nameAuroraTitleList(lists, LATER, 'Demain', 6));
        expect(seen(lists)).toEqual(['Demain']);
        expect(nameAuroraTitleList(lists, LATER, ' Demain ', 7)).toBe(null);
    });

    it('takes no more than 50 lists and 1,000 titles, and loses none', () => {
        let lists: AuroraTitleList[] = [];
        for (let n = 1; n < AURORA_TITLE_LISTS_CAP; n++)
            lists = done(nameAuroraTitleList(lists, `l${n}`, `L${n}`, n));
        expect(auroraTitleListsShown(lists)).toHaveLength(50);
        expect(nameAuroraTitleList(lists, 'one-more', 'Une', 99)).toBe(null);
        // Renaming one he has takes no room.
        expect(nameAuroraTitleList(lists, 'l1', 'Autre', 99)).not.toBe(null);

        const full: AuroraTitleList[] = [
            {
                id: 'l1',
                name: 'L1',
                made: 1,
                named: 1,
                titles: Array.from(
                    { length: AURORA_LISTED_TITLES_CAP },
                    (_unused, n) => ({ ...film(`${n + 1}`), at: n + 1 })
                ),
            },
        ];
        expect(setAuroraListedTitle(full, LATER, film('x'), true, 5000)).toBe(
            null
        );
        expect(
            setAuroraListedTitle(full, 'l1', film('1'), false, 5000)
        ).not.toBe(null);
        // Two PCs, each under the limit: what they hold together all stays.
        const both = mergeAuroraTitleLists(full, add([], LATER, 'x', 5));
        expect(seen(both)[0]).toBe('later x');
        expect(auroraTitleListsShown(both)[1].titles).toHaveLength(1000);
    });

    it('reads any text: what is wrong in it is left out, the rest stays', () => {
        expect(parseAuroraTitleLists(null)).toEqual([]);
        expect(parseAuroraTitleLists('{')).toEqual([]);
        expect(parseAuroraTitleLists('{"id":"a"}')).toEqual([]);
        const good = { ...film('1'), at: 3 };
        const list = { id: 'a', name: 'A', made: 1, named: 1 };
        const kept = parseAuroraTitleLists(
            JSON.stringify([
                null,
                3,
                { ...list, id: '' },
                { ...list, id: 'nameless', name: ' ' },
                { ...list, id: 'b', made: 'hier' },
                {
                    ...list,
                    titles: [
                        good,
                        null,
                        { ...good, id: 2 },
                        { ...good, id: '3', type: 'live' },
                        { ...good, id: '4', at: -1 },
                        { ...good, id: '5', account: '' },
                    ],
                },
                { ...list, id: 'c', titles: 'rien' },
            ])
        );
        expect(kept).toEqual([
            { ...list, titles: [good] },
            { ...list, id: 'c', titles: [] },
        ]);
        // Read again from its own text, the same.
        expect(parseAuroraTitleLists(auroraTitleListsText(kept))).toEqual(kept);
    });

    describe('two PCs', () => {
        const start = add(
            done(nameAuroraTitleList([], 'potes', 'Avec les potes', 10)),
            'potes',
            '1',
            20
        );
        const both = (mine: Lists, theirs: Lists) => {
            const merged = mergeAuroraTitleLists(mine, theirs);
            // The same text whoever merges.
            expect(
                auroraTitleListsText(mergeAuroraTitleLists(theirs, mine))
            ).toBe(auroraTitleListsText(merged));
            return merged;
        };

        it('keep the titles added on each', () => {
            expect(
                seen(
                    both(
                        add(start, 'potes', '2', 30),
                        add(start, 'potes', '3', 40)
                    )
                )
            ).toEqual(['later', 'Avec les potes 3 2 1']);
        });

        it('the latest gesture on a title wins, on or off', () => {
            const off = takeOff(start, 'potes', '1', 30);
            expect(seen(both(start, off))).toEqual(['later', 'Avec les potes']);
            const again = add(off, 'potes', '1', 40);
            expect(seen(both(again, off))).toEqual([
                'later',
                'Avec les potes 1',
            ]);
        });

        it('at the same time, the title stays', () => {
            const on = add(start, 'potes', '2', 50);
            const off = [
                {
                    ...on[0],
                    titles: on[0].titles.map((title) =>
                        title.id === '2'
                            ? { ...title, off: true as const }
                            : title
                    ),
                },
            ];
            expect(seen(both(on, off))).toEqual([
                'later',
                'Avec les potes 2 1',
            ]);
        });

        it('a list deleted leaves both, unless a title joined it since', () => {
            const gone = done(dropAuroraTitleList(start, 'potes', 30));
            expect(seen(both(gone, start))).toEqual(['later']);
            // A title taken off since is none: the list stays deleted.
            expect(seen(both(gone, takeOff(start, 'potes', '1', 40)))).toEqual([
                'later',
            ]);
            const back = both(gone, add(start, 'potes', '2', 40));
            expect(seen(back)).toEqual(['later', 'Avec les potes 2']);
            // Brought back, it is his: it stays once that title leaves it.
            const emptied = takeOff(back, 'potes', '2', 50);
            expect(seen(emptied)).toEqual(['later', 'Avec les potes']);
            expect(seen(both(emptied, gone))).toEqual(seen(emptied));
        });

        it('the latest name wins', () => {
            const a = done(nameAuroraTitleList(start, 'potes', 'Potes', 30));
            const b = done(nameAuroraTitleList(start, 'potes', 'La bande', 40));
            expect(seen(both(a, b))[1]).toBe('La bande 1');
            // Two names at the same moment: the same one on both.
            both(b, done(nameAuroraTitleList(start, 'potes', 'Zoé', 40)));
        });

        it('a clock behind does not undo a gesture', () => {
            const off = takeOff(start, 'potes', '1', 5);
            expect(seen(both(off, start))).toEqual(['later', 'Avec les potes']);
            const gone = done(dropAuroraTitleList(start, 'potes', 5));
            expect(seen(both(gone, start))).toEqual(['later']);
            const named = done(nameAuroraTitleList(start, 'potes', 'Eux', 5));
            expect(seen(both(named, start))[1]).toBe('Eux 1');
        });

        it('« Annuler » brings a deleted list back, its titles in their order', () => {
            const lists = add(add(start, 'potes', '2', 30), 'potes', '3', 40);
            const shown = auroraTitleListsShown(lists)[1];
            const gone = done(dropAuroraTitleList(lists, 'potes', 50));
            const back = restoreAuroraTitleList(gone, shown, 60);
            expect(seen(back)).toEqual(['later', 'Avec les potes 3 2 1']);
            // The other PC had read the deletion: the list comes back there.
            expect(seen(both(back, gone))).toEqual(seen(back));
            // « À voir plus tard » too, under the app's own words.
            const later = add([], LATER, '1', 1);
            const none = done(dropAuroraTitleList(later, LATER, 2));
            expect(seen(none)).toEqual([]);
            expect(
                seen(
                    restoreAuroraTitleList(
                        none,
                        auroraTitleListsShown(later)[0],
                        3
                    )
                )
            ).toEqual(['later 1']);
            // One that held nothing as well.
            const bare = done(nameAuroraTitleList([], 'vide', 'Vide', 5));
            const noMore = done(dropAuroraTitleList(bare, 'vide', 6));
            expect(
                seen(
                    restoreAuroraTitleList(
                        noMore,
                        auroraTitleListsShown(bare)[1],
                        7
                    )
                )
            ).toEqual(['later', 'Vide']);
        });

        it.each<[string, Lists, Lists, boolean]>([
            ['the same lists', start, start, false],
            ['a list more', start, [], true],
            ['a title more', add(start, 'potes', '2', 30), start, true],
            ['a title less', start, add(start, 'potes', '2', 30), false],
            [
                'a title taken off',
                takeOff(start, 'potes', '1', 30),
                start,
                true,
            ],
            [
                'the trace of a title the other never had',
                takeOff(add(start, 'potes', '2', 30), 'potes', '2', 40),
                start,
                false,
            ],
            [
                'a list deleted',
                done(dropAuroraTitleList(start, 'potes', 30)),
                start,
                true,
            ],
            [
                'a list deleted that the other never had',
                done(dropAuroraTitleList(start, 'potes', 30)),
                [],
                false,
            ],
            [
                '« À voir plus tard » deleted, which the other has by default',
                done(dropAuroraTitleList([], LATER, 30)),
                [],
                true,
            ],
            [
                'a name later than theirs',
                done(nameAuroraTitleList(start, 'potes', 'Eux', 30)),
                start,
                true,
            ],
            [
                'a title the other deleted with its list',
                start,
                done(dropAuroraTitleList(start, 'potes', 30)),
                false,
            ],
        ])(
            'tell the other of %s only when it must learn it',
            (_what, mine, theirs, more) => {
                expect(auroraTitleListsHoldMore(mine, theirs)).toBe(more);
            }
        );

        it('end with the same lists after any gestures, and stop answering', () => {
            // A fixed sequence of « random » numbers: the same run each time.
            let seed = 122;
            const draw = (below: number) => {
                seed = (seed * 1103515245 + 12345) % 2147483648;
                return Math.floor((seed / 2147483648) * below);
            };
            const ids = [LATER, 'a', 'b', 'c'];
            const gesture = (lists: Lists, now: number): Lists => {
                const id = ids[draw(ids.length)];
                const title = film(`${draw(6)}`);
                switch (draw(6)) {
                    case 0:
                        return (
                            nameAuroraTitleList(lists, id, `N${now}`, now) ??
                            lists
                        );
                    case 1:
                        return dropAuroraTitleList(lists, id, now) ?? lists;
                    default:
                        return (
                            setAuroraListedTitle(
                                lists,
                                id,
                                title,
                                draw(3) > 0,
                                now
                            ) ?? lists
                        );
                }
            };
            for (let run = 0; run < 200; run++) {
                let [mine, theirs]: Lists[] = [[], []];
                for (let step = 0; step < 30; step++) {
                    // Their clock runs behind by a few steps.
                    if (draw(2)) mine = gesture(mine, 1000 + step);
                    else theirs = gesture(theirs, 1000 + step - draw(5));
                    if (draw(8) === 0)
                        mine = mergeAuroraTitleLists(mine, theirs);
                }
                const before = [mine, theirs];
                mine = mergeAuroraTitleLists(mine, theirs);
                theirs = mergeAuroraTitleLists(theirs, mine);
                expect(auroraTitleListsText(theirs)).toBe(
                    auroraTitleListsText(mine)
                );
                expect(auroraTitleListsHoldMore(mine, theirs)).toBe(false);
                expect(auroraTitleListsHoldMore(theirs, mine)).toBe(false);
                // Not told « nothing more » while the other shows otherwise.
                if (
                    !auroraTitleListsHoldMore(before[0], before[1]) &&
                    !auroraTitleListsHoldMore(before[1], before[0])
                )
                    expect(seen(before[0])).toEqual(seen(before[1]));
            }
        });
    });

    it('forgets the oldest traces past 500, never a title nor « À voir plus tard » deleted', () => {
        let lists: Lists = done(dropAuroraTitleList([], LATER, 1));
        lists = done(nameAuroraTitleList(lists, 'a', 'A', 2));
        lists = add(lists, 'a', 'kept', 3);
        const list = lists.find(({ id }) => id === 'a') as AuroraTitleList;
        const many = mergeAuroraTitleLists(lists, [
            {
                ...list,
                titles: Array.from({ length: 800 }, (_unused, n) => ({
                    ...film(`${n}`),
                    at: 10 + n,
                    off: true as const,
                })),
            },
        ]);
        expect(seen(many)).toEqual(['A kept']);
        const traces = many
            .find(({ id }) => id === 'a')
            ?.titles.filter((title) => title.off);
        expect(traces).toHaveLength(500);
        expect(traces?.[499].at).toBe(310);
    });
});
