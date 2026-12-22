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
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import { LazySnackBar } from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import type { PlaylistMetaUpdate } from '@iptvnator/shared/interfaces';
import { filter, firstValueFrom } from 'rxjs';

/** Long enough to be read: nothing to click, nothing changed. */
const SHRUNK_TOAST_MS = 10_000;

/**
 * 3R-NOUVEAUTES-AUTO (C251 b; Hugo, 1 Dec 2026: « il se fait automatiquement
 * des quil y a du nouveau contenu? CAR JE crois quil le fait 1 fois par jours
 * au lancement »): while the app stays open, a pass every 30 min after the
 * launch's. Each one reads the accounts again and updates those due only:
 * the day's rule stays (C207 b, `XTREAM_DAILY_UPDATE_MS`) — a shorter one
 * would be Hugo's choice.
 */
export const XTREAM_UPDATE_CHECK_MS = 30 * 60 * 1000;

/**
 * How long nothing must have played before an account's update starts, or
 * its lists reload (« sauf sil est entrain de lire un film.serieou direct »):
 * between two episodes that follow, or two channels, nothing slips in.
 */
export const XTREAM_UPDATE_IDLE_SETTLE_MS = 60_000;

/** A day of passes: the longest an account that keeps failing sits out. */
const RETRY_MAX_PASSES = (24 * 60 * 60 * 1000) / XTREAM_UPDATE_CHECK_MS;

/**
 * What the passes remember while the app stays open. An account whose list
 * could not be read in full — its provider down, a list much shorter than
 * its catalog — stays due (its day is not written): tried again at the next
 * pass, then 1 h, 2 h, 4 h… later, at most a day — never a download every
 * 30 min while its provider fails; and its « liste raccourcie » is said
 * once, as at a launch.
 */
export class XtreamPassMemory {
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
     * then by its lists' reload and its toast — a film may start while it
     * downloads.
     */
    readonly whenNothingPlays?: () => Promise<void>;
    /** The failures and toasts of the passes before, while the app stays open. */
    readonly memory?: XtreamPassMemory;
}

/**
 * R5 (C207 b): every Xtream account due — not updated for a day — in turn,
 * one at a time. An account read in full waits a day; one whose list could
 * not be read is tried again at the next pass. A list much shorter than
 * its catalog changes nothing, and says so.
 */
export async function runXtreamDailyUpdate(
    options: XtreamDailyUpdateOptions = {}
): Promise<void> {
    const store = inject(Store);
    const refresh = inject(XtreamDailyRefreshService);
    const snackBar = inject(LazySnackBar);
    const translate = inject(TranslateService);
    const quiet = options.whenNothingPlays;
    const memory = options.memory;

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
                const say = () =>
                    void snackBar.open(
                        translate.instant(
                            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK',
                            { name: title }
                        ),
                        undefined,
                        { duration: SHRUNK_TOAST_MS }
                    );
                // Not over a film that started while the account updated.
                if (quiet) void quiet().then(say);
                else say();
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
