import { ComponentRef } from '@angular/core';
import {
    ActivatedRouteSnapshot,
    DetachedRouteHandle,
    Route,
    destroyDetachedRouteHandle,
} from '@angular/router';
import { KEPT_TAB, type KeptTabPage } from '@iptvnator/shared/interfaces';
import { routePath } from './route-path';

interface Kept {
    readonly path: string;
    readonly handle: DetachedRouteHandle;
}

/** What the router stores in a `DetachedRouteHandle` (opaque in its types). */
const pageOf = (handle: DetachedRouteHandle) =>
    (handle as { readonly componentRef: ComponentRef<unknown> }).componentRef
        .instance as KeptTabPage;

/**
 * 5-TEL-ONGLETS-LENTS-F5, 5-TEL-RETOUR-DE-FICHE-LENT-F5 — on a phone, Direct,
 * Films, Series and each way back from a sheet built their page again, whole,
 * in one frame of 150 to 430 ms. The page left is kept instead, one per route,
 * and shown again as it was. The home page is not: measured, it gains nothing.
 *
 * One per route: a list left on another category takes the place of the one
 * kept before. Four at most, the gate included.
 *
 * A page lives on what the gate around it provides: a gate that goes takes the
 * pages kept under its address with it, or they would come back, in the next
 * gate, on services already destroyed.
 */
export class KeptTabPages {
    private readonly pages = new Map<Route, Kept>();

    constructor(private readonly onPhone: () => boolean) {}

    /**
     * The route's own mark, never `route.data`: the gate has no address of its
     * own, and its children would inherit its mark. No longer a phone: the gate
     * is about to go for good, so nothing stays.
     */
    keeps(route: ActivatedRouteSnapshot): boolean {
        if (!route.routeConfig?.data?.[KEPT_TAB]) return false;
        if (this.onPhone()) return true;
        this.clear();
        return false;
    }

    store(route: ActivatedRouteSnapshot, handle: DetachedRouteHandle): void {
        const config = route.routeConfig;
        const path = routePath(route);
        const page = pageOf(handle);
        if (!config || page.mayStayAside?.() === false) {
            this.dropUnder(path);
            destroyDetachedRouteHandle(handle);
            return;
        }
        const before = this.pages.get(config);
        if (before) this.dropUnder(before.path);
        page.routeAside?.();
        this.pages.set(config, { path, handle });
    }

    /** The page kept for that very address, or null. */
    find(route: ActivatedRouteSnapshot): DetachedRouteHandle | null {
        const kept = route.routeConfig
            ? this.pages.get(route.routeConfig)
            : undefined;
        return kept?.path === routePath(route) ? kept.handle : null;
    }

    /** The router puts it back: told before it is in the page again. */
    taken(route: ActivatedRouteSnapshot): void {
        const handle = this.find(route);
        if (!handle || !route.routeConfig) return;
        this.pages.delete(route.routeConfig);
        pageOf(handle).routeBack?.();
    }

    handles(): DetachedRouteHandle[] {
        return Array.from(this.pages.values(), ({ handle }) => handle);
    }

    /** The app closes, or Android asks for memory. */
    clear(): void {
        this.dropUnder('');
    }

    /** The page kept at that address, and those kept under it, the inner first. */
    private dropUnder(path: string): void {
        const gone = Array.from(this.pages).filter(
            ([, kept]) => kept.path === path || kept.path.startsWith(`${path}/`)
        );
        gone.sort(([, a], [, b]) => b.path.length - a.path.length);
        for (const [config, kept] of gone) {
            this.pages.delete(config);
            destroyDetachedRouteHandle(kept.handle);
        }
    }
}
