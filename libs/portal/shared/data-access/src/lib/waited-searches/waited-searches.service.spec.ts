import { TestBed } from '@angular/core/testing';
import {
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
} from '@iptvnator/shared/interfaces';

import {
    WAITED_SEARCHES_LIMIT,
    WAITED_SEARCHES_STORAGE_KEY,
    waitedSearchKey,
    WaitedSearchesService,
} from './waited-searches.service';

/** 4-15 (idea 15, « Me prévenir quand il arrive »). */
describe('WaitedSearchesService', () => {
    const search = (term: string, playlistId = 'acc-1') => ({
        term,
        playlistId,
        types: ['movie', 'series'],
        excludeHidden: true,
    });

    function create(): WaitedSearchesService {
        TestBed.resetTestingModule();
        return TestBed.inject(WaitedSearchesService);
    }

    function stored(): unknown {
        return JSON.parse(
            localStorage.getItem(WAITED_SEARCHES_STORAGE_KEY) ?? 'null'
        );
    }

    beforeEach(() => localStorage.clear());

    it('keeps a waited search with its account, filters and day, newest first, and reads it back', () => {
        const service = create();
        service.wait(search('dune'), 1000);
        service.wait(search('  orbite  ', 'acc-2'), 2000);

        expect(service.searches()).toEqual([
            {
                term: 'orbite',
                playlistId: 'acc-2',
                types: ['movie', 'series'],
                excludeHidden: true,
                since: 2000,
            },
            {
                term: 'dune',
                playlistId: 'acc-1',
                types: ['movie', 'series'],
                excludeHidden: true,
                since: 1000,
            },
        ]);
        expect(stored()).toEqual(service.searches());
        expect(create().searches()).toEqual(service.searches());
    });

    it('waits for a term once per account, whatever its accents, case or spaces', () => {
        const service = create();
        service.wait(search('Ça  Été'), 1000);
        service.wait(search('ca ete'), 2000);
        service.wait(search('ca ete', 'acc-2'), 3000);

        expect(service.searches().map((s) => [s.term, s.playlistId])).toEqual([
            ['ca ete', 'acc-2'],
            ['ca ete', 'acc-1'],
        ]);
        expect(service.find('acc-1', 'ÇA ÉTÉ')?.since).toBe(2000);
        expect(waitedSearchKey('acc-1', 'Ça  Été')).toBe(
            waitedSearchKey('acc-1', 'ca ete')
        );
        expect(waitedSearchKey('acc-1', 'dune')).not.toBe(
            waitedSearchKey('acc-2', 'dune')
        );
    });

    it('ignores an empty term or account', () => {
        const service = create();
        service.wait(search('   '));
        service.wait(search('dune', ''));
        expect(service.searches()).toEqual([]);
        expect(stored()).toBeNull();
    });

    it('keeps fifty at most: the oldest goes first', () => {
        const service = create();
        for (let i = 0; i <= WAITED_SEARCHES_LIMIT; i++)
            service.wait(search(`titre ${i}`), i);

        expect(service.searches()).toHaveLength(WAITED_SEARCHES_LIMIT);
        expect(service.find('acc-1', 'titre 0')).toBeUndefined();
        expect(
            service.find('acc-1', `titre ${WAITED_SEARCHES_LIMIT}`)
        ).toBeDefined();
    });

    it('« Ne plus attendre » takes it away, on that account only', () => {
        const service = create();
        service.wait(search('dune'), 10);
        service.wait(search('dune', 'acc-2'), 10);
        const told = jest.fn();
        window.addEventListener(AURORA_OWN_LISTS_EVENT, told);
        service.stop('acc-1', 'DUNE', 20);
        service.stop('acc-1', 'orbite', 20);
        window.removeEventListener(AURORA_OWN_LISTS_EVENT, told);

        expect(told).toHaveBeenCalledTimes(1);
        expect(service.find('acc-1', 'dune')).toBeUndefined();
        expect(service.find('acc-2', 'dune')).toBeDefined();
        // A trace: his other devices stop waiting too.
        const other = { ...search('dune', 'acc-2'), since: 10 };
        expect(stored()).toEqual([
            other,
            { gone: 'dune', playlistId: 'acc-1', at: 20 },
        ]);
        // Waited for again, even by a clock gone back: after the trace.
        const next = create();
        expect(next.find('acc-1', 'dune')).toBeUndefined();
        next.wait(search('Dune'), 5);
        expect(stored()).toEqual([{ ...search('Dune'), since: 21 }, other]);
    });

    it('says an arrival once per session until seen, again at the next launch, never once seen', () => {
        const service = create();
        service.wait(search('dune'));
        service.wait(search('orbite'));
        service.arrive('acc-1', 'dune', { at: 5, title: 'Dune', count: 2 });

        expect(service.takeUnsaid().map((s) => s.term)).toEqual(['dune']);
        expect(service.takeUnsaid()).toEqual([]);

        // The next launch: said again, not seen yet.
        const next = create();
        expect(next.find('acc-1', 'dune')?.arrived).toEqual({
            at: 5,
            title: 'Dune',
            count: 2,
        });
        expect(next.takeUnsaid().map((s) => s.term)).toEqual(['dune']);

        next.markSeen([{ playlistId: 'acc-1', term: 'DUNE' }]);
        expect(next.find('acc-1', 'dune')?.seen).toBe(true);
        expect(create().takeUnsaid()).toEqual([]);
    });

    it('marking seen what did not arrive writes nothing', () => {
        const service = create();
        service.wait(search('dune'));
        const before = localStorage.getItem(WAITED_SEARCHES_STORAGE_KEY);
        const setItem = jest.spyOn(Storage.prototype, 'setItem');

        service.markSeen([{ playlistId: 'acc-1', term: 'dune' }]);

        expect(setItem).not.toHaveBeenCalled();
        expect(localStorage.getItem(WAITED_SEARCHES_STORAGE_KEY)).toBe(before);
        setItem.mockRestore();
    });

    it('waiting again for an arrived term starts over', () => {
        const service = create();
        service.wait(search('dune'), 1);
        service.arrive('acc-1', 'dune', { at: 5, title: 'Dune', count: 1 });
        service.wait(search('dune'), 9);

        expect(service.find('acc-1', 'dune')).toEqual({
            ...search('dune'),
            since: 9,
        });
    });

    it('reads back only well-formed searches, and nothing from a broken store', () => {
        localStorage.setItem(
            WAITED_SEARCHES_STORAGE_KEY,
            JSON.stringify([
                {
                    term: 'dune',
                    playlistId: 'acc-1',
                    types: ['movie', 3],
                    since: 1,
                    arrived: { at: 2, title: 'Dune', count: 1 },
                    seen: 'yes',
                },
                { term: '', playlistId: 'acc-1', types: [], since: 1 },
                { term: 'x', playlistId: 'acc-1', types: 'movie', since: 1 },
                {
                    term: 'orbite',
                    playlistId: 'acc-1',
                    types: [],
                    since: 1,
                    arrived: { at: 'hier' },
                },
                null,
            ])
        );
        expect(create().searches()).toEqual([
            {
                term: 'dune',
                playlistId: 'acc-1',
                types: ['movie'],
                excludeHidden: false,
                since: 1,
                arrived: { at: 2, title: 'Dune', count: 1 },
                seen: false,
            },
            {
                term: 'orbite',
                playlistId: 'acc-1',
                types: [],
                excludeHidden: false,
                since: 1,
            },
        ]);

        localStorage.setItem(WAITED_SEARCHES_STORAGE_KEY, '{pas du json');
        expect(create().searches()).toEqual([]);
    });

    it('reads them again once a new PC took them from its backup', () => {
        const service = create();
        const theirs = [{ ...search('dune'), since: 1000 }];
        localStorage.setItem(
            WAITED_SEARCHES_STORAGE_KEY,
            JSON.stringify(theirs)
        );
        window.dispatchEvent(new Event(AURORA_LISTS_TAKEN_EVENT));
        expect(service.searches()).toEqual(theirs);
    });

    it('a store that refuses keeps them for the session', () => {
        const service = create();
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('QuotaExceededError');
            });

        service.wait(search('dune'));

        expect(service.find('acc-1', 'dune')).toBeDefined();
        setItem.mockRestore();
    });
});
