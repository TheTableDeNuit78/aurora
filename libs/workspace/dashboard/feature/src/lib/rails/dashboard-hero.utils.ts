import type { CollectionContentType } from '@iptvnator/portal/shared/util';
import type { DashboardRemainingLabel } from './dashboard-playback.utils';
import type { DashboardHeroSlideKind } from './dashboard-hero-slides.utils';

/** A hero call to action: a router link, never an in-place side effect. */
export interface DashboardHeroAction {
    readonly labelKey: string;
    readonly icon: string;
    readonly link: string[];
    readonly state?: Record<string, unknown>;
    /** Appended as "· 22m left" on a resume action. */
    readonly remainingLabel?: DashboardRemainingLabel | null;
    readonly testId: string;
}

/** A title's own page: where a click on the hero's title goes. */
export interface DashboardHeroLink {
    readonly link: string[];
    readonly state?: Record<string, unknown>;
}

/** One rotation slide of the cinematic dashboard hero. */
export interface DashboardHeroSlide extends DashboardHeroArtwork {
    /** Stable across data refreshes: the active slide is tracked by it. */
    readonly id: string;
    readonly kind: DashboardHeroSlideKind;
    readonly contentType: CollectionContentType;
    readonly title: string;
    /**
     * The language the provider's name opened with ("FR"), framed above the
     * title as in the old Aurora; null for a channel or an untagged name.
     */
    readonly language: string | null;
    /**
     * "Nouveau cette semaine" above the title, as the old Aurora's showcase:
     * a title the catalog added 7 days ago at most.
     */
    readonly newThisWeek: boolean;
    /**
     * The old showcase's technical line after the language: the qualities
     * the name carries and a film's running time ("4K · 1 h 52"), or null.
     */
    readonly technical: string | null;
    /**
     * The old showcase's star beside the button: an Xtream film or series
     * (`active` when it is a favorite); null where the hero cannot write one.
     */
    readonly favorite: { readonly active: boolean } | null;
    /** "Movie" / "Series" / "Live" */
    readonly typeLabelKey: string;
    /** Why the slide is here: "Continue watching", "Favourite channel"… */
    readonly reasonLabelKey: string;
    readonly episodeBadge: string | null;
    /** TMDB vote average ("8.1"), patched in async when available */
    readonly rating: string | null;
    /** Up to two TMDB genre names, patched in async when available */
    readonly genres: readonly string[];
    readonly year: number | null;
    /** Source name (playlist label), never a raw URL or credentials */
    readonly source: string;
    /** Live: programme on air now, its guide category and "HH:mm – HH:mm" */
    readonly programmeTitle: string | null;
    readonly category: string | null;
    readonly timeRange: string | null;
    /** TMDB overview for titles, guide synopsis for live programmes */
    readonly description: string | null;
    /** 0-100: watched share, or elapsed share of the live programme */
    readonly progress: number | null;
    /** Title-derived hue (0-359): the live glow and the no-artwork gradient */
    readonly accentHue: number;
    readonly primaryAction: DashboardHeroAction;
    readonly secondaryAction: DashboardHeroAction | null;
    /**
     * A click on the title opens the title's page (Hugo's choice C120 1,
     * 24 Nov 2026: « Un clic sur le titre ouvre la fiche »), never playing:
     * « Lire » stays the button's. Null for a channel, which has no page.
     */
    readonly detailLink: DashboardHeroLink | null;
    /**
     * The old Films showcase's third round (`.heroRond`): Films only, where
     * the app can download (Electron); null on the home page.
     */
    readonly download: DashboardHeroAction | null;
    /** Its wide image as the last visit drew it (`DashboardHeroStills`). */
    readonly still?: HTMLCanvasElement;
}

export type DashboardHeroBackdropSource = 'backdrop' | 'poster' | 'fallback';

export interface DashboardHeroArtworkInput {
    readonly backdropUrl?: string | null;
    /**
     * Wide images in the order to try, in place of `backdropUrl`: the first
     * one that has not failed to load wins, before the poster.
     */
    readonly backdropUrls?: readonly (string | null | undefined)[];
    readonly posterUrl?: string | null;
}

export interface DashboardHeroArtwork {
    readonly backdropUrl?: string;
    readonly backdropSource: DashboardHeroBackdropSource;
    readonly hasBackdrop: boolean;
    readonly posterUrl?: string;
}

export function resolveDashboardHeroArtwork(
    item: DashboardHeroArtworkInput,
    failedImages: Record<string, true>
): DashboardHeroArtwork {
    const posterUrl =
        item.posterUrl && !failedImages[item.posterUrl]
            ? item.posterUrl
            : undefined;
    const explicitBackdropUrl =
        (item.backdropUrls ?? [item.backdropUrl]).find(
            (url): url is string => !!url && !failedImages[url]
        ) ?? undefined;
    const backdropUrl = explicitBackdropUrl ?? posterUrl;
    const backdropSource: DashboardHeroBackdropSource = explicitBackdropUrl
        ? 'backdrop'
        : posterUrl
          ? 'poster'
          : 'fallback';

    return {
        backdropUrl,
        backdropSource,
        hasBackdrop: backdropSource === 'backdrop',
        posterUrl,
    };
}

/** Stable hue for a title, shared by every generated fallback surface. */
export function dashboardHeroHue(text: string): number {
    const key = text || 'placeholder';
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
        hash = key.charCodeAt(i) + ((hash << 5) - hash);
        hash = hash & hash;
    }
    return Math.abs(hash) % 360;
}
