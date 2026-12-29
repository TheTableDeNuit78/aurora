import { TestBed } from '@angular/core/testing';
import { xtreamDetailsAnswerKey } from './xtream-details-request-guard';
import {
    XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS,
    XtreamKeptSheets,
} from './xtream-kept-sheets';
import {
    configureStore,
    createDeferred,
    PLAYLIST,
} from './xtream.store.spec-helpers';

// 3R-FICHE-HORS-LIGNE-F5 (C487 C; Hugo, 10 Dec 2026 at 20:54: « impossible de
// charger cette fiche. C'est quand je n'ai pas de connexion »): the store keeps
// what a failure carried, for the sheet to say why, and a retry of a sheet
// that failed keeps it on screen until the answer.
describe('XtreamStore keeps why a sheet did not come', () => {
    afterEach(() => TestBed.resetTestingModule());

    const film = {
        info: { name: 'Film A', plot: 'A film.' },
        movie_data: {
            stream_id: 42,
            name: 'Film A',
            container_extension: 'mkv',
        },
    };
    const series = {
        info: { name: 'Series A', plot: 'A plot.' },
        seasons: [],
        episodes: { '1': [{ id: '501', title: 'Pilot' }] },
    };
    const failure = (message: string, status?: number, code?: string) =>
        Object.assign(new Error(message), { status, code });

    it('keeps the status and code of a film that failed; a new opening clears all three', async () => {
        const next = createDeferred<never>();
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockRejectedValueOnce(
                    failure('Failed to fetch', 0, 'ENOTFOUND')
                )
                .mockReturnValueOnce(next.promise),
            getVodStream: jest.fn().mockResolvedValue(null),
        };
        const store = configureStore(xtreamApiService);

        await store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        expect(store.detailsError()).toBe('Failed to fetch');
        expect(store.detailsErrorStatus()).toBe(0);
        expect(store.detailsErrorCode()).toBe('ENOTFOUND');

        void store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '43' });
        expect(store.detailsError()).toBeNull();
        expect(store.detailsErrorStatus()).toBeNull();
        expect(store.detailsErrorCode()).toBeNull();
    });

    it('keeps a failed film’s failure on screen while « Réessayer » asks, takes the new cause, then the detail clears it', async () => {
        const asking = createDeferred<never>();
        const answering = createDeferred<typeof film>();
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockRejectedValueOnce(failure('Failed to fetch', 0))
                .mockReturnValueOnce(asking.promise)
                .mockReturnValueOnce(answering.promise),
            getVodStream: jest.fn().mockResolvedValue(null),
        };
        const store = configureStore(xtreamApiService);
        await store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });

        const retried = store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
            refresh: true,
        });
        // No flicker to the wait: the failure and its cause stay.
        expect(store.detailsError()).toBe('Failed to fetch');
        expect(store.detailsErrorStatus()).toBe(0);
        expect(store.isLoadingDetails()).toBe(false);
        // A failed sheet kept nothing: it fails again, with its new cause.
        asking.reject(failure('getaddrinfo ENOTFOUND provider.example', 500));
        await retried;
        expect(store.detailsError()).toBe(
            'getaddrinfo ENOTFOUND provider.example'
        );
        expect(store.detailsErrorStatus()).toBe(500);
        expect(store.selectedItem()).toBeNull();

        const answered = store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
            refresh: true,
        });
        answering.resolve(film);
        await answered;
        expect(store.detailsError()).toBeNull();
        expect(store.detailsErrorStatus()).toBeNull();
        expect(store.selectedItem()).not.toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('retries a series that failed the same way, its failure kept until the answer clears it', async () => {
        const answering = createDeferred<typeof series>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockRejectedValueOnce(failure('Failed to fetch', 0))
                .mockReturnValueOnce(answering.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
        });
        expect(store.detailsError()).toBe('Failed to fetch');
        expect(store.detailsErrorStatus()).toBe(0);

        const retried = store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
            refresh: true,
        });
        expect(xtreamApiService.getSeriesInfo).toHaveBeenCalledTimes(2);
        expect(store.detailsError()).toBe('Failed to fetch');
        expect(store.isLoadingDetails()).toBe(false);

        answering.resolve(series);
        await retried;
        expect(store.detailsError()).toBeNull();
        expect(store.detailsErrorStatus()).toBeNull();
        expect(
            (store.selectedItem() as { info: { name: string } }).info.name
        ).toBe('Series A');
    });

    // DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3 (29 Dec 2026): a sheet is asked
    // ahead quietly; the one opened meanwhile says why it did not come, on
    // its line and in the toast its own request would have shown.
    it('says the failure of a sheet asked ahead once its opening waited for it', async () => {
        const xtreamApiService = {
            getVodInfo: jest.fn(),
            getVodStream: jest.fn().mockResolvedValue(null),
            sayFailure: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        const silent = failure('timeout of 30000ms exceeded', 500);
        const ahead = createDeferred<never>();
        const now = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        try {
            TestBed.inject(XtreamKeptSheets).askingAhead(
                xtreamDetailsAnswerKey('vod', PLAYLIST.id, '42'),
                ahead.promise,
                ahead.promise
            );
            const opened = store.fetchVodDetailsWithMetadata({
                categoryId: 7,
                vodId: '42',
            });
            now.mockReturnValue(1_000 + XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS);
            expect(xtreamApiService.sayFailure).not.toHaveBeenCalled();
            ahead.reject(silent);
            await opened;
        } finally {
            now.mockRestore();
        }
        expect(xtreamApiService.sayFailure.mock.calls).toEqual([[silent]]);
        expect(store.detailsError()).toBe('timeout of 30000ms exceeded');
        expect(xtreamApiService.getVodInfo).not.toHaveBeenCalled();
    });

    it('asks quietly — no toast at its failure — only for the sheet’s own retry', async () => {
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockRejectedValue(failure('Failed to fetch', 0)),
            getSeriesInfo: jest
                .fn()
                .mockRejectedValue(failure('Failed to fetch', 0)),
            getVodStream: jest.fn().mockResolvedValue(null),
        };
        const store = configureStore(xtreamApiService);

        await store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        expect(xtreamApiService.getVodInfo.mock.calls[0]).toHaveLength(2);
        await store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
            refresh: true,
            quiet: true,
        });
        expect(xtreamApiService.getVodInfo.mock.calls[1][2]).toEqual({
            suppressErrorLog: true,
        });

        await store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
            refresh: true,
            quiet: true,
        });
        expect(xtreamApiService.getSeriesInfo.mock.calls[0][2]).toEqual({
            suppressErrorLog: true,
        });
    });
});
