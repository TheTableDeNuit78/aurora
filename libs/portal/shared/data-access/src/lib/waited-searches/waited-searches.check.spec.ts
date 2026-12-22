import { TestBed } from '@angular/core/testing';

import { checkWaitedSearches } from './waited-searches.check';
import { WaitedSearchesService } from './waited-searches.service';

/** 4-15 (idea 15): the waited searches run again. */
describe('checkWaitedSearches', () => {
    const kept = (term: string, playlistId = 'acc-1') => ({
        term,
        playlistId,
        types: ['movie'],
        excludeHidden: true,
    });

    function create(): WaitedSearchesService {
        TestBed.resetTestingModule();
        return TestBed.inject(WaitedSearchesService);
    }

    beforeEach(() => localStorage.clear());

    it('runs each waiting search of the account as it was made, and keeps what now finds a title', async () => {
        const service = create();
        service.wait(kept('dune'));
        service.wait(kept('orbite'));
        service.wait(kept('dune', 'acc-2'));
        const run = jest.fn(async (search: { term: string }) =>
            search.term === 'dune'
                ? [{ title: '  ' }, { title: 'Dune' }, { title: 'Dune 2' }]
                : []
        );

        const arrived = await checkWaitedSearches(
            service,
            'acc-1',
            run,
            () => 42
        );

        expect(run).toHaveBeenCalledTimes(2);
        expect(run).toHaveBeenCalledWith(
            expect.objectContaining({
                term: 'dune',
                playlistId: 'acc-1',
                types: ['movie'],
                excludeHidden: true,
            })
        );
        expect(arrived.map((s) => s.term)).toEqual(['dune']);
        expect(service.find('acc-1', 'dune')?.arrived).toEqual({
            at: 42,
            title: 'Dune',
            count: 2,
        });
        expect(service.find('acc-1', 'orbite')?.arrived).toBeUndefined();
        expect(service.find('acc-2', 'dune')?.arrived).toBeUndefined();
    });

    it('never runs again what already arrived', async () => {
        const service = create();
        service.wait(kept('dune'));
        service.arrive('acc-1', 'dune', { at: 1, title: 'Dune', count: 1 });
        const run = jest.fn(async () => [{ title: 'Dune' }]);

        expect(await checkWaitedSearches(service, 'acc-1', run)).toEqual([]);
        expect(run).not.toHaveBeenCalled();
    });

    it('one search failing leaves it waiting and lets the others run', async () => {
        const service = create();
        service.wait(kept('orbite'));
        service.wait(kept('dune'));
        const run = jest.fn(async (search: { term: string }) => {
            if (search.term === 'dune') throw new Error('busy');
            return [{ title: 'Orbite' }];
        });

        const arrived = await checkWaitedSearches(service, 'acc-1', run);

        expect(arrived.map((s) => s.term)).toEqual(['orbite']);
        expect(service.find('acc-1', 'dune')?.arrived).toBeUndefined();
    });

    it('a search he stopped waiting for while it ran says nothing', async () => {
        const service = create();
        service.wait(kept('dune'));
        const run = jest.fn(async () => {
            service.stop('acc-1', 'dune');
            return [{ title: 'Dune' }];
        });

        expect(await checkWaitedSearches(service, 'acc-1', run)).toEqual([]);
        expect(service.searches()).toEqual([]);
    });
});
