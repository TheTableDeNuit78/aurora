import {
    AfterRenderRef,
    ComponentRef,
    DestroyRef,
    Injectable,
    Injector,
    afterEveryRender,
    afterNextRender,
    inject,
    signal,
} from '@angular/core';
import {
    ActivatedRouteSnapshot,
    BaseRouteReuseStrategy,
    DetachedRouteHandle,
    NavigationEnd,
    Router,
    destroyDetachedRouteHandle,
} from '@angular/router';
// Its own entry, not the library's index: this strategy is on the startup
// path (app.config.ts), and the index would bring the whole library there
// (+63,227 bytes measured, 8 Dec 2026; the startup bytes ratchet).
import { SheetUnderBarService } from '@iptvnator/portal/shared/util/sheet-under-bar';
// Types only: the app loads the player's library lazily (`main.ts`), so
// the mini connects itself (`connectMiniPlayer`) once a player exists.
import type {
    MiniPlayerHost,
    MiniPlayerService,
    MiniPlayerState,
} from '@iptvnator/ui/playback';

type MiniPort = Pick<
    MiniPlayerService,
    'state' | 'url' | 'park' | 'holdParked' | 'settle' | 'page' | 'leavePage'
>;

/** No player yet: never a mini, the router's own behaviour. */
const NO_MINI: MiniPort = {
    state: signal<MiniPlayerState>('off').asReadonly(),
    url: signal<string | null>(null).asReadonly(),
    park: () => undefined,
    holdParked: () => undefined,
    settle: () => undefined,
    page: null,
    leavePage: () => false,
};

/**
 * 4b-1 — the same page for a PC's player: only a list's category changed
 * (Direct keeps one route for all of them, `live/:categoryId`), never the
 * title (`:vodId`, `:serialId`).
 */
export function onlyCategoryChanged(
    future: ActivatedRouteSnapshot,
    curr: ActivatedRouteSnapshot
): boolean {
    const keys = new Set([
        ...Object.keys(future.params),
        ...Object.keys(curr.params),
    ]);
    keys.delete('categoryId');
    return Array.from(keys).every(
        (key) => future.params[key] === curr.params[key]
    );
}

/** What the router stores in a `DetachedRouteHandle` (opaque in its types). */
interface StoredRoute {
    readonly componentRef: ComponentRef<unknown>;
}

/** `/xtreams/1/vod/5/77` under `/xtreams/1/vod`. */
const isSheetUnder = (path: string, under: string): boolean =>
    path.startsWith(`${under}/`) &&
    path.slice(under.length + 1).split('/').length === 2;

interface ParkedSheet {
    readonly path: string;
    readonly handle: DetachedRouteHandle;
}

/** `/xtreams/1/vod/5`: a snapshot's path, segments decoded, no matrix. */
export function routePath(route: ActivatedRouteSnapshot): string {
    const segments: string[] = [];
    for (const step of route.pathFromRoot) {
        for (const segment of step.url) {
            if (segment.path) {
                segments.push(segment.path);
            }
        }
    }
    return '/' + segments.join('/');
}

/** The same for `Router.url`: no query, fragment nor matrix parameters. */
export function urlPath(url: string): string {
    const bare = url.split('?')[0].split('#')[0];
    const segments = bare
        .split('/')
        .map((segment) => {
            const path = segment.split(';')[0];
            try {
                return decodeURIComponent(path);
            } catch {
                return path;
            }
        })
        .filter((segment) => segment.length > 0);
    return '/' + segments.join('/');
}

/**
 * T-TEL-MINI-LECTEUR — Angular's own reuse (`BaseRouteReuseStrategy`), but
 * for the sheet whose player is the mini (the phone's; 4b-1, the PC's, made
 * small as the router leaves its page): leaving it keeps it aside,
 * alive (its component, its `<video>` in `.mini-parking`), until the mini
 * goes back to it (« remettre en grand ») or closes (✕, another player).
 *
 * Not `ApplicationRef.attachView` for « alive »: `RouterOutlet.detach()`
 * leaves the host view's « attached to a ViewContainer » flag up (only
 * `destroy()` lowers it), so `attachView` throws 902 at once. The sheet aside
 * is checked after each render instead (`afterEveryRender`), public API only.
 */
@Injectable()
export class MiniPlayerRouteReuseStrategy
    extends BaseRouteReuseStrategy
    implements MiniPlayerHost
{
    private mini: MiniPort = NO_MINI;
    private readonly underBar = inject(SheetUnderBarService);
    private readonly injector = inject(Injector);
    private parked: ParkedSheet | null = null;
    /** The list a sheet was opened from, as it was: Escape shows it again. */
    private list: (ParkedSheet & { readonly under: string }) | null = null;
    private following = false;
    private keepAlive: AfterRenderRef | null = null;

    constructor() {
        super();
        inject(DestroyRef).onDestroy(() => this.destroyParked());
    }

    /** Called by the mini-player service (root) when it is created. */
    connectMiniPlayer(mini: MiniPlayerService): void {
        this.mini = mini;
    }

    /**
     * The mini's sheet alone (the leaf at its address). 4b-1: on a PC, the
     * page whose player plays is torn down right now — its player becomes
     * the mini first (a category of the same page never comes here: the
     * route is reused, `shouldReuseRoute`).
     */
    override shouldDetach(route: ActivatedRouteSnapshot): boolean {
        if (!route.component || route.children.length !== 0) {
            return false;
        }
        if (this.sheetOpensOver(route)) return true;
        const path = routePath(route);
        const page = this.mini.page;
        if (page !== null && path === urlPath(page)) {
            this.mini.leavePage();
        }
        const url = this.mini.url();
        return (
            this.mini.state() === 'mini' &&
            url !== null &&
            path === urlPath(url)
        );
    }

    override store(
        route: ActivatedRouteSnapshot,
        handle: DetachedRouteHandle | null
    ): void {
        if (handle === null && this.list?.path === routePath(route)) {
            const { componentRef } = this.list.handle as StoredRoute;
            this.list = null;
            (componentRef.instance as { routeBack?(): void }).routeBack?.();
            componentRef.changeDetectorRef.markForCheck();
            return;
        }
        if (handle !== null && this.sheetOpensOver(route)) {
            this.dropList();
            const under = route.parent ? routePath(route.parent) : '/';
            this.list = { path: routePath(route), handle, under };
            this.follow();
            return;
        }
        if (handle === null) {
            if (this.parked && routePath(route) === this.parked.path) {
                this.consume();
            }
            return;
        }
        if (!this.shouldDetach(route)) {
            destroyDetachedRouteHandle(handle);
            return;
        }
        this.destroyParked();
        // Same task as the outlet's detach: the `<video>` never pauses.
        this.mini.park();
        this.parked = { path: routePath(route), handle };
        this.mini.holdParked(() => this.destroyParked());
        this.keepAlive = afterEveryRender(() => this.refreshParked(), {
            injector: this.injector,
        });
        this.underBar.recheck();
    }

    override shouldAttach(route: ActivatedRouteSnapshot): boolean {
        if (route.children.length === 0 && this.list?.path === routePath(route))
            return true;
        return (
            !!this.parked &&
            route.children.length === 0 &&
            routePath(route) === this.parked.path
        );
    }

    override retrieve(
        route: ActivatedRouteSnapshot
    ): DetachedRouteHandle | null {
        if (route.children.length === 0 && this.list?.path === routePath(route))
            return this.list.handle;
        return this.shouldAttach(route) && this.parked
            ? this.parked.handle
            : null;
    }

    /**
     * Never one sheet's instance for another: the mini's keeps its own, and
     * so does a PC's playing page (4b-1: film A → film B leaves A playing,
     * small), unless only its list's category changed.
     */
    override shouldReuseRoute(
        future: ActivatedRouteSnapshot,
        curr: ActivatedRouteSnapshot
    ): boolean {
        if (
            future.routeConfig === curr.routeConfig &&
            future.children.length === 0
        ) {
            const leaving = routePath(curr);
            const coming = routePath(future);
            const url = this.mini.url();
            const miniSheet =
                this.mini.state() === 'mini' && url !== null
                    ? urlPath(url)
                    : null;
            const page = this.mini.page;
            const pcPage =
                page !== null && !onlyCategoryChanged(future, curr)
                    ? urlPath(page)
                    : null;
            if (
                leaving !== coming &&
                (leaving === miniSheet ||
                    leaving === pcPage ||
                    coming === this.parked?.path)
            ) {
                return false;
            }
        }
        return super.shouldReuseRoute(future, curr);
    }

    /** Lets the router's injector cleanup spare the sheet aside. */
    retrieveStoredRouteHandles(): DetachedRouteHandle[] {
        const handles: DetachedRouteHandle[] = [];
        if (this.parked) handles.push(this.parked.handle);
        if (this.list) handles.push(this.list.handle);
        return handles;
    }

    /** `route` is a list, and the page coming is a sheet right under it. */
    private sheetOpensOver(route: ActivatedRouteSnapshot): boolean {
        if (!route.data['keptUnderSheet'] || !route.parent) return false;
        const router = this.injector.get(Router);
        const next = router.currentNavigation()?.finalUrl;
        return (
            !!next &&
            isSheetUnder(
                urlPath(router.serializeUrl(next)),
                routePath(route.parent)
            )
        );
    }

    /** Elsewhere than on that list or one of its sheets: it goes. */
    private follow(): void {
        if (this.following) return;
        this.following = true;
        this.injector.get(Router).events.subscribe((event) => {
            if (!(event instanceof NavigationEnd) || !this.list) return;
            const path = urlPath(event.urlAfterRedirects);
            if (!isSheetUnder(path, this.list.under)) this.dropList();
        });
    }

    private dropList(): void {
        const { list } = this;
        this.list = null;
        if (list) destroyDetachedRouteHandle(list.handle);
    }

    /** The router took the sheet back: home again once it is drawn. */
    private consume(): void {
        this.parked = null;
        this.stopKeepAlive();
        this.mini.holdParked(null);
        afterNextRender(
            () => {
                this.underBar.recheck();
                this.mini.settle();
            },
            { injector: this.injector }
        );
    }

    /** The ✕, another player, or the app closing: the sheet aside goes. */
    private destroyParked(): void {
        const parked = this.parked;
        if (!parked) {
            return;
        }
        this.parked = null;
        this.stopKeepAlive();
        this.mini.holdParked(null);
        destroyDetachedRouteHandle(parked.handle);
        this.underBar.recheck();
    }

    private refreshParked(): void {
        const parked = this.parked;
        if (parked) {
            (
                parked.handle as StoredRoute
            ).componentRef.changeDetectorRef.detectChanges();
        }
    }

    private stopKeepAlive(): void {
        this.keepAlive?.destroy();
        this.keepAlive = null;
    }
}
