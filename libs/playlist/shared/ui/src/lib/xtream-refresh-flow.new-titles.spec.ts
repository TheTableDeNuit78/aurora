import { TestBed } from '@angular/core/testing';
import {
    MatSnackBar,
    type MatSnackBarDismiss,
    type MatSnackBarRef,
    type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import {
    WAITED_SEARCHES_AFTER_UPDATE,
    type WaitedSearchesAfterUpdate,
} from '@iptvnator/portal/shared/util/tokens';
import { DialogService } from '@iptvnator/ui/components';
import {
    countXtreamNewTitles,
    DataService,
    DatabaseService,
    PlaybackPositionService,
    readXtreamNewTitlesList,
    XtreamNewTitlesLanguage,
} from '@iptvnator/services';
import {
    XtreamDailyRefreshService,
    type XtreamAccountUpdate,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    PlaylistMeta,
    XtreamCatalogUpdateOutcome,
    XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';
import {
    XtreamRefreshFlowService,
    type XtreamRefreshProgressReporter,
} from './xtream-refresh-flow.service';

/**
 * C322 A (3R-PREPARER-NOUVEAUTES): after « Préparer », the films and series
 * the provider added, in one message with « Voir », as the update alone
 * announces them; « s est à jour. » as before when nothing is new.
 */

/** The French texts the flow shows, as `fr.json` words them. */
const FR: Record<string, string> = {
    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATING': 'Mise à jour de {{name}}…',
    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATED': '{{name}} est à jour.',
    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATED_NEW':
        '{{name}} est à jour : {{titles}}',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.MOVIES_ONE': '{{count}} nouveau film',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.MOVIES_MANY': '{{count}} nouveaux films',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.SERIES_ONE': '{{count}} nouvelle série',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.SERIES_MANY':
        '{{count}} nouvelles séries',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.BOTH': '{{movies}}, {{series}}',
    'HOME.PLAYLISTS.XTREAM_NEW_TITLES.VIEW': 'Voir',
};

/** A missing text shows its key; a missing parameter stays visible. */
function instant(key: string, params?: Record<string, unknown>): string {
    return (FR[key] ?? key).replace(/\{\{(\w+)\}\}/g, (all, name: string) =>
        params?.[name] === undefined ? all : String(params[name])
    );
}

const NAME = 'Xtream Playlist';
const UPDATED_ALONE = `${NAME} est à jour.`;
const NOUVEAUTES = '3 nouveaux films, 1 nouvelle série';
const VIEW = 'Voir';

/** One catalog read: applied, or kept by a guard, as the main process says. */
function catalog(
    type: 'live' | 'movie' | 'series',
    added: number,
    applied = true
): XtreamCatalogUpdateTypeOutcome {
    return {
        type,
        downloaded: true,
        success: true,
        applied,
        ...(applied ? {} : { skipped: 'shrunk' as const }),
        added,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}

/** An account updated in place, every list read unless said otherwise. */
function done(
    types: XtreamCatalogUpdateTypeOutcome[],
    extra: Partial<Extract<XtreamAccountUpdate, { status: 'done' }>> = {}
): XtreamAccountUpdate {
    return {
        status: 'done',
        outcome: { types },
        updateDate: 1,
        shrunk: [],
        changed: types.length > 0,
        ...extra,
    };
}

/** 3 films and 1 series added, and 40 channels that never count. */
const THREE_FILMS_ONE_SERIES = [
    catalog('live', 40),
    catalog('movie', 3),
    catalog('series', 1),
];

function createPlaylistMeta(
    overrides: Partial<PlaylistMeta> = {}
): PlaylistMeta {
    return {
        _id: 'playlist-1',
        title: NAME,
        serverUrl: 'http://panel.example:8080',
        username: 'demo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

const reporter: XtreamRefreshProgressReporter = {
    isBusy: () => false,
    begin: () => undefined,
    report: () => undefined,
    end: () => undefined,
};

type Toast = Pick<
    MatSnackBarRef<TextOnlySnackBar>,
    'onAction' | 'afterDismissed'
>;

describe('XtreamRefreshFlowService — the new films and series after « Préparer » (C322 A)', () => {
    let service: XtreamRefreshFlowService;
    let updateAccount: jest.MockedFunction<
        XtreamDailyRefreshService['updateAccount']
    >;
    let getXtreamImportStatus: jest.Mock;
    let router: { navigate: jest.Mock; navigateByUrl: jest.Mock };
    let snackBar: { open: jest.Mock<Toast> };
    /** Each message's « Voir », in the order they showed. */
    let actions: Subject<void>[];
    /** Each message's end, in the same order. */
    let dismissals: Subject<MatSnackBarDismiss>[];
    /** The app's waited searches (idea 15): none unless a test gives it. */
    let afterUpdate: jest.MockedFunction<WaitedSearchesAfterUpdate> | null;

    const textesAffiches = (): string[] =>
        snackBar.open.mock.calls.map(([message]) => String(message));
    const dernierAppel = (): unknown[] =>
        snackBar.open.mock.calls[snackBar.open.mock.calls.length - 1];

    /** What the message counts (C372). */
    let language: { count: jest.Mock };

    beforeEach(() => {
        localStorage.clear();
        language = {
            count: jest.fn(
                async (_id: string, outcome: XtreamCatalogUpdateOutcome) =>
                    countXtreamNewTitles(outcome)
            ),
        };
        actions = [];
        dismissals = [];
        afterUpdate = null;
        updateAccount = jest.fn();
        getXtreamImportStatus = jest.fn().mockResolvedValue('completed');
        router = {
            navigate: jest.fn().mockResolvedValue(true),
            navigateByUrl: jest.fn().mockResolvedValue(true),
        };
        snackBar = {
            open: jest.fn((): Toast => {
                const action = new Subject<void>();
                const dismissed = new Subject<MatSnackBarDismiss>();
                actions.push(action);
                dismissals.push(dismissed);
                return {
                    onAction: () => action.asObservable(),
                    afterDismissed: () => dismissed.asObservable(),
                };
            }),
        };

        TestBed.configureTestingModule({
            providers: [
                XtreamRefreshFlowService,
                { provide: Router, useValue: router },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn(instant) },
                },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: jest.fn() },
                },
                {
                    provide: DatabaseService,
                    useValue: {
                        readAppState: jest
                            .fn()
                            .mockResolvedValue({ value: null }),
                        setAppState: jest.fn().mockResolvedValue(true),
                        getXtreamImportStatus,
                        getAllXtreamCategories: jest.fn().mockResolvedValue([]),
                        restoreXtreamFavoriteSnapshots: jest
                            .fn()
                            .mockResolvedValue(undefined),
                        createOperationId: jest.fn(
                            (prefix: string) => `${prefix}-op`
                        ),
                        deleteXtreamPlaylistContent: jest
                            .fn()
                            .mockResolvedValue({
                                success: true,
                                favorites: [],
                                recentlyViewed: [],
                                hiddenCategories: [],
                            }),
                        updateXtreamPlaylistDetails: jest
                            .fn()
                            .mockResolvedValue(true),
                        hasXtreamContent: jest.fn().mockResolvedValue(false),
                        hasXtreamCategories: jest.fn().mockResolvedValue(false),
                    },
                },
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest
                            .fn()
                            .mockResolvedValue({ success: true }),
                    },
                },
                {
                    provide: PlaybackPositionService,
                    useValue: {
                        getAllPlaybackPositions: jest
                            .fn()
                            .mockResolvedValue([]),
                    },
                },
                {
                    provide: XtreamDailyRefreshService,
                    useValue: { updateAccount, isUpdating: () => false },
                },
                // « Français seul » off unless a test says otherwise (C372).
                { provide: XtreamNewTitlesLanguage, useValue: language },
                // Read when « Préparer » ends: a test sets it before.
                {
                    provide: WAITED_SEARCHES_AFTER_UPDATE,
                    useFactory: () => afterUpdate,
                },
            ],
        });

        service = TestBed.inject(XtreamRefreshFlowService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('says the 3 films and the series added in one message with « Voir », for 15 s, never « est à jour. » before or after it', async () => {
        updateAccount.mockResolvedValueOnce(done(THREE_FILMS_ONE_SERIES));

        await service.refresh(createPlaylistMeta(), reporter);

        // « Mise à jour… », then the one message: as many as today, plus none.
        expect(snackBar.open).toHaveBeenCalledTimes(2);
        expect(dernierAppel()[1]).toBe(VIEW);
        expect(dernierAppel()[2]).toEqual(
            expect.objectContaining({ duration: 15000 })
        );
        expect(dernierAppel()[0]).toContain(NOUVEAUTES);
        expect(textesAffiches()).not.toContain(UPDATED_ALONE);
        expect(textesAffiches()).toEqual([
            `Mise à jour de ${NAME}…`,
            `${NAME} est à jour : ${NOUVEAUTES}`,
        ]);
        // Never clicked: nothing opens, the message leaves alone at 15 s.
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('« Voir » opens the « Nouveautés » page, the titles it said kept for it (3R-NOUVEAUTES-ECRAN)', async () => {
        localStorage.setItem(
            'xtream-new-titles-list',
            JSON.stringify({
                at: 1,
                accounts: [{ playlistId: 'other', movies: [9], series: [] }],
            })
        );
        updateAccount.mockResolvedValueOnce(
            done([
                catalog('live', 40),
                { ...catalog('movie', 3), addedIds: [31, 32, 33] },
                { ...catalog('series', 1), addedIds: [41] },
            ] as XtreamCatalogUpdateTypeOutcome[])
        );
        await service.refresh(createPlaylistMeta(), reporter);

        // A message of its own: its titles replace the list kept before.
        expect(readXtreamNewTitlesList(localStorage)?.accounts).toEqual([
            { playlistId: 'playlist-1', movies: [31, 32, 33], series: [41] },
        ]);
        actions[actions.length - 1].next();

        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/new-titles'
        );
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('« Français seul » on: says only the titles Films shows, keeps them all; none left, « est à jour. » alone and the list kept before (C372)', async () => {
        const before = {
            at: 1,
            accounts: [{ playlistId: 'other', movies: [9], series: [] }],
        };
        localStorage.setItem('xtream-new-titles-list', JSON.stringify(before));
        const update = () =>
            done([
                { ...catalog('movie', 3), addedIds: [31, 32, 33] },
                { ...catalog('series', 1), addedIds: [41] },
            ] as XtreamCatalogUpdateTypeOutcome[]);

        // Five English wrestling shows and nothing else: nothing new to him.
        language.count.mockResolvedValueOnce({ movies: 0, series: 0 });
        updateAccount.mockResolvedValueOnce(update());
        await service.refresh(createPlaylistMeta(), reporter);
        expect(language.count).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({ types: expect.any(Array) })
        );
        expect(textesAffiches()).toEqual([
            `Mise à jour de ${NAME}…`,
            UPDATED_ALONE,
        ]);
        expect(readXtreamNewTitlesList(localStorage)).toEqual(before);

        // One French film of the four: said alone; the page keeps the four.
        language.count.mockResolvedValueOnce({ movies: 1, series: 0 });
        updateAccount.mockResolvedValueOnce(update());
        await service.refresh(createPlaylistMeta(), reporter);
        expect(dernierAppel()[0]).toBe(`${NAME} est à jour : 1 nouveau film`);
        expect(readXtreamNewTitlesList(localStorage)?.accounts).toEqual([
            { playlistId: 'playlist-1', movies: [31, 32, 33], series: [41] },
        ]);
    });

    it('says « est à jour. » alone, 3 s and no button, when no film or series is new: nothing, channels only, or a catalog a guard kept', async () => {
        const nothingNew = [
            done([]),
            done([catalog('live', 40), catalog('movie', 0)]),
            done([
                catalog('movie', 5, false),
                catalog('series', 2, false),
                { type: 'live', downloaded: false },
            ]),
        ];
        for (const answer of nothingNew) {
            snackBar.open.mockClear();
            updateAccount.mockResolvedValueOnce(answer);

            await service.refresh(createPlaylistMeta(), reporter);

            expect(dernierAppel()).toEqual([
                UPDATED_ALONE,
                undefined,
                { duration: 3000 },
            ]);
            expect(snackBar.open).toHaveBeenCalledTimes(2);
        }
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('says, each time, what that « Préparer » added: the second one often nothing', async () => {
        updateAccount
            .mockResolvedValueOnce(done(THREE_FILMS_ONE_SERIES))
            .mockResolvedValueOnce(done([catalog('movie', 0)]))
            .mockResolvedValueOnce(done([catalog('series', 1)]));

        for (let run = 0; run < 3; run++)
            await service.refresh(createPlaylistMeta(), reporter);

        expect(textesAffiches()).toEqual([
            `Mise à jour de ${NAME}…`,
            `${NAME} est à jour : ${NOUVEAUTES}`,
            `Mise à jour de ${NAME}…`,
            UPDATED_ALONE,
            `Mise à jour de ${NAME}…`,
            `${NAME} est à jour : 1 nouvelle série`,
        ]);
    });

    it('announces nothing when a list came back too short: its offer to apply it anyway stays the message', async () => {
        // Direct's list too short, kept; Films and Séries updated.
        updateAccount.mockResolvedValueOnce(
            done(
                [
                    catalog('live', 0, false),
                    catalog('movie', 3),
                    catalog('series', 1),
                ],
                { shrunk: ['live'] }
            )
        );

        await service.refresh(createPlaylistMeta(), reporter);

        expect(textesAffiches().some((t) => t.includes(NOUVEAUTES))).toBe(
            false
        );
        expect(textesAffiches()).not.toContain(UPDATED_ALONE);
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('announces nothing when a list could not be read; « gardé tel quel » is said only when none was (Hugo #3070)', async () => {
        const lost = { type: 'live', downloaded: false } as const;
        const kept = catalog('series', 0, false);
        const answers: [XtreamCatalogUpdateTypeOutcome[], string][] = [
            [
                [lost, catalog('movie', 3), catalog('series', 1)],
                'NOT_READ_PARTLY',
            ],
            [[lost, catalog('movie', 3), kept], 'NOT_READ_PARTLY'],
            [[lost, { type: 'movie', downloaded: false }, kept], 'NOT_READ'],
        ];
        for (const [types, said] of answers) {
            snackBar.open.mockClear();
            updateAccount.mockResolvedValueOnce(
                done(types, { updateDate: undefined })
            );

            await service.refresh(createPlaylistMeta(), reporter);

            expect(textesAffiches()).toEqual([
                `Mise à jour de ${NAME}…`,
                `HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.${said}`,
            ]);
        }
    });

    it('announces nothing while a ticked type is still to import: its import follows', async () => {
        const item = createPlaylistMeta({
            xtreamContentTypes: ['live', 'movie', 'series'],
        });
        // Direct's import failed; Films and Séries updated in place.
        getXtreamImportStatus.mockImplementation((_id: string, type: string) =>
            Promise.resolve(type === 'live' ? 'failed' : 'completed')
        );
        updateAccount.mockResolvedValueOnce(
            done([catalog('movie', 3), catalog('series', 1)])
        );

        await service.refresh(item, reporter);

        expect(updateAccount).toHaveBeenCalledTimes(1);
        expect(textesAffiches().some((t) => t.includes(NOUVEAUTES))).toBe(
            false
        );
        // « Mise à jour… », then Direct's import says it started.
        expect(textesAffiches()[0]).toBe(`Mise à jour de ${NAME}…`);
        expect(textesAffiches()).toHaveLength(2);
        expect(textesAffiches()).not.toContain(UPDATED_ALONE);
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('announces nothing when the update failed or did not run', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        updateAccount
            .mockRejectedValueOnce(new TypeError('offline'))
            .mockResolvedValueOnce({ status: 'skipped', reason: 'busy' })
            .mockResolvedValueOnce({ status: 'skipped', reason: 'not-xtream' });

        for (let run = 0; run < 3; run++)
            await service.refresh(createPlaylistMeta(), reporter);

        expect(textesAffiches().some((t) => t.includes('est à jour'))).toBe(
            false
        );
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    describe('the searches he waits for (4-15, idea 15)', () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

        it('« à jour » first, alone or with its new titles; the app runs the account’s waited searches, and says them once that message is gone', async () => {
            afterUpdate = jest.fn();
            const nothingNew = done([catalog('live', 2)]);
            updateAccount
                .mockResolvedValueOnce(nothingNew)
                .mockResolvedValueOnce(done(THREE_FILMS_ONE_SERIES));

            await service.refresh(createPlaylistMeta(), reporter);

            expect(textesAffiches()[1]).toBe(UPDATED_ALONE);
            expect(afterUpdate).toHaveBeenCalledTimes(1);
            const [playlistId, outcome, shown] = afterUpdate.mock.calls[0];
            expect(playlistId).toBe('playlist-1');
            expect(outcome).toBe(
                (nothingNew as { outcome: XtreamCatalogUpdateOutcome }).outcome
            );
            let over = false;
            void shown.then(() => (over = true));
            await settle();
            expect(over).toBe(false);
            dismissals[1].next({ dismissedByAction: false });
            await settle();
            expect(over).toBe(true);

            await service.refresh(createPlaylistMeta(), reporter);
            expect(textesAffiches()[3]).toBe(
                `${NAME} est à jour : ${NOUVEAUTES}`
            );
            expect(afterUpdate).toHaveBeenCalledTimes(2);
            let newOver = false;
            void afterUpdate.mock.calls[1][2].then(() => (newOver = true));
            await settle();
            expect(newOver).toBe(false);
            // « Voir » closes it too: the arrivals follow.
            dismissals[3].next({ dismissedByAction: true });
            await settle();
            expect(newOver).toBe(true);
        });

        it('nothing run when « Préparer » did not end « à jour »: a list too short, unread, or an import to follow', async () => {
            afterUpdate = jest.fn();
            updateAccount
                .mockResolvedValueOnce(
                    done([catalog('movie', 3, false)], { shrunk: ['movie'] })
                )
                .mockResolvedValueOnce(
                    done([catalog('movie', 3)], { updateDate: undefined })
                );

            await service.refresh(createPlaylistMeta(), reporter);
            await service.refresh(createPlaylistMeta(), reporter);

            expect(updateAccount).toHaveBeenCalledTimes(2);
            expect(afterUpdate).not.toHaveBeenCalled();
        });
    });
});
