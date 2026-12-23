import {
    DestroyRef,
    effect,
    inject,
    runInInjectionContext,
    untracked,
    type EnvironmentInjector,
    type Injector,
    type Signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    countXtreamNewTitles,
    keepXtreamNewTitles,
    LazySnackBar,
    SettingsStore,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitleIds,
    XtreamNewTitlesLanguage,
    xtreamNewTitlesText,
    type XtreamNewTitles,
    type XtreamNewTitlesAccount,
} from '@iptvnator/services';
import {
    XTREAM_DAILY_UPDATE_MS,
    XTREAM_IN_USE_UPDATE_MS,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type { PlaylistMetaUpdate } from '@iptvnator/shared/interfaces';
import { WaitedSearchesService } from '@iptvnator/portal/shared/data-access';
import {
    XTREAM_DATA_SOURCE,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { filter, firstValueFrom, type Observable } from 'rxjs';
import { followUse } from './xtream-daily-update-in-use';
import {
    openXtreamNewTitlesToast,
    XtreamNewTitlesAnnouncer,
} from './xtream-new-titles-notice';
import { periodFor } from './xtream-update-period';
import {
    checkAfterUpdate,
    queueWaitedArrivals,
} from './xtream-waited-arrivals';

/**
 * The new titles' count, text and « Voir » live in `@iptvnator/services`
 * since « Préparer » announces them too (C322 A; its toast keeps 15 s, his
 * own click before it); this file still offers them to its readers.
 */
export {
    countXtreamNewTitles,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitlesText,
    type XtreamNewTitles,
};

/** Long enough to be read: nothing to click, nothing changed. */
const SHRUNK_TOAST_MS = 10_000;

/**
 * 3R-NOUVEAUTES-AUTO (C251 b; Hugo, 1 Dec 2026: « il se fait automatiquement
 * des quil y a du nouveau contenu? CAR JE crois quil le fait 1 fois par jours
 * au lancement »): while the app stays open, a pass every 30 min after the
 * launch's. Each one reads the accounts again and updates those due only:
 * every 6 h since choice 1 b (3R-NOUVEAUTES-6H, `XTREAM_DAILY_UPDATE_MS`).
 */
export const XTREAM_UPDATE_CHECK_MS = 30 * 60 * 1000;

/**
 * How long nothing must have played before an account's update starts, or
 * its lists reload (« sauf sil est entrain de lire un film.serieou direct »):
 * between two episodes that follow, or two channels, nothing slips in.
 */
export const XTREAM_UPDATE_IDLE_SETTLE_MS = 60_000;

/**
 * 3R-NOUVEAUTES-RETOUR-TOUT-DE-SUITE (C388 A; Hugo, 7 Dec 2026: « apres le
 * film moyen qu'elle est revenu mais apres X min alors qu'elle peut revenir
 * tout de suite en vrai »; « Pour la notif des nouveautés, elle revient dès
 * que je ferme le lecteur. »): how long nothing must have played before the
 * new titles' toast shows, first or back after a playback. Not at once: a
 * film started again right away, or an episode that follows — should the
 * list of what plays be empty a moment between the two —, never makes it
 * flicker. An account's update keeps {@link XTREAM_UPDATE_IDLE_SETTLE_MS}.
 */
export const XTREAM_TOAST_RETURN_SETTLE_MS = 2_000;

/**
 * The longest an account that keeps failing sits out, in passes: the
 * update's period (6 h) — never later than an account read in full.
 */
const RETRY_MAX_PASSES = XTREAM_DAILY_UPDATE_MS / XTREAM_UPDATE_CHECK_MS;

/**
 * What the passes remember while the app stays open. An account whose list
 * could not be read in full — its provider down, a list much shorter than
 * its catalog — stays due (its day is not written): tried again at the next
 * pass, then 1 h, 2 h, 4 h… later, at most 6 h — never a download every
 * 30 min while its provider fails; and its « liste raccourcie » is said
 * once, as at a launch. The new titles wait here for their toast, and join
 * it while it shows (`XtreamNewTitlesAnnouncer`).
 */
export class XtreamPassMemory extends XtreamNewTitlesAnnouncer {
    private readonly failures = new Map<
        string,
        { readonly count: number; skip: number }
    >();
    private readonly shrunkSaid = new Set<string>();

    /** False while the account sits out the passes its failures earned. */
    mayTry(id: string): boolean {
        const failure = this.failures.get(id);
        if (!failure || failure.skip === 0) return true;
        failure.skip -= 1;
        return false;
    }

    /**
     * As {@link mayTry}, without counting a pass: a pass out of the 30 min
     * rhythm (a screen opened) never shortens a failing account's wait.
     */
    waiting(id: string): boolean {
        return (this.failures.get(id)?.skip ?? 0) > 0;
    }

    failed(id: string): void {
        const count = (this.failures.get(id)?.count ?? 0) + 1;
        this.failures.set(id, {
            count,
            skip: Math.min(2 ** (count - 1), RETRY_MAX_PASSES) - 1,
        });
    }

    /** Read in full: its failures and its toast are over. */
    forget(id: string): void {
        this.failures.delete(id);
        this.shrunkSaid.delete(id);
    }

    /** True the first time only, until the account is read in full. */
    firstShrunk(id: string): boolean {
        if (this.shrunkSaid.has(id)) return false;
        this.shrunkSaid.add(id);
        return true;
    }
}

/** What the runtime reads of a toast (Material's `MatSnackBarRef`). */
interface Toast {
    onAction(): Observable<void>;
    afterDismissed(): Observable<unknown>;
}

/** Resolves once the toast is gone — at once when none opened. */
function gone(toast: Toast | null | undefined): Promise<void> {
    if (!toast) return Promise.resolve();
    return firstValueFrom(toast.afterDismissed()).then(
        () => undefined,
        () => undefined
    );
}

type IdleScheduler = (run: () => void, options?: { timeout: number }) => number;

/**
 * Loaded once the preload's delay is over (`provideXtreamDailyUpdate`): the
 * update starts when the renderer has a moment, at most 10 s later, in the
 * app's injection context; then a pass every {@link XTREAM_UPDATE_CHECK_MS}
 * while the app stays open — never two at once, none offline, none once the
 * app's injector is destroyed. Here, not in the trigger: the startup files
 * carry none of it (R-octets-initiaux).
 */
export function startXtreamDailyUpdate(injector: EnvironmentInjector): void {
    // An older preload, without the update: nothing to call.
    if (!window.electron?.xtreamUpdateCatalog) return;
    // What plays is followed from now on: a film stopped a moment before a
    // pass still counts.
    void followPlayback(injector).catch(() => undefined);
    const whenQuiet = () => whenNothingPlays(injector);
    const whenPlayerClosed = () =>
        followPlayback(injector).then((follower) =>
            follower.whenQuiet(XTREAM_TOAST_RETURN_SETTLE_MS)
        );
    const whenPlaying = () => whenSomethingPlays(injector);
    const memory = new XtreamPassMemory();
    let running = false;
    let stopped = false;
    // 3R-NOUVEAUTES-1H-USAGE (C369 c): opening the app is using it.
    const use = followUse(injector, Date.now());
    const settings = injector.get(SettingsStore);
    const run = (extra = false) => {
        // A pass still running — an account waiting for a film, a long
        // download — lets the next check go by: never two at once.
        if (running || stopped) return;
        running = true;
        // « Nouveautés » (3R-NOUVEAUTES-REGLAGE), read at each pass: a new
        // choice applies at the next one, without a restart.
        const period = periodFor(
            settings.xtreamUpdatePeriod?.(),
            Date.now() - use.last() < XTREAM_IN_USE_UPDATE_MS
        );
        void runInInjectionContext(injector, () =>
            runXtreamDailyUpdate({
                whenNothingPlays: whenQuiet,
                whenPlayerClosed,
                whenSomethingPlays: whenPlaying,
                memory,
                period,
                extra,
            })
        )
            .catch((error: unknown) =>
                console.warn(
                    '[Xtream daily update] Not started:',
                    error instanceof Error ? error.name : 'error'
                )
            )
            .finally(() => {
                running = false;
            });
    };
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    if (idle) idle(() => run(), { timeout: 10_000 });
    else setTimeout(() => run(), 0);
    const timer = setInterval(() => {
        // Offline, the pass does nothing: the next one tries again.
        if (!navigator.onLine) return;
        run();
    }, XTREAM_UPDATE_CHECK_MS);
    // 4-26 (idea 6, Hugo: « le catalogue se recharge seul quand internet
    // revient »): the network back, the pass skipped offline runs at once,
    // not at the next check.
    const networkBack = () => run();
    window.addEventListener('online', networkBack);
    // The dashboard, the films, the series or « Nouveautés » opened (each
    // time), or clicked or typed in and not left within 3 s (once a minute
    // at most; `followUse`): an account read an hour ago is updated now, in
    // the background, the screen kept.
    use.onScreen(() => {
        if (navigator.onLine) run(true);
    });
    injector.get(DestroyRef).onDestroy(() => {
        stopped = true;
        clearInterval(timer);
        window.removeEventListener('online', networkBack);
        use.stop();
    });
}

/** What the runtime hands each pass (3R-NOUVEAUTES-AUTO). */
export interface XtreamDailyUpdateOptions {
    /**
     * Nothing played for a minute: awaited before each account's update,
     * then by its lists' reload and its toasts — a film may start while it
     * downloads.
     */
    readonly whenNothingPlays?: () => Promise<void>;
    /**
     * Nothing plays for {@link XTREAM_TOAST_RETURN_SETTLE_MS}: awaited by the
     * new titles' toast, first shown or back after a playback (C388 A).
     */
    readonly whenPlayerClosed?: () => Promise<void>;
    /** Something plays: the new titles' toast on screen goes (C369 2 B). */
    readonly whenSomethingPlays?: () => Promise<void>;
    /**
     * The failures, the toasts and the new titles waiting for theirs, of the
     * passes before, while the app stays open.
     */
    readonly memory?: XtreamPassMemory;
    /**
     * How long an account read in full waits (3R-NOUVEAUTES-1H-USAGE):
     * {@link XTREAM_DAILY_UPDATE_MS} unless said; at each pass, his choice
     * in « Nouveautés » (`periodFor`, 3R-NOUVEAUTES-REGLAGE).
     */
    readonly period?: number;
    /**
     * A pass out of the 30 min rhythm (a screen opened): a failing
     * account's wait is read, never counted down (`XtreamPassMemory.waiting`).
     */
    readonly extra?: boolean;
}

/**
 * R5 (C207 b): every Xtream account due — not updated for 6 h (choice 1 b) —
 * in turn, one at a time. An account read in full waits 6 h; one whose list
 * could not be read is tried again at the next pass. A list much shorter
 * than its catalog changes nothing, and says so.
 *
 * 3R-NOUVEAUTES-NOTIF (choice 2 b; Hugo, 1 Dec 2026 at 01:25: « avoir une
 * notif en disant nouveau film et/nouvelles serie »): the films and series
 * the pass added, every account summed up, said in one toast once nothing
 * plays — after this pass's « liste raccourcie », never over it; its « Voir »
 * opens the « Nouveautés » page (3R-NOUVEAUTES-ECRAN); it stays until « Voir » or its cross (C369 2 B,
 * `openXtreamNewTitlesToast`). Only here: « Actualiser » updates through the service
 * alone, in front of Hugo, and says nothing of the kind.
 */
export async function runXtreamDailyUpdate(
    options: XtreamDailyUpdateOptions = {}
): Promise<void> {
    const store = inject(Store);
    const refresh = inject(XtreamDailyRefreshService);
    const snackBar = inject(LazySnackBar);
    const translate = inject(TranslateService);
    const router = inject(Router);
    const language = inject(XtreamNewTitlesLanguage);
    // Idea 15: the searches he waits for, run again after each update.
    const waited = inject(WaitedSearchesService);
    const source = inject(XTREAM_DATA_SOURCE, { optional: true });
    const hiddenTitles = inject(XtreamHiddenTitlesService);
    const quiet = options.whenNothingPlays;
    const memory = options.memory;
    const period = options.period ?? XTREAM_DAILY_UPDATE_MS;
    /** This pass's « liste raccourcie » toasts, each until it is gone. */
    const shrunkToasts: Promise<void>[] = [];
    let newMovies = 0;
    let newSeries = 0;
    /** The titles themselves, per account: the « Nouveautés » page's list. */
    const newTitles: XtreamNewTitlesAccount[] = [];

    await firstValueFrom(
        store.select(selectPlaylistsLoadingFlag).pipe(filter(Boolean))
    );
    const playlists = await firstValueFrom(
        store.select(selectAllPlaylistsMeta)
    );
    const now = Date.now();
    for (const listed of playlists) {
        if (!refresh.isDue(listed, now, period)) {
            // Read in full since (« Actualiser »): its failures are over.
            memory?.forget(listed._id);
            continue;
        }
        if (memory) {
            const sitsOut = options.extra
                ? memory.waiting(listed._id)
                : !memory.mayTry(listed._id);
            if (sitsOut) continue;
        }
        try {
            let playlist = listed;
            if (quiet) {
                // Never while something plays.
                await quiet();
                // The wait may have lasted a film: the account as it is now,
                // if it is still there and still due.
                const current = (
                    await firstValueFrom(store.select(selectAllPlaylistsMeta))
                ).find((item) => item._id === listed._id);
                if (!current || !refresh.isDue(current, Date.now(), period))
                    continue;
                playlist = current;
            }
            const result = quiet
                ? await refresh.updateAccount(playlist, {
                      waitBeforeReload: quiet,
                  })
                : await refresh.updateAccount(playlist);
            if (result.status !== 'done') {
                // No answer from the catalog: as a list not read.
                if (result.status === 'unsupported')
                    memory?.failed(playlist._id);
                continue;
            }
            // What the « Nouveautés » page will show: « Français seul » on,
            // a title Films hides is not new to him (C372).
            const added = await language.count(playlist._id, result.outcome);
            newMovies += added.movies;
            newSeries += added.series;
            newTitles.push({
                playlistId: playlist._id,
                ...xtreamNewTitleIds(result.outcome),
            });
            await checkAfterUpdate(
                waited,
                source,
                playlist._id,
                result.outcome,
                hiddenTitles
            ).catch(() => undefined);
            if (result.updateDate === undefined) memory?.failed(playlist._id);
            else memory?.forget(playlist._id);
            if (result.updateDate !== undefined) {
                // Already written by the service: the store only follows.
                store.dispatch(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: {
                            _id: playlist._id,
                            updateDate: result.updateDate,
                        } as PlaylistMetaUpdate,
                        persist: false,
                    })
                );
            }
            if (
                result.shrunk.length > 0 &&
                (memory?.firstShrunk(playlist._id) ?? true)
            ) {
                const title = playlist.title;
                const say = (): Promise<void> =>
                    snackBar
                        .open(
                            translate.instant(
                                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK',
                                { name: title }
                            ),
                            undefined,
                            { duration: SHRUNK_TOAST_MS }
                        )
                        .then(gone, () => undefined);
                // Not over a film that started while the account updated.
                shrunkToasts.push(quiet ? quiet().then(say) : say());
            }
        } catch (error) {
            memory?.failed(listed._id);
            // Never the message: it can carry the account's address.
            console.warn(
                '[Xtream daily update] Account not updated:',
                error instanceof Error ? error.name : 'error'
            );
        }
    }

    // Idea 15: what he waited for, said after this pass's « liste
    // raccourcie », before the new titles' toast (`queueWaitedArrivals`).
    queueWaitedArrivals(
        { snackBar, translate, router, waited },
        shrunkToasts,
        quiet
    );
    if (newMovies + newSeries === 0) return;
    // Without a memory (one pass alone), its own: one toast all the same.
    const announcer = memory ?? new XtreamPassMemory();
    // Before the toast: « Voir » finds them. A message still there takes
    // them in; a new one starts the list again (C371 2 b).
    keepXtreamNewTitles(globalThis.localStorage, newTitles, announcer.holding);
    announcer.announce(
        { movies: newMovies, series: newSeries },
        async () => {
            // One toast at a time: the next would close the one on screen.
            await Promise.all(shrunkToasts);
            // A film may have started meanwhile: never over it; back once
            // the player closes (C388 A).
            await (options.whenPlayerClosed ?? quiet)?.();
        },
        (titles) =>
            openXtreamNewTitlesToast(
                {
                    snackBar,
                    translate,
                    router,
                    // A pass alone follows no playback: nothing closes it.
                    whenPlaying:
                        options.whenSomethingPlays ??
                        (() => new Promise<void>(() => undefined)),
                },
                titles
            )
    );
}

/**
 * Resolves once nothing has played for {@link XTREAM_UPDATE_IDLE_SETTLE_MS} —
 * at once when nothing has played since —; a playback that starts meanwhile
 * starts the wait again. Never, once the injector is destroyed.
 */
export function whenNothingPlays(injector: Injector): Promise<void> {
    return followPlayback(injector).then((follower) => follower.whenQuiet());
}

/** Resolves once something plays — at once if something does. */
export function whenSomethingPlays(injector: Injector): Promise<void> {
    return followPlayback(injector).then((follower) => follower.whenReading());
}

/** The app injector's follower of what plays: one, made at the start. */
const followers = new WeakMap<Injector, Promise<PlaybackFollower>>();

function followPlayback(injector: Injector): Promise<PlaybackFollower> {
    let follower = followers.get(injector);
    if (!follower) {
        // In its own chunk, as everywhere in this app (`main.ts`): the
        // players' library is loaded lazily, never imported statically
        // (@nx/enforce-module-boundaries).
        follower = import('@iptvnator/ui/playback/playing-anywhere').then(
            ({ PlayingAnywhereService }) =>
                runInInjectionContext(
                    injector,
                    () => new PlaybackFollower(inject(PlayingAnywhereService))
                )
        );
        followers.set(injector, follower);
    }
    return follower;
}

/**
 * What plays — this app's players, the TV included, and Hugo's phone
 * (`PlayingAnywhereService`) — and when it last stopped. MPV and VLC left the
 * app (P18f E2): no external-player session is ever active, so none is read
 * here. Made in an injection context; its effect and its timers end with that
 * injector.
 */
class PlaybackFollower {
    private readonly wakers = new Set<() => void>();
    private reading = false;
    /** When the last playback stopped: never, at first. */
    private quietSince = Number.NEGATIVE_INFINITY;
    private stopped = false;

    constructor(
        private readonly playing: {
            readonly playingNow: Signal<readonly string[]>;
        }
    ) {
        this.note(untracked(() => this.reads()));
        effect(() => {
            const reading = this.reads();
            untracked(() => this.note(reading));
        });
        inject(DestroyRef).onDestroy(() => {
            this.stopped = true;
            // Their timers cleared; what waited then stops for good.
            for (const wake of [...this.wakers]) wake();
        });
    }

    async whenQuiet(settleMs = XTREAM_UPDATE_IDLE_SETTLE_MS): Promise<void> {
        for (;;) {
            if (this.stopped) return new Promise<void>(() => undefined);
            // Read now as well: the effect only runs at the next tick.
            this.note(untracked(() => this.reads()));
            if (this.reading) {
                await this.sleep(null);
                continue;
            }
            const left = this.quietSince + settleMs - Date.now();
            if (left <= 0) return;
            await this.sleep(left);
        }
    }

    /** Resolves once something plays — at once if something does. */
    async whenReading(): Promise<void> {
        for (;;) {
            if (this.stopped) return new Promise<void>(() => undefined);
            this.note(untracked(() => this.reads()));
            if (this.reading) return;
            await this.sleep(null);
        }
    }

    private reads(): boolean {
        return this.playing.playingNow().length > 0;
    }

    private note(reading: boolean): void {
        if (reading === this.reading) return;
        this.reading = reading;
        if (!reading) this.quietSince = Date.now();
        for (const wake of [...this.wakers]) wake();
    }

    /** Until what plays changes, or `ms` later. */
    private sleep(ms: number | null): Promise<void> {
        return new Promise((resolve) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const wake = () => {
                clearTimeout(timer);
                this.wakers.delete(wake);
                resolve();
            };
            if (ms !== null) timer = setTimeout(wake, ms);
            this.wakers.add(wake);
        });
    }
}
