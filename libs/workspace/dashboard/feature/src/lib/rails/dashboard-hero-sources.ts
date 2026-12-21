import { Injectable, InjectionToken, signal, type Signal } from '@angular/core';
import type { DashboardHeroSource } from './dashboard-hero-slides.utils';

/**
 * The titles a page other than the home page features in the same showcase
 * (the old Aurora's Films, `CatalogHeroComponent`). Provided next to the
 * hero, it replaces the home page's choice; the slides, their images, TMDB
 * extras, star and buttons are built exactly as on the home page.
 */
export interface DashboardHeroSourcesOverride {
    readonly sources: Signal<readonly DashboardHeroSource[]>;
    /** True until the first sources are known: the skeleton shows. */
    readonly loading: Signal<boolean>;
    /**
     * True where each film's slide offers its download round (the old Films
     * showcase's `.heroRond`): Films, in the desktop app. Absent: never.
     */
    readonly offersDownload?: Signal<boolean>;
}

export const DASHBOARD_HERO_SOURCES =
    new InjectionToken<DashboardHeroSourcesOverride>('DASHBOARD_HERO_SOURCES');

/**
 * The titles the home page's showcase features right now, by
 * `dashboardHeroItemKey`: Films then features others, as the old Aurora's did
 * (D286, `vitrineDeLAccueil`). Empty until the home page has shown its own.
 */
@Injectable({ providedIn: 'root' })
export class DashboardHeroShownTitles {
    readonly keys = signal<ReadonlySet<string>>(new Set());
}
