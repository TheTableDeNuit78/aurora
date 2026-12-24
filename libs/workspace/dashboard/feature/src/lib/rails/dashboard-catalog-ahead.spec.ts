import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { announceContentLanguageChange } from '@iptvnator/services';
import { injectCatalogReadAhead } from './dashboard-catalog-ahead';
import { XTREAM_CATALOG_CHANGED_EVENT } from './dashboard-recently-added-reload';

describe('Films, Séries and Direct read ahead from the home page', () => {
    const scope = globalThis as {
        requestIdleCallback?: (run: () => void) => number;
    };
    const before = scope.requestIdleCallback;
    const ready = signal(false);
    const provider = signal<string | null>('xtreams');
    const playlist = signal<{ _id: string } | null>({ _id: 'mine' });
    let idle: (() => void)[];
    let readAhead: jest.Mock;

    /** The page has nothing to do: what waits for it runs. */
    const rest = async (): Promise<void> => {
        TestBed.tick();
        for (let turn = 0; turn < 9; turn++) {
            idle.splice(0).forEach((run) => run());
            await Promise.resolve();
            await Promise.resolve();
        }
    };

    beforeEach(() => {
        idle = [];
        scope.requestIdleCallback = (run) => idle.push(run);
        ready.set(false);
        provider.set('xtreams');
        playlist.set({ _id: 'mine' });
        readAhead = jest.fn(async () => undefined);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activeProvider: provider,
                        activePlaylist: playlist,
                    },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: { readAhead } },
            ],
        });
        TestBed.runInInjectionContext(() => injectCatalogReadAhead(ready));
    });

    afterEach(() => {
        scope.requestIdleCallback = before;
    });

    it('waits for the home page’s rows, then for its rest', async () => {
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
        ready.set(true);
        TestBed.tick();
        expect(readAhead).not.toHaveBeenCalled();
        await rest();
        expect(readAhead.mock.calls).toEqual([
            ['mine', 'movie'],
            ['mine', 'series'],
            ['mine', 'live'],
        ]);
    });

    it('reads an account once, and the next one when it changes', async () => {
        ready.set(true);
        await rest();
        playlist.set({ _id: 'mine' });
        await rest();
        expect(readAhead).toHaveBeenCalledTimes(3);
        playlist.set({ _id: 'other' });
        await rest();
        expect(readAhead.mock.calls.slice(3)).toEqual([
            ['other', 'movie'],
            ['other', 'series'],
            ['other', 'live'],
        ]);
    });

    it.each([
        [
            'the catalog was updated',
            () => window.dispatchEvent(new Event(XTREAM_CATALOG_CHANGED_EVENT)),
        ],
        ['a title was heard in French', announceContentLanguageChange],
    ] as const)('reads all three again once %s', async (_what, change) => {
        ready.set(true);
        await rest();
        readAhead.mockClear();
        change();
        await rest();
        expect(readAhead.mock.calls).toEqual([
            ['mine', 'movie'],
            ['mine', 'series'],
            ['mine', 'live'],
        ]);
    });

    it('reads nothing for an account without a saved catalog', async () => {
        provider.set('stalker');
        ready.set(true);
        await rest();
        expect(readAhead).not.toHaveBeenCalled();
    });

    it('stops at the click: the page left asks for no other list', async () => {
        ready.set(true);
        TestBed.tick();
        TestBed.resetTestingModule();
        await rest().catch(() => undefined);
        expect(readAhead).not.toHaveBeenCalled();
    });

    it('leaves a failed read to the click', async () => {
        readAhead.mockRejectedValue(new Error('the database is busy'));
        ready.set(true);
        await rest();
        expect(readAhead).toHaveBeenCalledTimes(1);
    });
});
