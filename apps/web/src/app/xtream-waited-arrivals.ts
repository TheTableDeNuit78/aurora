import { signal, type Injector } from '@angular/core';
import type { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    checkWaitedSearches,
    WaitedSearchesService,
    type WaitedSearch,
    type WaitedSearchRun,
} from '@iptvnator/portal/shared/data-access';
import {
    hiddenTitleKeysOf,
    type IXtreamDataSource,
    isLiveSectionTitle,
    withoutTitlesHiddenByHand,
    XTREAM_DATA_SOURCE,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { LazySnackBar } from '@iptvnator/services';
import type {
    ElectronBridgeApi,
    WaitedArrivalNotice,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';

/** The texts of « Me prévenir quand il arrive » (idea 15). */
export const WAIT_KEYS = 'PORTALS.SEARCH_VIEW.WAIT';
/** Several arrivals: the first three names, then « … » (the old app's). */
const NAMES_SHOWN = 3;

/**
 * A waited search run as the search page runs it (`executeSearch`): the
 * account's data source, its types and hidden categories; Direct's section
 * titles (« ##### SPORT ##### ») are no title arriving, nor, asked with
 * « Sans ce que tu as caché », one he hid by hand (C637).
 */
export function waitedSearchRun(
    source: Pick<IXtreamDataSource, 'searchContent'>,
    hidden: Pick<XtreamHiddenTitlesService, 'titles'>
): WaitedSearchRun {
    return async (search) => {
        const found = (
            await source.searchContent(
                search.playlistId,
                search.term,
                [...search.types],
                search.excludeHidden
            )
        ).filter((item) => item.type !== 'live' || !isLiveSectionTitle(item));
        return search.excludeHidden
            ? withoutTitlesHiddenByHand(
                  found,
                  hiddenTitleKeysOf(hidden.titles())
              )
            : found;
    };
}

/**
 * Whether the update brought anything at all — a film, a series or a
 * channel: without, no waited search of the account can have arrived.
 */
export function updateAddedAny(outcome: XtreamCatalogUpdateOutcome): boolean {
    return outcome.types.some(
        (type) => type.downloaded && type.applied && type.added > 0
    );
}

/** The account's waited searches after its catalog was updated. */
export async function checkAfterUpdate(
    waited: WaitedSearchesService,
    source: Pick<IXtreamDataSource, 'searchContent'> | null,
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    hidden: Pick<XtreamHiddenTitlesService, 'titles'>
): Promise<readonly WaitedSearch[]> {
    if (!source || !updateAddedAny(outcome)) return [];
    if (!waited.searches().some((search) => search.playlistId === playlistId))
        return [];
    return checkWaitedSearches(
        waited,
        playlistId,
        waitedSearchRun(source, hidden)
    );
}

/** Where « Voir » leads: the account's search on the term. */
export function waitedSearchUrl(
    search: Pick<WaitedSearch, 'playlistId' | 'term'>,
    withTerm = true
): string {
    const page = `/workspace/xtreams/${encodeURIComponent(search.playlistId)}/search`;
    return withTerm ? `${page}?q=${encodeURIComponent(search.term)}` : page;
}

type Say = {
    instant(key: string, params?: Record<string, string | number>): unknown;
};

/**
 * « Arrivé : Dune — tu l'attendais : « dune ». » for one; for several,
 * « 3 titres que tu attendais sont arrivés : A, B, C… ».
 */
export function waitedArrivalsText(
    translate: Say,
    arrivals: readonly WaitedSearch[]
): string {
    if (arrivals.length === 1) {
        const [one] = arrivals;
        return String(
            translate.instant(`${WAIT_KEYS}.ARRIVED_ONE`, {
                title: one.arrived?.title ?? one.term,
                term: one.term,
            })
        );
    }
    const names = arrivals
        .slice(0, NAMES_SHOWN)
        .map((search) => search.arrived?.title ?? search.term)
        .join(', ');
    return String(
        translate.instant(`${WAIT_KEYS}.ARRIVED_MANY`, {
            count: arrivals.length,
            names: arrivals.length > NAMES_SHOWN ? `${names}…` : names,
        })
    );
}

/**
 * Windows' notification of the arrivals (4-15-B): « Arrivé : Dune » over
 * « Tu l'attendais : « dune ». Clique pour le voir. »; for several, how many
 * over their first names — the toast's words, cut for a notification's
 * title and body.
 */
export function waitedArrivalNotice(
    translate: Say,
    arrivals: readonly WaitedSearch[]
): WaitedArrivalNotice {
    if (arrivals.length === 1) {
        const [one] = arrivals;
        return {
            title: String(
                translate.instant(`${WAIT_KEYS}.NOTICE_ONE_TITLE`, {
                    title: one.arrived?.title ?? one.term,
                })
            ),
            body: String(
                translate.instant(`${WAIT_KEYS}.NOTICE_ONE_BODY`, {
                    term: one.term,
                })
            ),
        };
    }
    const names = arrivals
        .slice(0, NAMES_SHOWN)
        .map((search) => search.arrived?.title ?? search.term)
        .join(', ');
    return {
        title: String(
            translate.instant(`${WAIT_KEYS}.NOTICE_MANY_TITLE`, {
                count: arrivals.length,
            })
        ),
        body: String(
            translate.instant(`${WAIT_KEYS}.NOTICE_MANY_BODY`, {
                names: arrivals.length > NAMES_SHOWN ? `${names}…` : names,
            })
        ),
    };
}

/**
 * Android's, at night (6.2): the same title; a touch opens Aurora, which says
 * it again with « Voir », so nothing here says to click.
 */
export function nightArrivalNotice(
    translate: Say,
    arrivals: readonly WaitedSearch[]
): WaitedArrivalNotice {
    const { title } = waitedArrivalNotice(translate, arrivals);
    const names = arrivals.map(({ arrived, term }) => arrived?.title ?? term);
    const shown = names.slice(0, NAMES_SHOWN).join(', ');
    const body =
        names.length === 1
            ? String(
                  translate.instant(`${WAIT_KEYS}.NIGHT_ONE_BODY`, {
                      term: arrivals[0].term,
                  })
              )
            : names.length > NAMES_SHOWN
              ? `${shown}…`
              : shown;
    return { title, body };
}

/** The PC's side of Windows' notification (4-15-B). */
export interface WaitedArrivalNotices {
    show(notice: WaitedArrivalNotice): Promise<boolean>;
    close(): Promise<void>;
    onClicked(callback: () => void): () => void;
}

/** The PC's notification commands; null in the browser or the phone. */
export function waitedArrivalNotices(
    electron: Pick<
        ElectronBridgeApi,
        | 'showWaitedArrivalNotice'
        | 'closeWaitedArrivalNotice'
        | 'onWaitedArrivalNoticeClicked'
    > | null = typeof window === 'undefined' ? null : (window.electron ?? null)
): WaitedArrivalNotices | null {
    const show = electron?.showWaitedArrivalNotice;
    const close = electron?.closeWaitedArrivalNotice;
    const onClicked = electron?.onWaitedArrivalNoticeClicked;
    if (!show || !close || !onClicked) return null;
    return {
        show: (notice) => show(notice),
        close: () => close(),
        onClicked: (callback) => onClicked(callback),
    };
}

/** What a toast of arrivals needs of the app (idea 76 has its own). */
export interface ArrivalToastDeps {
    readonly snackBar: { resolve(): Promise<MatSnackBar> };
    readonly translate: Say;
    /**
     * Windows' notification: when not given, the PC's own
     * ({@link waitedArrivalNotices}, none in the browser or the phone) — so
     * both callers, the day's update and « Préparer », have it; null, none.
     */
    readonly notices?: WaitedArrivalNotices | null;
}

/** What the waited arrivals' toast needs of the app. */
export interface WaitedToastDeps extends ArrivalToastDeps {
    readonly router: { navigateByUrl(url: string): Promise<boolean> };
    readonly waited: Pick<WaitedSearchesService, 'markSeen'>;
}

/** What a toast of arrivals says, in the app and in Windows' notification. */
export interface ArrivalSaid {
    readonly text: string;
    readonly notice: WaitedArrivalNotice;
    /** « Voir », in the app or on the notification. */
    readonly view: () => void;
    /** The toast is on screen. */
    readonly shown?: () => void;
}

/**
 * The arrivals' toast (the old app's « Arrivé : … », D574): it stays until
 * « Voir » or its cross, like the new titles' one, whose look it takes
 * (`XtreamNewTitlesToastComponent`). « Voir » opens the search on the term —
 * several, the first account's search page, where « Tu attends » lists them
 * — and marks them seen; the cross leaves them unseen: said again at the
 * next launch. Resolves once it is gone; at once when none opened.
 *
 * On the PC, Windows says it too when Aurora is not in front of him
 * (4-15-B; the PC judges, it sees the real window): its click brings the
 * window back and answers the toast as « Voir » does; the toast answered in
 * the app takes the notification away.
 */
export async function openWaitedArrivalsToast(
    deps: WaitedToastDeps,
    arrivals: readonly WaitedSearch[]
): Promise<void> {
    if (arrivals.length === 0) return;
    await openArrivalToast(deps, {
        text: waitedArrivalsText(deps.translate, arrivals),
        notice: waitedArrivalNotice(deps.translate, arrivals),
        view: () => {
            deps.waited.markSeen(arrivals);
            void deps.router.navigateByUrl(
                waitedSearchUrl(arrivals[0], arrivals.length === 1)
            );
        },
    });
}

/** The toast itself, one look for every arrival; resolves once it is gone. */
export async function openArrivalToast(
    deps: ArrivalToastDeps,
    said: ArrivalSaid
): Promise<void> {
    let bar: MatSnackBar;
    let component: typeof import('./xtream-new-titles-toast.component').XtreamNewTitlesToastComponent;
    try {
        [bar, { XtreamNewTitlesToastComponent: component }] = await Promise.all(
            [
                deps.snackBar.resolve(),
                import('./xtream-new-titles-toast.component'),
            ]
        );
    } catch (error) {
        console.error(
            'Could not open the arrivals toast:',
            error instanceof Error ? error.name : 'error'
        );
        return;
    }
    const ref = bar.openFromComponent(component, {
        data: {
            text: signal(said.text),
            viewLabel: String(deps.translate.instant(`${WAIT_KEYS}.VIEW`)),
            closeLabel: String(deps.translate.instant('CLOSE')),
            close: () => ref.dismiss(),
        },
        duration: 0,
    });
    said.shown?.();
    ref.onAction().subscribe(said.view);
    const notices =
        deps.notices === undefined ? waitedArrivalNotices() : deps.notices;
    // Listening before it shows: no click can come first.
    const stopListening = notices?.onClicked(() => ref.dismissWithAction());
    void notices?.show(said.notice).catch(() => false);
    await firstValueFrom(ref.afterDismissed()).catch(() => undefined);
    stopListening?.();
    void notices?.close().catch(() => undefined);
}

/**
 * « Préparer » updated an account by hand (`sayXtreamUpdated`, through
 * `WAITED_SEARCHES_AFTER_UPDATE`): its waited searches run again at once,
 * and what arrived — with what an earlier pass found and he has not seen —
 * is said once its « à jour » toast is gone. Never throws.
 */
export async function sayArrivalsAfterPrepare(
    injector: Injector,
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    shown: Promise<unknown>
): Promise<void> {
    try {
        const waited = injector.get(WaitedSearchesService);
        await checkAfterUpdate(
            waited,
            injector.get(XTREAM_DATA_SOURCE, null),
            playlistId,
            outcome,
            injector.get(XtreamHiddenTitlesService)
        ).catch(() => undefined);
        await shown;
        const arrivals = waited.takeUnsaid();
        if (arrivals.length === 0) return;
        await openWaitedArrivalsToast(
            {
                snackBar: injector.get(LazySnackBar),
                translate: injector.get(TranslateService),
                router: injector.get(Router),
                waited,
            },
            arrivals
        );
    } catch (error) {
        console.error(
            'Could not say the waited arrivals:',
            error instanceof Error ? error.name : 'error'
        );
    }
}

/**
 * The daily update's turn (`runXtreamDailyUpdate`): what he waited for and
 * has not seen, said once per launch until seen — after the pass's « liste
 * raccourcie » toasts (`toasts`, which its own joins), before the new
 * titles' one, never over a film (`quiet`): one toast at a time.
 */
export function queueWaitedArrivals(
    deps: WaitedToastDeps & {
        readonly waited: Pick<WaitedSearchesService, 'markSeen' | 'takeUnsaid'>;
    },
    toasts: Promise<void>[],
    quiet?: () => Promise<void>
): void {
    const arrivals = deps.waited.takeUnsaid();
    if (arrivals.length === 0) return;
    const before = Promise.all(toasts);
    toasts.push(
        before
            .then(() => quiet?.())
            .then(() => openWaitedArrivalsToast(deps, arrivals))
    );
}
