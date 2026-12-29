import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    MatSnackBar,
    type MatSnackBarConfig,
    type MatSnackBarDismiss,
} from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    DashboardUpcomingService,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardClearedToastComponent,
    type DashboardClearedToastData,
} from './dashboard-cleared-toast.component';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import type { DashboardRailActionSelection } from './dashboard-rail.component';
import {
    CLEAR_RECENT_UNDO_MS,
    WorkspaceDashboardRailsComponent,
} from './workspace-dashboard-rails.component';

// Removing from « Reprendre » and « En direct », one card or the whole row
// (Hugo, 17 Nov 2026 at 21:31: « un bouton sup pour les films/series dans
// reprendre soit pour tout ou pour chaque […] pareil pour direct »), and
// never a position (21:34: « NE jamais sup la progression »).
describe('dashboard « Tout retirer » and the ⋮ of « En direct »', () => {
    const recent = (
        id: number,
        type: 'live' | 'movie' | 'series'
    ): GlobalRecentItem => ({
        id,
        category_id: 1,
        title: `Title ${id}`,
        viewed_at: `2026-11-17T20:0${id % 10}:00.000Z`,
        poster_url: '',
        xtream_id: 100 + id,
        type,
        playlist_id: 'p1',
        playlist_name: 'Mock Xtream Portal',
        source: 'xtream',
    });

    /** A toast the page opened, and the way it closes. */
    interface OpenedToast {
        component: unknown;
        config: MatSnackBarConfig<DashboardClearedToastData>;
        dismissed: Subject<MatSnackBarDismiss>;
    }

    /** What « Retirer » answers, for its « Annuler » (C346 a). */
    type HiddenUndo = Awaited<
        ReturnType<DashboardDataService['hideHeldGlobalRecentItems']>
    >;
    const UNDO: HiddenUndo = {
        local: ['m3u-mark'],
        shared: [{ account: 'p1', title: 'movie:101', before: 0, wrote: 1 }],
    };

    function build(options: {
        history: GlobalRecentItem[];
        continueWatching: GlobalRecentItem[];
        hideHeld?: jest.Mock;
        undoHidden?: jest.Mock;
        /** What "French only" hides of each row here (C426 A). */
        languageHidden?: Partial<
            Record<'continue-watching' | 'live', GlobalRecentItem[]>
        >;
    }) {
        const history = signal(options.history);
        const data = {
            xtreamPlaylistCount: signal(1),
            xtreamRecentlyAddedMovies: signal([]),
            xtreamRecentlyAddedSeries: signal([]),
            globalRecentItems: history,
            globalRecentVodItems: () =>
                history().filter((item) => item.type !== 'live'),
            globalRecentLiveItems: () =>
                history().filter((item) => item.type === 'live'),
            globalFavoriteLiveItems: signal([]),
            // R4: no Xtream account, so no channel asked in the background.
            playlists: signal([]),
            continueWatchingItems: signal(options.continueWatching),
            getPlaybackPositionForItem: () => null,
            getRecentItemLink: () => ['/workspace'],
            getRecentItemDetailNavigationState: () => undefined,
            hasNewEpisode: () => false,
            getRecentItemResumeNavigation: () => null,
            removeGlobalRecentItem: jest.fn().mockResolvedValue(undefined),
            holdGlobalRecentItems: jest.fn(),
            releaseGlobalRecentItems: jest.fn(),
            hideHeldGlobalRecentItems:
                options.hideHeld ?? jest.fn().mockResolvedValue(UNDO),
            undoHiddenGlobalRecentItems: options.undoHidden ?? jest.fn(),
            languageHiddenRecentRailItems: jest.fn(
                (rail: 'continue-watching' | 'live'): GlobalRecentItem[] =>
                    options.languageHidden?.[rail] ?? []
            ),
            reloadGlobalRecentItems: jest.fn(),
            reloadGlobalFavorites: jest.fn(),
        };
        const dialog = { openConfirmDialog: jest.fn() };
        const toasts: OpenedToast[] = [];
        const snackBar = {
            open: jest.fn(),
            openFromComponent: jest.fn(
                (
                    component: unknown,
                    config: MatSnackBarConfig<DashboardClearedToastData>
                ) => {
                    const dismissed = new Subject<MatSnackBarDismiss>();
                    toasts.push({ component, config, dismissed });
                    return { afterDismissed: () => dismissed };
                }
            ),
        };
        const giveSeedsBack = jest.fn();
        const recommendations = {
            keepAsSeeds: jest.fn(() => giveSeedsBack),
        };
        TestBed.configureTestingModule({
            providers: [
                ...[
                    Router,
                    WORKSPACE_SHELL_ACTIONS,
                    RuntimeCapabilitiesService,
                    DashboardTrendingService,
                    SettingsStore,
                    DashboardUpcomingService,
                ].map((provide) => ({ provide, useValue: {} })),
                {
                    provide: DashboardRecommendationsService,
                    useValue: recommendations,
                },
                { provide: DialogService, useValue: dialog },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        instant: (key: string, params?: { count?: number }) =>
                            params?.count === undefined
                                ? key
                                : `${key}|${params.count}`,
                    },
                },
                { provide: DashboardDataService, useValue: data },
                {
                    provide: DashboardLiveEpgPresenter,
                    useValue: { connect: jest.fn() },
                },
            ],
        });
        const component = TestBed.runInInjectionContext(
            () => new WorkspaceDashboardRailsComponent()
        );
        return {
            component,
            data,
            dialog,
            snackBar,
            toasts,
            recommendations,
            giveSeedsBack,
        };
    }

    /** The toast's 10 s ran out, or its cross closed it. */
    const lapse = (toast: OpenedToast) => {
        toast.dismissed.next({ dismissedByAction: false });
        toast.dismissed.complete();
    };

    /** Its « Annuler ». */
    const undo = (toast: OpenedToast) => {
        toast.dismissed.next({ dismissedByAction: true });
        toast.dismissed.complete();
    };

    afterEach(() => TestBed.resetTestingModule());

    const confirmOf = (dialog: { openConfirmDialog: jest.Mock }) =>
        dialog.openConfirmDialog.mock.calls[0][0] as {
            title: string;
            message: string;
            confirmLabel: string;
            tone: string;
            onConfirm: () => void;
        };

    // Microtasks only: a timer would let the page's effects run, which this
    // test does not stand up.
    const flush = async () => {
        for (let turn = 0; turn < 5; turn++) {
            await Promise.resolve();
        }
    };

    it('gives each channel of « En direct » one action: remove from history', () => {
        const { component } = build({
            history: [recent(1, 'live'), recent(2, 'live')],
            continueWatching: [],
        });

        const cards = component.recentLiveCards();
        expect(cards).toHaveLength(2);
        for (const card of cards) {
            expect(card.actions?.map((action) => action.id)).toEqual([
                'remove-from-history',
            ]);
            expect(card.actions?.[0].destructive).toBe(true);
        }
    });

    // 5-ACCUEIL-RETIRER-UNE-CARTE-AU-CLIC-F4: its card waited for the write,
    // then for the whole history read again.
    it.each([true, false])(
        'takes the one channel whose ⋮ was used off at once, held until its removal is over (saved: %s)',
        async (saved) => {
            const live = [recent(1, 'live'), recent(2, 'live')];
            const { component, data, snackBar } = build({
                history: live,
                continueWatching: [],
            });
            let over: () => void = () => undefined;
            data.removeGlobalRecentItem.mockReturnValue(
                new Promise<void>((resolve, reject) => {
                    over = () =>
                        saved ? resolve() : reject(new Error('disk full'));
                })
            );
            const card = component.recentLiveCards()[1];

            component.onRecentLiveActionSelected({
                card,
                action: card.actions?.[0],
            } as DashboardRailActionSelection);

            expect(data.holdGlobalRecentItems).toHaveBeenCalledWith([live[1]]);
            expect(data.removeGlobalRecentItem).toHaveBeenCalledTimes(1);
            expect(data.removeGlobalRecentItem).toHaveBeenCalledWith(live[1]);
            await flush();
            expect(data.releaseGlobalRecentItems).not.toHaveBeenCalled();

            over();
            await flush();
            expect(data.releaseGlobalRecentItems).toHaveBeenCalledWith([
                live[1],
            ]);
            expect(snackBar.open).toHaveBeenCalledTimes(saved ? 0 : 1);
        }
    );

    // The old Aurora's message after « Vider » (`accueil.md` 602-603, Hugo,
    // 24 Nov 2026 at 13:31: « il n'y a pas de bouton « Annuler » comme dans
    // l'ancienne app »): « Retiré de l'Accueil », how many, « Annuler », 10 s.
    it('asks first, then takes every channel of « En direct » off the Home page, with « Annuler » for 10 s', async () => {
        const live = [recent(1, 'live'), recent(2, 'live'), recent(3, 'live')];
        const film = recent(4, 'movie');
        const { component, data, dialog, snackBar, toasts } = build({
            history: [...live, film],
            continueWatching: [film],
        });

        component.confirmClearRecentRail('live');

        expect(data.holdGlobalRecentItems).not.toHaveBeenCalled();
        const confirm = confirmOf(dialog);
        expect(confirm.tone).toBe('destructive');
        expect(confirm.title).toBe('WORKSPACE.DASHBOARD.CLEAR_LIVE_TITLE');
        expect(confirm.message).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_LIVE_MESSAGE_OTHER|3'
        );
        // The old question's « Retirer », not the row's « Vider ».
        expect(confirm.confirmLabel).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_ROW_CONFIRM'
        );

        confirm.onConfirm();
        await flush();

        expect(data.holdGlobalRecentItems).toHaveBeenCalledWith(live);
        expect(toasts).toHaveLength(1);
        expect(toasts[0].component).toBe(DashboardClearedToastComponent);
        expect(toasts[0].config).toEqual({
            data: {
                message: 'WORKSPACE.DASHBOARD.CLEARED_TITLE',
                detail: 'WORKSPACE.DASHBOARD.CLEARED_CHANNELS_OTHER|3',
                undoLabel: 'PORTALS.MULTI_SOURCE.UNDO',
                closeLabel: 'CLOSE',
            },
            duration: 10_000,
            panelClass: ['app-toast', 'app-toast--success'],
        });
        expect(CLEAR_RECENT_UNDO_MS).toBe(10_000);
        // C346 a (Hugo, 4 Dec 2026 at 02:54): hidden at once, held first —
        // the other device follows within seconds, not after the 10 s.
        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledWith(live);
        expect(
            data.holdGlobalRecentItems.mock.invocationCallOrder[0]
        ).toBeLessThan(
            data.hideHeldGlobalRecentItems.mock.invocationCallOrder[0]
        );
        expect(data.removeGlobalRecentItem).not.toHaveBeenCalled();

        lapse(toasts[0]);
        await flush();

        // Its 10 s gone: nothing more written, nothing given back.
        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.undoHiddenGlobalRecentItems).not.toHaveBeenCalled();
        // C137 b (Hugo, 25 Nov 2026 at 15:52): hidden from the Home page,
        // nothing erased from the history.
        expect(data.removeGlobalRecentItem).not.toHaveBeenCalled();
        expect(data.releaseGlobalRecentItems).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('takes from « Reprendre » exactly what the row holds: no channel, no finished title', async () => {
        const inProgress = [recent(1, 'movie'), recent(2, 'series')];
        const finished = recent(3, 'movie');
        const channel = recent(4, 'live');
        const { component, data, dialog, toasts } = build({
            history: [...inProgress, finished, channel],
            continueWatching: inProgress,
        });

        component.confirmClearRecentRail('continue-watching');
        const confirm = confirmOf(dialog);
        expect(confirm.title).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_TITLE'
        );
        expect(confirm.message).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_MESSAGE_OTHER|2'
        );
        confirm.onConfirm();
        await flush();

        expect(data.holdGlobalRecentItems).toHaveBeenCalledWith(inProgress);
        expect(toasts[0].config.data?.detail).toBe(
            'WORKSPACE.DASHBOARD.CLEARED_TITLES_OTHER|2'
        );
        lapse(toasts[0]);
        await flush();

        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledWith(inProgress);
    });

    // C426 A (the 5's night decision, 9 Dec 2026; Hugo, 02:30: « les titres
    // etrangers ne sont pas envoye vers l'autre pc ducoup l'un dans accueil
    // j'ai encore les titres etrangers »): what "French only" hides here
    // goes with the row — the other device shows it —, counted as before.
    it('also takes what "French only" hides of the row, for the other device, and counts what the row showed', async () => {
        const film = recent(1, 'movie');
        const channel = recent(2, 'live');
        const foreignSeries = { ...recent(3, 'series'), title: 'AR - Bab' };
        const foreignChannel = { ...recent(4, 'live'), title: '|DE| ARD' };
        const { component, data, dialog, toasts, recommendations } = build({
            history: [film, channel],
            continueWatching: [film],
            languageHidden: {
                'continue-watching': [foreignSeries],
                live: [foreignChannel],
            },
        });

        component.confirmClearRecentRail('continue-watching');
        expect(confirmOf(dialog).message).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_MESSAGE_ONE|1'
        );
        confirmOf(dialog).onConfirm();
        await flush();

        expect(data.languageHiddenRecentRailItems).toHaveBeenCalledWith(
            'continue-watching'
        );
        expect(recommendations.keepAsSeeds).toHaveBeenCalledWith([
            film,
            foreignSeries,
        ]);
        expect(data.holdGlobalRecentItems).toHaveBeenCalledWith([
            film,
            foreignSeries,
        ]);
        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledWith([
            film,
            foreignSeries,
        ]);
        expect(toasts[0].config.data?.detail).toBe(
            'WORKSPACE.DASHBOARD.CLEARED_TITLES_ONE|1'
        );
        // « Annuler » gives every mark back, the hidden ones included.
        undo(toasts[0]);
        await flush();
        expect(data.undoHiddenGlobalRecentItems).toHaveBeenCalledWith(UNDO);

        component.confirmClearRecentRail('live');
        dialog.openConfirmDialog.mock.calls[1][0].onConfirm();
        await flush();
        expect(data.languageHiddenRecentRailItems).toHaveBeenLastCalledWith(
            'live'
        );
        expect(data.hideHeldGlobalRecentItems).toHaveBeenLastCalledWith([
            channel,
            foreignChannel,
        ]);
        expect(toasts[1].config.data?.detail).toBe(
            'WORKSPACE.DASHBOARD.CLEARED_CHANNELS_ONE|1'
        );
    });

    it('says « 1 titre commencé » and « 1 chaîne » for one', async () => {
        const film = recent(1, 'movie');
        const channel = recent(2, 'live');
        const { component, dialog, toasts } = build({
            history: [film, channel],
            continueWatching: [film],
        });

        component.confirmClearRecentRail('continue-watching');
        expect(confirmOf(dialog).message).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_MESSAGE_ONE|1'
        );
        confirmOf(dialog).onConfirm();
        component.confirmClearRecentRail('live');
        expect(dialog.openConfirmDialog.mock.calls[1][0].message).toBe(
            'WORKSPACE.DASHBOARD.CLEAR_LIVE_MESSAGE_ONE|1'
        );
        dialog.openConfirmDialog.mock.calls[1][0].onConfirm();
        await flush();

        expect(toasts.map((toast) => toast.config.data?.detail)).toEqual([
            'WORKSPACE.DASHBOARD.CLEARED_TITLES_ONE|1',
            'WORKSPACE.DASHBOARD.CLEARED_CHANNELS_ONE|1',
        ]);
    });

    it('gives every title back on « Annuler », and removes nothing', async () => {
        const inProgress = [recent(1, 'movie'), recent(2, 'series')];
        const { component, data, dialog, snackBar, toasts, giveSeedsBack } =
            build({
                history: inProgress,
                continueWatching: inProgress,
            });

        component.confirmClearRecentRail('continue-watching');
        confirmOf(dialog).onConfirm();
        await flush();
        undo(toasts[0]);
        await flush();

        // C346 a: what « Retirer » wrote is taken back — on both devices.
        expect(data.undoHiddenGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.undoHiddenGlobalRecentItems).toHaveBeenCalledWith(UNDO);
        expect(giveSeedsBack).toHaveBeenCalledTimes(1);
        expect(data.hideHeldGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.removeGlobalRecentItem).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('waits for the marks when « Annuler » comes before them, then takes them back', async () => {
        const film = recent(1, 'movie');
        let written: ((undo: HiddenUndo) => void) | undefined;
        const { component, data, dialog, toasts } = build({
            history: [film],
            continueWatching: [film],
            hideHeld: jest.fn(
                () =>
                    new Promise<HiddenUndo>((resolve) => {
                        written = resolve;
                    })
            ),
        });

        component.confirmClearRecentRail('continue-watching');
        confirmOf(dialog).onConfirm();
        await flush();
        undo(toasts[0]);
        await flush();
        expect(data.undoHiddenGlobalRecentItems).not.toHaveBeenCalled();

        written?.(UNDO);
        await flush();
        expect(data.undoHiddenGlobalRecentItems).toHaveBeenCalledTimes(1);
        expect(data.undoHiddenGlobalRecentItems).toHaveBeenCalledWith(UNDO);
    });

    // Emptying « Reprendre » must not take « Parce que vous avez regardé… »
    // with it (Hugo, 18 Nov 2026 at 02:23: « les trucs dans reprendre ne doit
    // pas faire disparaitre la 4eme categorie »): its seeds are kept first.
    it('keeps what « Tout retirer » takes out of « Reprendre » as seeds, before it leaves the row', async () => {
        const inProgress = [recent(1, 'movie'), recent(2, 'series')];
        const { component, data, dialog, toasts, recommendations } = build({
            history: inProgress,
            continueWatching: inProgress,
        });

        component.confirmClearRecentRail('continue-watching');
        expect(recommendations.keepAsSeeds).not.toHaveBeenCalled();
        confirmOf(dialog).onConfirm();
        await flush();

        expect(recommendations.keepAsSeeds).toHaveBeenCalledWith(inProgress);
        expect(
            recommendations.keepAsSeeds.mock.invocationCallOrder[0]
        ).toBeLessThan(data.holdGlobalRecentItems.mock.invocationCallOrder[0]);
        lapse(toasts[0]);
        await flush();
        expect(recommendations.keepAsSeeds).toHaveBeenCalledTimes(1);
    });

    it('keeps the one title its ⋮ takes out of « Reprendre » as a seed, before removing it', () => {
        const film = recent(1, 'movie');
        const { component, data, recommendations } = build({
            history: [film],
            continueWatching: [film],
        });

        component.onContinueWatchingActionSelected({
            card: {
                id: `recent-${film.id}-${film.playlist_id}-${film.viewed_at}`,
            },
            action: { id: 'remove-from-history' },
        } as DashboardRailActionSelection);

        expect(recommendations.keepAsSeeds).toHaveBeenCalledWith([film]);
        expect(data.removeGlobalRecentItem).toHaveBeenCalledWith(film);
        expect(
            recommendations.keepAsSeeds.mock.invocationCallOrder[0]
        ).toBeLessThan(data.removeGlobalRecentItem.mock.invocationCallOrder[0]);
        expect(
            recommendations.keepAsSeeds.mock.invocationCallOrder[0]
        ).toBeLessThan(data.holdGlobalRecentItems.mock.invocationCallOrder[0]);
    });

    it('keeps no seed when « En direct » is emptied: a channel seeds nothing', async () => {
        const live = [recent(1, 'live')];
        const { component, dialog, recommendations } = build({
            history: live,
            continueWatching: [],
        });

        component.confirmClearRecentRail('live');
        confirmOf(dialog).onConfirm();
        await flush();

        expect(recommendations.keepAsSeeds).not.toHaveBeenCalled();
    });

    it('asks nothing when the row is already empty', () => {
        const { component, dialog } = build({
            history: [recent(1, 'movie')],
            continueWatching: [],
        });

        component.confirmClearRecentRail('live');
        component.confirmClearRecentRail('continue-watching');

        expect(dialog.openConfirmDialog).not.toHaveBeenCalled();
    });

    it('says so at once when hiding fails; « Annuler » then has nothing to take back', async () => {
        const { component, data, dialog, snackBar, toasts } = build({
            history: [recent(1, 'live')],
            continueWatching: [],
            hideHeld: jest.fn().mockRejectedValue(new Error('write failed')),
        });

        component.confirmClearRecentRail('live');
        confirmOf(dialog).onConfirm();
        await flush();

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'WORKSPACE.DASHBOARD.ACTION_FAILED',
            undefined,
            { duration: 5000 }
        );
        undo(toasts[0]);
        await flush();
        expect(data.undoHiddenGlobalRecentItems).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledTimes(1);
    });

    it('says so when « Annuler » cannot be saved', async () => {
        const { component, dialog, snackBar, toasts } = build({
            history: [recent(1, 'live')],
            continueWatching: [],
            undoHidden: jest.fn(() => {
                throw new Error('storage full');
            }),
        });

        component.confirmClearRecentRail('live');
        confirmOf(dialog).onConfirm();
        await flush();
        expect(snackBar.open).not.toHaveBeenCalled();
        undo(toasts[0]);
        await flush();

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'WORKSPACE.DASHBOARD.ACTION_FAILED',
            undefined,
            { duration: 5000 }
        );
    });
});
