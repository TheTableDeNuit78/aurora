import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import {
    XTREAM_CATALOG_CHANGED_EVENT,
    XTREAM_DAILY_UPDATE_MS,
    XTREAM_IN_USE_UPDATE_MS,
    XtreamDailyRefreshService,
} from './xtream-daily-refresh.service';
import { XTREAM_OPEN_CATALOGS } from './xtream-open-catalogs';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

const account = {
    _id: 'p',
    serverUrl: 'http://main.example.invalid',
    backupServerUrls: ['http://backup.example.invalid'],
    username: 'u',
    password: 'secret',
    userAgent: ' Aurora ',
} as PlaylistMeta;

const unchanged: XtreamCatalogSyncResult = {
    success: true,
    applied: true,
    added: 0,
    updated: 0,
    removed: 0,
    categoriesAdded: 0,
    categoriesRenamed: 0,
    categoriesRemoved: 0,
};

describe('XtreamDailyRefreshService (R5, C207 b)', () => {
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;
    let db: {
        getXtreamImportStatus: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    /** The main process's update, called by the service itself. */
    let bridge: { xtreamUpdateCatalog: jest.Mock };
    let pending: { getOrThrow: jest.Mock };
    let service: XtreamDailyRefreshService;

    function answer(outcome: XtreamCatalogUpdateOutcome | null) {
        bridge.xtreamUpdateCatalog.mockResolvedValue(outcome);
    }

    afterEach(() => {
        host.electron = original;
    });

    beforeEach(() => {
        db = {
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        bridge = { xtreamUpdateCatalog: jest.fn() };
        host.electron = bridge;
        pending = { getOrThrow: jest.fn().mockReturnValue(null) };
        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                { provide: XtreamPendingRestoreService, useValue: pending },
            ],
        });
        service = TestBed.inject(XtreamDailyRefreshService);
    });

    it('is due 6 h after an update read in full, not 1 ms before, only for an Xtream account (3R-NOUVEAUTES-6H, choice 1 b)', () => {
        const SIX_HOURS = 6 * 60 * 60 * 1000;
        expect(XTREAM_DAILY_UPDATE_MS).toBe(SIX_HOURS);
        const at = 100 * SIX_HOURS;
        expect(
            service.isDue({ ...account, updateDate: at - SIX_HOURS + 1 }, at)
        ).toBe(false);
        expect(
            service.isDue({ ...account, updateDate: at - SIX_HOURS }, at)
        ).toBe(true);
        // The day's rule is gone: 7 h after, due as well.
        expect(
            service.isDue(
                { ...account, updateDate: at - 7 * 60 * 60 * 1000 },
                at
            )
        ).toBe(true);
    });

    it('is due once its period is over, only for an Xtream account', () => {
        const now = 10 * XTREAM_DAILY_UPDATE_MS;
        expect(service.isDue(account, now)).toBe(true);
        expect(
            service.isDue(
                { ...account, updateDate: now - XTREAM_DAILY_UPDATE_MS + 1 },
                now
            )
        ).toBe(false);
        expect(
            service.isDue(
                { ...account, updateDate: now - XTREAM_DAILY_UPDATE_MS },
                now
            )
        ).toBe(true);
        expect(
            service.isDue(
                { _id: 'm3u', url: 'http://list' } as PlaylistMeta,
                now
            )
        ).toBe(false);
    });

    it('while Hugo uses the app, due an hour after, not 1 ms before (3R-NOUVEAUTES-1H-USAGE, C369 c)', () => {
        const HOUR = 60 * 60 * 1000;
        expect(XTREAM_IN_USE_UPDATE_MS).toBe(HOUR);
        const at = 100 * XTREAM_DAILY_UPDATE_MS;
        const read = (ago: number) => ({ ...account, updateDate: at - ago });
        expect(service.isDue(read(HOUR - 1), at, HOUR)).toBe(false);
        expect(service.isDue(read(HOUR), at, HOUR)).toBe(true);
        // Without the period, still 6 h.
        expect(service.isDue(read(HOUR), at)).toBe(false);
        // Never an M3U list.
        expect(
            service.isDue(
                { _id: 'm3u', url: 'http://list' } as PlaylistMeta,
                at,
                HOUR
            )
        ).toBe(false);
    });

    it('updates only the imported catalogs, through the backup addresses, then waits a day', async () => {
        db.getXtreamImportStatus.mockImplementation(async (_id, type) =>
            type === 'live' ? 'failed' : 'completed'
        );
        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, added: 2 },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        const result = await service.updateAccount(account);

        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledWith({
            playlistId: 'p',
            types: ['movie', 'series'],
            url: 'http://main.example.invalid',
            fallbackUrls: ['http://backup.example.invalid'],
            username: 'u',
            password: 'secret',
            userAgent: 'Aurora',
        });
        expect(result).toEqual(
            expect.objectContaining({
                status: 'done',
                shrunk: [],
                changed: true,
                updateDate: expect.any(Number),
            })
        );
        expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledWith({
            id: 'p',
            updateDate: (result as { updateDate: number }).updateDate,
        });
        expect(service.changed()?.playlistId).toBe('p');
        expect(service.isUpdating('p')).toBe(false);
    });

    it('keeps the day open when a list was not read, and names a catalog kept by the shrink guard', async () => {
        answer({
            types: [
                { type: 'live', downloaded: false },
                {
                    type: 'movie',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'shrunk',
                },
                {
                    type: 'series',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'not-imported',
                },
            ],
        });

        const result = await service.updateAccount(account);

        expect(result).toEqual({
            status: 'done',
            outcome: expect.anything(),
            shrunk: ['movie'],
            changed: false,
        });
        // Not marked: the next launch tries again.
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(service.changed()).toBeNull();
    });

    it('asks a short list applied only for the catalogs Hugo accepted that it updates (C221 c)', async () => {
        db.getXtreamImportStatus.mockImplementation(async (_id, type) =>
            type === 'live' ? 'failed' : 'completed'
        );
        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, removed: 13 },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        // Direct is not updated here: its acceptance goes nowhere.
        const result = await service.updateAccount(account, {
            acceptShrunk: ['movie', 'live'],
        });
        expect(bridge.xtreamUpdateCatalog.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                types: ['movie', 'series'],
                acceptShrunk: ['movie'],
            })
        );
        expect(result).toEqual(
            expect.objectContaining({
                shrunk: [],
                changed: true,
                updateDate: expect.any(Number),
            })
        );

        // Nothing accepted, or only what is not updated: never asked.
        await service.updateAccount(account);
        await service.updateAccount(account, { acceptShrunk: ['live'] });
        for (const [request] of bridge.xtreamUpdateCatalog.mock.calls.slice(1))
            expect(request).not.toHaveProperty('acceptShrunk');
    });

    it('tells the open account each update that wrote the day or changed the catalog, once written — never one that did neither (R5-cache, R5-cache-vide)', async () => {
        const catalog = {
            playlistId: () => 'p',
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn().mockResolvedValue(undefined),
            reloadCachedContent: jest.fn().mockResolvedValue(undefined),
        };
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(catalog);

        // Read in full, nothing changed: the day moves, the lists stay.
        answer({
            types: [{ type: 'movie', downloaded: true, ...unchanged }],
        });
        const quiet = await service.updateAccount(account);
        expect(catalog.updatePlaylist.mock.calls).toEqual([
            [{ updateDate: (quiet as { updateDate: number }).updateDate }],
        ]);
        expect(catalog.reloadCategories).not.toHaveBeenCalled();
        expect(service.changed()).toBeNull();
        // Told once the day is in the database.
        expect(
            db.updateXtreamPlaylistDetails.mock.invocationCallOrder[0]
        ).toBeLessThan(catalog.updatePlaylist.mock.invocationCallOrder[0]);

        // A list left unread and nothing changed: no day, nothing told.
        answer({ types: [{ type: 'movie', downloaded: false }] });
        await service.updateAccount(account);
        expect(catalog.updatePlaylist).toHaveBeenCalledTimes(1);
        expect(catalog.reloadCategories).not.toHaveBeenCalled();

        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, removed: 1 },
            ],
        });
        await expect(service.updateAccount(account)).resolves.toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
        expect(catalog.updatePlaylist).toHaveBeenCalledTimes(2);
        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(service.changed()?.playlistId).toBe('p');
    });

    it('says on the window that a catalog changed, after the open account — never for an update that changed nothing (3R-NOUVEAUTES-NOTIF)', async () => {
        const said: unknown[] = [];
        const order: string[] = [];
        const hear = (event: Event) => {
            said.push((event as CustomEvent<unknown>).detail);
            order.push('window');
        };
        window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add({
            playlistId: () => 'p',
            updatePlaylist: () => order.push('store'),
            reloadCategories: () => Promise.resolve(),
            reloadCachedContent: () => Promise.resolve(),
        });
        try {
            // Read in full, nothing changed: the day alone, nothing said.
            answer({
                types: [{ type: 'movie', downloaded: true, ...unchanged }],
            });
            await service.updateAccount(account);
            expect(said).toEqual([]);

            answer({
                types: [
                    { type: 'movie', downloaded: true, ...unchanged, added: 3 },
                ],
            });
            await service.updateAccount(account);
            expect(said).toEqual([{ playlistId: 'p' }]);
            expect(order).toEqual(['store', 'store', 'window']);

            // A list left unread and nothing changed: nothing said.
            answer({ types: [{ type: 'movie', downloaded: false }] });
            await service.updateAccount(account);
            expect(said).toHaveLength(1);
        } finally {
            window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);
        }
    });

    it('a catalog the worker left alone is never said up to date: the day stays open (Hugo #3070)', async () => {
        answer({
            types: [
                { type: 'live', downloaded: true, ...unchanged },
                {
                    type: 'movie',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'not-imported',
                },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        const result = await service.updateAccount(account);

        // No `updateDate`: « Rafraîchir » says a list was not read.
        expect(result).toEqual({
            status: 'done',
            outcome: expect.anything(),
            shrunk: [],
            changed: false,
        });
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
    });

    it('waits for a restore, an unreadable one too, and never runs twice for one account', async () => {
        pending.getOrThrow.mockReturnValueOnce({ playlistId: 'p' });
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'restore',
        });
        pending.getOrThrow.mockImplementationOnce(() => {
            throw new Error('unreadable');
        });
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'restore',
        });
        expect(bridge.xtreamUpdateCatalog).not.toHaveBeenCalled();

        let finish: (value: XtreamCatalogUpdateOutcome) => void = () =>
            undefined;
        bridge.xtreamUpdateCatalog.mockReturnValue(
            new Promise<XtreamCatalogUpdateOutcome>((resolve) => {
                finish = resolve;
            })
        );
        const first = service.updateAccount(account);
        // Let the import statuses be read before the second call.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(service.isUpdating('p')).toBe(true);
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'busy',
        });
        finish({ types: [] });
        await first;
        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledTimes(1);
        expect(service.isUpdating('p')).toBe(false);
    });

    it('asks nothing when no catalog is imported, and says when the main process cannot update', async () => {
        db.getXtreamImportStatus.mockResolvedValue('importing');
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'not-imported',
        });
        expect(
            await service.updateAccount({
                _id: 'm3u',
                url: 'x',
            } as PlaylistMeta)
        ).toEqual({ status: 'skipped', reason: 'not-xtream' });
        expect(bridge.xtreamUpdateCatalog).not.toHaveBeenCalled();

        db.getXtreamImportStatus.mockResolvedValue('completed');
        answer(null);
        expect(await service.updateAccount(account)).toEqual({
            status: 'unsupported',
        });
        // An older main process, without the update over the bridge.
        host.electron = {};
        expect(await service.updateAccount(account)).toEqual({
            status: 'unsupported',
        });
        host.electron = undefined;
        expect(await service.updateAccount(account)).toEqual({
            status: 'unsupported',
        });
        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledTimes(1);
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
    });

    describe('with a wait before the reload (3R-NOUVEAUTES-AUTO, C251 b)', () => {
        const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
        /** The account open in Films, Séries or Direct. */
        let catalog: {
            playlistId: () => string | null;
            updatePlaylist: jest.Mock;
            reloadCategories: jest.Mock;
            reloadCachedContent: jest.Mock;
        };

        beforeEach(() => {
            catalog = {
                playlistId: () => 'p',
                updatePlaylist: jest.fn(),
                reloadCategories: jest.fn().mockResolvedValue(undefined),
                reloadCachedContent: jest.fn().mockResolvedValue(undefined),
            };
            TestBed.inject(XTREAM_OPEN_CATALOGS).add(catalog);
        });

        it("the database, the open account's day and the result at once; the lists and `changed` once the wait is over — the account no longer « en cours » meanwhile", async () => {
            let over: () => void = () => undefined;
            let updatingWhileWaiting: boolean | undefined;
            const waitBeforeReload = jest.fn(() => {
                updatingWhileWaiting = service.isUpdating('p');
                return new Promise<void>((resolve) => {
                    over = resolve;
                });
            });
            answer({
                types: [
                    { type: 'movie', downloaded: true, ...unchanged, added: 1 },
                ],
            });

            const result = await service.updateAccount(account, {
                waitBeforeReload,
            });
            const day = (result as { updateDate: number }).updateDate;
            expect(result).toEqual(
                expect.objectContaining({ status: 'done', changed: true })
            );
            expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledWith({
                id: 'p',
                updateDate: day,
            });
            // The open account holds the day before the store hears of it
            // (R5-cache-vide).
            expect(catalog.updatePlaylist).toHaveBeenCalledWith({
                updateDate: day,
            });

            await flush();
            expect(waitBeforeReload).toHaveBeenCalledTimes(1);
            expect(updatingWhileWaiting).toBe(false);
            expect(service.isUpdating('p')).toBe(false);
            expect(catalog.reloadCategories).not.toHaveBeenCalled();
            expect(service.changed()).toBeNull();

            over();
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
            expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(1);
            expect(service.changed()?.playlistId).toBe('p');
            // The day, told once.
            expect(catalog.updatePlaylist).toHaveBeenCalledTimes(1);
        });

        it('« Actualiser » meanwhile runs and reloads at once, even with nothing new, and only once (Hugo #3070); a wait that fails reloads all the same; nothing changed, nothing waits', async () => {
            let over: () => void = () => undefined;
            let fail: (error: Error) => void = () => undefined;
            const waitBeforeReload = () =>
                new Promise<void>((resolve, reject) => {
                    over = resolve;
                    fail = reject;
                });
            const added: XtreamCatalogUpdateOutcome = {
                types: [
                    { type: 'movie', downloaded: true, ...unchanged, added: 1 },
                ],
            };
            const same: XtreamCatalogUpdateOutcome = {
                types: [{ type: 'movie', downloaded: true, ...unchanged }],
            };
            answer(added);
            await service.updateAccount(account, { waitBeforeReload });
            await flush();
            expect(catalog.reloadCategories).not.toHaveBeenCalled();

            // Hugo's « Actualiser » while the film plays: the database already
            // holds the new titles, the screen does not. « Est à jour » is
            // said over lists read again.
            answer(same);
            await expect(service.updateAccount(account)).resolves.toEqual(
                expect.objectContaining({ status: 'done', changed: false })
            );
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
            expect(service.changed()?.playlistId).toBe('p');

            // Told once: neither the end of the film nor a second click
            // reads them again.
            over();
            await flush();
            await service.updateAccount(account);
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);

            // Another film, and a click that finds titles changed: never
            // « busy », and its lists read again at once, only once too.
            answer(added);
            await service.updateAccount(account, { waitBeforeReload });
            answer({
                types: [
                    {
                        type: 'movie',
                        downloaded: true,
                        ...unchanged,
                        updated: 2,
                    },
                ],
            });
            await expect(service.updateAccount(account)).resolves.toEqual(
                expect.objectContaining({ status: 'done', changed: true })
            );
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);
            await flush();
            over();
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);

            answer(added);
            await service.updateAccount(account, { waitBeforeReload });
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);
            fail(new Error('the wait failed'));
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(3);

            // Read in full, nothing changed: the day alone, told at once.
            answer(same);
            const never = jest.fn(() => new Promise<void>(() => undefined));
            const quiet = await service.updateAccount(account, {
                waitBeforeReload: never,
            });
            await flush();
            expect(never).not.toHaveBeenCalled();
            expect(catalog.updatePlaylist).toHaveBeenLastCalledWith({
                updateDate: (quiet as { updateDate: number }).updateDate,
            });
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(3);
        });

        it('an update stopped by an error, a first catalog perhaps written: the next one reads the lists again, even with nothing new, and only once (Hugo #3070)', async () => {
            const refused = () =>
                bridge.xtreamUpdateCatalog.mockRejectedValueOnce(
                    new Error('disk full')
                );
            answer({
                types: [{ type: 'movie', downloaded: true, ...unchanged }],
            });
            refused();
            await expect(service.updateAccount(account)).rejects.toThrow(
                'disk full'
            );
            expect(service.isUpdating('p')).toBe(false);
            expect(catalog.reloadCategories).not.toHaveBeenCalled();

            await service.updateAccount(account);
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
            await service.updateAccount(account);
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);

            // The day's update after the error: once its film is over.
            refused();
            await expect(service.updateAccount(account)).rejects.toThrow();
            let over: () => void = () => undefined;
            await service.updateAccount(account, {
                waitBeforeReload: () =>
                    new Promise<void>((resolve) => {
                        over = resolve;
                    }),
            });
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
            over();
            await flush();
            expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);
        });

        it('says on the window that the catalog changed only once the wait is over (3R-NOUVEAUTES-NOTIF)', async () => {
            const said = jest.fn();
            window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, said);
            try {
                let over: () => void = () => undefined;
                answer({
                    types: [
                        {
                            type: 'series',
                            downloaded: true,
                            ...unchanged,
                            added: 2,
                        },
                    ],
                });
                await service.updateAccount(account, {
                    waitBeforeReload: () =>
                        new Promise<void>((resolve) => {
                            over = resolve;
                        }),
                });
                await flush();
                // A film plays: the dashboard does not read again yet.
                expect(said).not.toHaveBeenCalled();

                over();
                await flush();
                expect(said).toHaveBeenCalledTimes(1);
            } finally {
                window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, said);
            }
        });
    });
});
