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
// THROWAWAY: straight to their files, never the libraries' indexes (the startup path).
import { CatalogShowcaseLayoutService } from '../../../../libs/portal/shared/util/src/lib/catalog-showcase';
import { afterTheImage } from '../../../../libs/ui/pipes/src/lib/after-the-image';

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
    private keepAlive: AfterRenderRef | null = null;
    /** The pages just left, out of the document, not destroyed yet. */
    private left: DetachedRouteHandle[] = [];
    private readonly layout = inject(CatalogShowcaseLayoutService);

    constructor() {
        super();
        inject(DestroyRef).onDestroy(() => {
            this.destroyLeft();
            this.destroyParked();
        });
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
        const path = routePath(route);
        const page = this.mini.page;
        if (page !== null && path === urlPath(page)) {
            this.mini.leavePage();
        }
        return true;
    }

    private isMiniSheet(route: ActivatedRouteSnapshot): boolean {
        const url = this.mini.url();
        return (
            this.mini.state() === 'mini' &&
            url !== null &&
            routePath(route) === urlPath(url)
        );
    }

    /** Its frame given back now, as before; the rest once the page that comes is drawn and the thread is free. */
    private destroyOnceDrawn(handle: DetachedRouteHandle): void {
        this.layout.release();
        this.destroyLeft();
        if (document.hidden) {
            destroyDetachedRouteHandle(handle);
            return;
        }
        this.left.push(handle);
        afterTheImage(window, () => this.destroyLeft());
    }

    private destroyLeft(): void {
        for (const handle of this.left.splice(0)) {
            destroyDetachedRouteHandle(handle);
        }
    }

    override store(
        route: ActivatedRouteSnapshot,
        handle: DetachedRouteHandle | null
    ): void {
        if (handle === null) {
            if (this.parked && routePath(route) === this.parked.path) {
                this.consume();
            }
            return;
        }
        if (!this.isMiniSheet(route)) {
            this.destroyOnceDrawn(handle);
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
        return (
            !!this.parked &&
            route.children.length === 0 &&
            routePath(route) === this.parked.path
        );
    }

    override retrieve(
        route: ActivatedRouteSnapshot
    ): DetachedRouteHandle | null {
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
        return this.parked
            ? [this.parked.handle, ...this.left]
            : [...this.left];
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
