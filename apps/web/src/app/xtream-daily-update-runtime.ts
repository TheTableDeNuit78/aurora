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
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import { LazySnackBar } from '@iptvnator/services';
import {
    XTREAM_DAILY_UPDATE_MS,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    PlaylistMetaUpdate,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { filter, firstValueFrom, type Observable } from 'rxjs';

/** Long enough to be read: nothing to click, nothing changed. */
const SHRUNK_TOAST_MS = 10_000;

/** Long enough to be read and clicked: « Voir » opens the dashboard. */
const NEW_TITLES_TOAST_MS = 15_000;

/** The new titles' texts (3R-NOUVEAUTES-NOTIF). */
const NEW_TITLES_KEYS = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

/**
 * Where the new titles show: the dashboard's « Nouveautés » and « Nouvelles
 * séries » rails — the « Nouveautés » page leads there too (C215 a). The
 * dashboard reads them again by itself once a catalog changed
 * (`XTREAM_CATALOG_CHANGED_EVENT`), open or not.
 */
export const XTREAM_NEW_TITLES_URL = '/workspace/dashboard';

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
 * The longest an account that keeps failing sits out, in passes: the
 * update's period (6 h) — never later than an account read in full.
 */
const RETRY_MAX_PASSES = XTREAM_DAILY_UPDATE_MS / XTREAM_UPDATE_CHECK_MS;

/** The films and series an update brought; its channels never count. */
export interface XtreamNewTitles {
    readonly movies: number;
    readonly series: number;
}

/**
 * What the passes remember while the app stays open. An account whose list
 * could not be read in full — its provider down, a list much shorter than
 * its catalog — stays due (its day is not written): tried again at the next
 * pass, then 1 h, 2 h, 4 h… later, at most 6 h — never a download every
 * 30 min while its provider fails; and its « liste raccourcie » is said
 * once, as at a launch. The new titles wait here for their toast.
 */
export class XtreamPassMemory {
    private readonly failures = new Map<
        string,
        { readonly count: number; skip: number }
    >();
    private readonly shrunkSaid = new Set<string>();
    /** New titles whose toast has not opened yet. */
    private unshown: XtreamNewTitles | null = null;
    /** The last new-titles toast, until it is gone. */
    private notices: Promise<void> = Promise.resolve();

    /** False while the account sits out the passes its failures earned. */
    mayTry(id: string): boolean {
        const failure = this.failures.get(id);
        if (!failure || failure.skip === 0) return true;
        failure.skip -= 1;
        return false;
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

    /**
     * 3R-NOUVEAUTES-NOTIF: a pass's new titles. Added to those whose toast
     * has not opened yet — one toast for them all, never an avalanche; else
     * a toast of their own, once the one before is gone and `ready` has
     * resolved (nothing plays). `show` is handed every title held by then
     * and resolves once its toast is gone. A `ready` that never resolves —
     * the app's injector destroyed — shows nothing, ever.
     */
    announce(
        titles: XtreamNewTitles,
        ready: () => Promise<void>,
        show: (titles: XtreamNewTitles) => Promise<void>
    ): void {
        if (this.unshown) {
            this.unshown = {
                movies: this.unshown.movies + titles.movies,
                series: this.unshown.series + titles.series,
            };
            return;
        }
        this.unshown = titles;
        this.notices = this.notices
            .then(ready)
            // As a reload whose wait failed: said all the same.
            .catch(() => undefined)
            .then(() => {
                const held = this.unshown;
                this.unshown = null;
                return held ? show(held) : undefined;
            })
            .catch(() => undefined);
    }
}

/**
 * The films and series an update added, from the catalogs it applied only:
 * one kept by a guard (`applied: false` — a short list, a catalog the worker
 * never imported) added nothing. A restore never counts: the main process
 * counts `added` before the service applies it, and it only marks the lists
 * changed (`XtreamDailyRefreshService.updateAccount`).
 */
export function countXtreamNewTitles(
    outcome: XtreamCatalogUpdateOutcome
): XtreamNewTitles {
    let movies = 0;
    let series = 0;
    for (const type of outcome.types) {
        if (!type.downloaded || !type.applied || !(type.added > 0)) continue;
        if (type.type === 'movie') movies += type.added;
        else if (type.type === 'series') series += type.added;
    }
    return { movies, series };
}

/**
 * « 3 nouveaux films, 1 nouvelle série »: only what is not 0, in the singular
 * or the plural (Hugo, 1 Dec 2026 at 01:25: « avoir une notif en disant
 * nouveau film et/nouvelles serie »). Empty when nothing is new.
 */
export function xtreamNewTitlesText(
    translate: {
        instant(key: string, params: Record<string, string | number>): unknown;
    },
    { movies, series }: XtreamNewTitles
): string {
    const say = (
        key: string,
        params: Record<string, string | number>
    ): string => String(translate.instant(`${NEW_TITLES_KEYS}.${key}`, params));
    const moviesText =
        movies > 0
            ? say(movies === 1 ? 'MOVIES_ONE' : 'MOVIES_MANY', {
                  count: movies,
              })
            : '';
    const seriesText =
        series > 0
            ? say(series === 1 ? 'SERIES_ONE' : 'SERIES_MANY', {
                  count: series,
              })
            : '';
    if (moviesText && seriesText)
        return say('BOTH', { movies: moviesText, series: seriesText });
    return moviesText || seriesText;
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
    const memory = new XtreamPassMemory();
    let running = false;
    let stopped = false;
    const run = () => {
        // A pass still running — an account waiting for a film, a long
        // download — lets the next check go by: never two at once.
        if (running || stopped) return;
        running = true;
        void runInInjectionContext(injector, () =>
            runXtreamDailyUpdate({ whenNothingPlays: whenQuiet, memory })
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
    if (idle) idle(run, { timeout: 10_000 });
    else setTimeout(run, 0);
    const timer = setInterval(() => {
        // Offline, the pass does nothing: the next one tries again.
        if (!navigator.onLine) return;
        run();
    }, XTREAM_UPDATE_CHECK_MS);
    injector.get(DestroyRef).onDestroy(() => {
        stopped = true;
        clearInterval(timer);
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
     * The failures, the toasts and the new titles waiting for theirs, of the
     * passes before, while the app stays open.
     */
    readonly memory?: XtreamPassMemory;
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
 * opens the dashboard. Only here: « Actualiser » updates through the service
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
    const quiet = options.whenNothingPlays;
    const memory = options.memory;
    /** This pass's « liste raccourcie » toasts, each until it is gone. */
    const shrunkToasts: Promise<void>[] = [];
    let newMovies = 0;
    let newSeries = 0;

    await firstValueFrom(
        store.select(selectPlaylistsLoadingFlag).pipe(filter(Boolean))
    );
    const playlists = await firstValueFrom(
        store.select(selectAllPlaylistsMeta)
    );
    const now = Date.now();
    for (const listed of playlists) {
        if (!refresh.isDue(listed, now)) {
            // Read in full since (« Actualiser »): its failures are over.
            memory?.forget(listed._id);
            continue;
        }
        if (memory && !memory.mayTry(listed._id)) continue;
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
                if (!current || !refresh.isDue(current)) continue;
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
            const added = countXtreamNewTitles(result.outcome);
            newMovies += added.movies;
            newSeries += added.series;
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

    if (newMovies + newSeries === 0) return;
    // Without a memory (one pass alone), its own: one toast all the same.
    (memory ?? new XtreamPassMemory()).announce(
        { movies: newMovies, series: newSeries },
        async () => {
            // One toast at a time: the next would close the one on screen.
            await Promise.all(shrunkToasts);
            // A film may have started meanwhile: never over it.
            await quiet?.();
        },
        async (titles) => {
            const toast = await snackBar.open(
                xtreamNewTitlesText(translate, titles),
                String(translate.instant(`${NEW_TITLES_KEYS}.VIEW`)),
                { duration: NEW_TITLES_TOAST_MS }
            );
            toast
                ?.onAction()
                .subscribe(
                    () => void router.navigateByUrl(XTREAM_NEW_TITLES_URL)
                );
            await gone(toast);
        }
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

/** The app injector's follower of what plays: one, made at the start. */
const followers = new WeakMap<Injector, Promise<PlaybackFollower>>();

function followPlayback(injector: Injector): Promise<PlaybackFollower> {
    let follower = followers.get(injector);
    if (!follower) {
        // In its own chunk, as everywhere in this app (`live-channel-check.ts`,
        // `main.ts`): the players' library is loaded lazily, never imported
        // statically (@nx/enforce-module-boundaries).
        follower = import('@iptvnator/ui/playback/playing-streams').then(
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
 * What plays — this app's players, the embedded MPV and the TV included, and
 * Hugo's phone (`PlayingAnywhereService`); MPV or VLC outside the app
 * (`PORTAL_EXTERNAL_PLAYBACK`, absent in some tests) — and when it last
 * stopped. Made in an injection context; its effect and its timers end with
 * that injector.
 */
class PlaybackFollower {
    private readonly external = inject(PORTAL_EXTERNAL_PLAYBACK, {
        optional: true,
    });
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

    async whenQuiet(): Promise<void> {
        for (;;) {
            if (this.stopped) return new Promise<void>(() => undefined);
            // Read now as well: the effect only runs at the next tick.
            this.note(untracked(() => this.reads()));
            if (this.reading) {
                await this.sleep(null);
                continue;
            }
            const left =
                this.quietSince + XTREAM_UPDATE_IDLE_SETTLE_MS - Date.now();
            if (left <= 0) return;
            await this.sleep(left);
        }
    }

    private reads(): boolean {
        if (this.playing.playingNow().length > 0) return true;
        const session = this.external?.activeSession() ?? null;
        // The app's service keeps a closed session, never null again: only
        // one from its launch to its close or its error reads
        // (`PlayingStreamsService` counts it the same way).
        return (
            session !== null &&
            session.status !== 'closed' &&
            session.status !== 'error'
        );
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
