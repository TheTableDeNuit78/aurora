import {
    categoryLanguageShown,
    channelNameWithoutFrames,
    type TitleCountries,
    type XtreamFavoriteCatalogStatus,
} from '@iptvnator/shared/interfaces';
import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    OnDestroy,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
    viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PORTAL_SHEET_PREFETCH,
    sheetTargetOfLink,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { SheetPrefetchDirective } from '@iptvnator/ui/components';
import { WorkspaceScrollMemoryService } from '@iptvnator/workspace/shell/util';
import type { DashboardRemainingLabel } from './dashboard-playback.utils';
import { dashboardRailFirstCards } from './dashboard-rail-first-cards';
import { DashboardRailPictures } from './dashboard-rail-pictures';
import {
    dashboardRailMarks,
    injectDashboardRailSeenIcon,
    injectDashboardRailStarIcons,
    type DashboardRailFavorite,
} from './dashboard-rail-star';
import {
    dashboardTitleDisplay,
    dashboardTitleQualities,
} from './dashboard-title-display.util';

/** A film or a series card: its name is a catalog title. */
function isCatalogTitle(card: DashboardRailCard): boolean {
    return card.contentType === 'movie' || card.contentType === 'series';
}

const NO_QUALITIES: readonly string[] = [];

export interface DashboardRailAction {
    id: string;
    labelKey: string;
    icon: string;
    destructive?: boolean;
    disabled?: boolean;
    separatorBefore?: boolean;
}

export interface DashboardRailCard {
    id: string;
    title: string;
    subtitle?: string;
    catalogStatus?: XtreamFavoriteCatalogStatus;
    imageUrl?: string;
    /** Drawn when `imageUrl` fails to load: a wide card's poster. */
    fallbackImageUrl?: string;
    icon: string;
    contentType?: 'live' | 'movie' | 'series';
    /**
     * D798: the account a film's or a series' title is compared with — its
     * closing country stays only where it tells two titles apart, in full;
     * null or unset (a channel, a playlist): the name as written.
     */
    titleCountries?: TitleCountries | null;
    /**
     * D1202: the name of a film's or a series' category, given only when its
     * title tells no language — « FR - Policier » then frames « FR » on its
     * poster, as the old card did. Unset: the title's own language, or none.
     */
    categoryName?: string | null;
    link: string[];
    queryParams?: Record<string, string>;
    state?: Record<string, unknown>;
    actions?: DashboardRailAction[];
    epgLookupKey?: string;
    /**
     * Playlist the live card belongs to. An XMLTV key is only unique inside
     * the guide its playlist declares, so the dashboard's EPG lookup is
     * grouped and namespaced by that playlist's source scope.
     */
    epgPlaylistId?: string;
    /**
     * Key of the portal (Xtream/Stalker) EPG answer for a live card, asked
     * for lazily once the card is on screen — see
     * `DashboardPortalLiveEpgPresenter`. Unset for M3U cards.
     */
    liveEpgSourceKey?: string | null;
    /**
     * `'pending'` while the card's first portal answer is on its way: the
     * 'channel' layout shows a placeholder instead of the subtitle. A later
     * refresh keeps the previous answer on screen, so it never flashes.
     */
    nowPlayingState?: 'pending' | null;

    /**
     * Optional EPG enrichment shown by the 'channel' rail layout. Populated
     * asynchronously after the card list is computed — when null/undefined
     * the channel card renders without the program subtitle/progress.
     */
    nowPlayingTitle?: string | null;
    /** Localised time range like "12:15 – 13:40". */
    nowPlayingTimeRange?: string | null;
    /** 0–100, % through the current program. */
    nowPlayingProgress?: number | null;

    /**
     * 0–100 watched, attached for movies/series with a resume position so
     * the cover layout can render a thin "watched up to here" bar at the
     * bottom of the poster. Live cards and content without a tracked
     * position leave this unset.
     */
    watchProgress?: number | null;

    /**
     * Localised "S{n} · E{n}" badge for series with a tracked episode
     * position. Renders as a small chip next to the card subtitle so the
     * user can see which episode they were on without opening the show.
     */
    episodeBadge?: string | null;

    /**
     * Localised "12 min left" for Continue Watching cards with a known
     * duration. Sits beside the episode chip in the meta row; absent when
     * the position carries no duration.
     */
    remainingLabel?: DashboardRemainingLabel | null;

    /**
     * Localised « Nouveau » on the poster's top corner, as the old Aurora's
     * `.cardBadge`: a title the provider added lately and not yet played
     * (Hugo's choice C46, 17 Nov 2026). Unset otherwise.
     */
    posterBadge?: string | null;

    /**
     * 4-7 (Hugo's choice C121 2 c, 24 Nov 2026: « 2, C » — the old star and
     * the ⋮, both): the star at the poster's bottom left, as Films' cards
     * have it (C68 A), for a film or a series it can write. Unset: no star.
     */
    favorite?: DashboardRailFavorite | null;
}

/**
 * Visual layout of the rail's cards.
 *  - 'cover': portrait poster (Netflix-style), used for movies/series and
 *    recently-added catalog items.
 *  - 'channel': compact horizontal info row (logo + channel name + current
 *    program + progress), used for live TV. TV station logos are small, so
 *    inflating them into 2:3 posters wastes space the cards never use.
 */
export type DashboardRailLayout = 'cover' | 'channel';

export interface DashboardRailActionSelection {
    action: DashboardRailAction;
    card: DashboardRailCard;
}

@Component({
    selector: 'lib-dashboard-rail',
    imports: [
        MatButtonModule,
        MatDividerModule,
        MatIcon,
        MatMenuModule,
        RouterLink,
        SheetPrefetchDirective,
        TranslatePipe,
    ],
    templateUrl: './dashboard-rail.component.html',
    // The phone's rows after the PC's (3R-TEL-ACCUEIL-F5), then the posters'
    // star (4-7) and « VU » (4-8): a component's sheet holds 15kB.
    styleUrls: [
        './dashboard-rail.component.scss',
        './dashboard-rail-phone.scss',
        './dashboard-rail-star.scss',
        './dashboard-rail-seen.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardRailComponent implements AfterViewInit, OnDestroy {
    private readonly settingsStore = inject(SettingsStore);
    private readonly scrollMemory = inject(WorkspaceScrollMemoryService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    readonly label = input.required<string>();
    readonly items = input.required<DashboardRailCard[]>();
    readonly seeAllLink = input<string[] | null>(null);
    readonly seeAllState = input<Record<string, unknown> | null>(null);
    /** « Nouveautés › » (3R-NOUVEAUTES-ECRAN): the page of the last update's titles. */
    readonly newTitlesLink = input<string | null>(null);
    readonly aspectRatio = input<string>('2 / 3');
    readonly layout = input<DashboardRailLayout>('cover');
    readonly testId = input<string | null>(null);
    readonly actionSelected = output<DashboardRailActionSelection>();
    /**
     * The cards inside (or just beyond, see `rootMargin`) the rail's
     * viewport, in item order; emitted whenever that set changes. Lets the
     * host ask for per-card data — portal EPG — only for cards the user can
     * see. Environments without `IntersectionObserver` report every card.
     */
    readonly visibleCardsChanged = output<DashboardRailCard[]>();
    /**
     * True total in the underlying dataset. Shown as a count badge next to
     * the rail label. Falls back to `items().length` when not supplied.
     */
    readonly totalCount = input<number | null>(null);
    /**
     * Keeps the meta line under every cover card even when it is empty. A
     * rail that replaces a loading skeleton sets it: the skeleton always
     * draws that line, and a rail of cards without labels (movies with no
     * known duration) would otherwise come in shorter.
     */
    readonly reserveMetaLine = input(false);
    /**
     * The old Aurora's "Continue watching" cards (`.resumeCard`): wide 16:9
     * pictures cropped from the top, the bar of what is watched across their
     * foot, and a "▶ Resume" pill that shows once the pointer rests on one.
     */
    readonly resume = input(false);
    /**
     * 4-26: a click (Enter, Space) on a cover card plays it instead of
     * following its link — the offline rail's downloads; `cardPlayed` says
     * which. The card stays a focusable button, its ⋮ keeps its actions.
     */
    readonly cardsPlay = input(false);
    readonly cardPlayed = output<DashboardRailCard>();
    /**
     * The label of a "Remove all" button in the rail's header, or null for
     * none. Clicking it emits `clearAllRequested`; the host confirms and
     * removes (Hugo, 17 Nov 2026 at 21:31: « un bouton sup pour les
     * films/series dans reprendre soit pour tout ou pour chaque […] pareil
     * pour direct »; the old Aurora's "Vider" of its resume and channel rows).
     */
    readonly clearAllLabel = input<string | null>(null);
    /**
     * Its bubble, as the old « Vider » had one: what it removes, and what
     * stays (accueil.md, « Bulles de « Vider » »).
     */
    readonly clearAllHint = input<string | null>(null);
    readonly clearAllRequested = output<void>();
    /**
     * The saved favorites' keys (`DashboardRailFavorite.key`): a star lit
     * when its card's key is in. Read by the template alone, so a favorite
     * added or removed changes one class, never the card list.
     */
    readonly favoriteKeys = input<ReadonlySet<string> | null>(null);
    /** A poster's star clicked: the host adds the title or removes it. */
    readonly favoriteToggled = output<DashboardRailCard>();
    protected readonly starIcons = injectDashboardRailStarIcons();
    /** The watched films' keys (4-8): a film poster in shows « VU ». */
    readonly seenKeys = input<ReadonlySet<string> | null>(null);
    protected readonly seenIcon = injectDashboardRailSeenIcon();
    /** Each poster's star lit and « VU » (`dashboardRailMarks`). */
    protected readonly marks = dashboardRailMarks(
        this.favoriteKeys,
        this.seenKeys
    );

    private readonly viewport =
        viewChild.required<ElementRef<HTMLDivElement>>('viewport');
    private readonly track =
        viewChild.required<ElementRef<HTMLDivElement>>('track');
    private readonly cardElements =
        viewChildren<ElementRef<HTMLElement>>('cardEl');

    readonly canScrollLeft = signal(false);
    readonly canScrollRight = signal(false);
    /** The channel rows whose logo broke, by card id. */
    readonly failedImages = signal<Record<string, true>>({});
    protected readonly pictures = new DashboardRailPictures(this.resume, () =>
        this.cards.near()
    );
    /** The cards its window shows, then all of them (5-ACCUEIL-F4). */
    protected readonly cards = dashboardRailFirstCards(this);

    private resizeObserver?: ResizeObserver;
    private intersectionObserver?: IntersectionObserver;
    private readonly visibleCardIds = new Set<string>();
    private lastVisibleSignature: string | null = null;
    /** Its cards changed: the next notice of its size takes it to its start. */
    private startsOver = false;
    /** Last mouse, pen or touch press inside the track. */
    private pointerPress: { timeStamp: number; touch: boolean } | null = null;

    /**
     * Which cards the rail shows, in order. Hosts rebuild their card objects
     * on every clock tick (live progress); only a change of
     * this identity is a new rail worth scrolling back to the start for or
     * re-observing.
     */
    private readonly cardIds = computed(() =>
        JSON.stringify(this.items().map((card) => card.id))
    );
    private hasShownCards = false;

    constructor() {
        effect(() => {
            this.cardIds();
            // A new rail is at its start already, or where a Back put it.
            if (this.hasShownCards) untracked(() => this.startOver());
            this.hasShownCards = true;
        });
        // The rendered card set changed: watch the new elements. Reading the
        // ids too keeps an id-only change (same elements, new cards) from
        // leaving a stale visible set behind.
        effect(() => {
            const elements = this.cardElements();
            this.cardIds();
            untracked(() => this.observeCards(elements));
        });
    }

    ngAfterViewInit(): void {
        const track = this.track().nativeElement;
        this.pictures.watch(track);
        // Native too: a template `(scroll)` redrew every card and the page at
        // each frame of a scroll, for two arrows that seldom change.
        track.addEventListener('scroll', () => this.updateScrollState(), {
            passive: true,
        });
        // No reading here: in the first render it forced a layout per rail
        // (4.67 of the Accueil's 29.4 ms, V, 18 Nov 2026). The observer's
        // first notice reads the track once the browser has laid it out;
        // the arrows stay hidden until a hover anyway.
        this.resizeObserver = new ResizeObserver(() => this.onTrackLaidOut());
        this.resizeObserver.observe(track);
    }

    ngOnDestroy(): void {
        this.resizeObserver?.disconnect();
        this.intersectionObserver?.disconnect();
    }

    private observeCards(elements: readonly ElementRef<HTMLElement>[]): void {
        const renderedIds = new Set(
            elements.map((element) => element.nativeElement.dataset['cardId'])
        );
        for (const id of [...this.visibleCardIds]) {
            if (!renderedIds.has(id)) this.visibleCardIds.delete(id);
        }

        if (typeof IntersectionObserver === 'undefined') {
            for (const id of renderedIds) {
                if (id) this.visibleCardIds.add(id);
            }
            this.emitVisibleCards();
            return;
        }

        this.intersectionObserver?.disconnect();
        // Cards that left the list are reported gone at once; the observer's
        // initial notifications then settle the cards that are still here.
        this.emitVisibleCards();
        if (elements.length === 0) {
            return;
        }
        // Lazily created: the first non-empty card list means the track
        // exists. A margin of roughly one card lets the next card's answer
        // arrive before the user scrolls to it. Observing fires an initial
        // notification for every target, which settles the visible set.
        this.intersectionObserver ??= new IntersectionObserver(
            (entries) => this.onCardsIntersect(entries),
            {
                root: this.track().nativeElement,
                rootMargin: '0px 160px 0px 160px',
                threshold: 0,
            }
        );
        for (const element of elements) {
            this.intersectionObserver.observe(element.nativeElement);
        }
    }

    private onCardsIntersect(entries: IntersectionObserverEntry[]): void {
        for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset['cardId'];
            if (!id) continue;
            if (entry.isIntersecting) {
                this.visibleCardIds.add(id);
            } else {
                this.visibleCardIds.delete(id);
            }
        }
        this.emitVisibleCards();
    }

    private emitVisibleCards(): void {
        const visible = this.items().filter((card) =>
            this.visibleCardIds.has(card.id)
        );
        const signature = visible.map((card) => card.id).join('\u0000');
        if (signature === this.lastVisibleSignature) return;
        this.lastVisibleSignature = signature;
        this.visibleCardsChanged.emit(visible);
    }

    /**
     * Brings a card that receives keyboard or programmatic focus (Tab or
     * `focus()`) fully into view; focus caused by a mouse or touch press
     * leaves the rail where it is.
     * Chromium skips its own focus scroll when 32px or more of the element
     * already shows, which left a card partly hidden under the edge fade
     * when the rail overflows by less than a card. A plain "nearest" scroll
     * is not enough either: mandatory snapping can round it back to where
     * the card is still cut off. So the rail moves to the first card-start
     * snap position that reveals the whole card. The visible area is the
     * viewport, not the track, whose padding bleeds under the fades.
     */
    onTrackFocusIn(event: FocusEvent): void {
        if (this.isFocusFromPointerPress(event)) return;
        const card =
            event.target instanceof Element
                ? event.target.closest<HTMLElement>('.rail__card')
                : null;
        if (!card) return;
        const track = this.track().nativeElement;
        const visible = this.viewport().nativeElement.getBoundingClientRect();
        const rect = card.getBoundingClientRect();
        const hiddenLeft = rect.left < visible.left - 1;
        if (!hiddenLeft && rect.right <= visible.right + 1) return;

        // Scroll offset that aligns an element's start with the visible
        // edge — where `scroll-padding-inline-start` makes each card snap.
        const snapOffset = (element: HTMLElement) =>
            track.scrollLeft +
            element.getBoundingClientRect().left -
            visible.left;
        const maxLeft = track.scrollWidth - track.clientWidth;
        let left = maxLeft;
        // A card wider than the visible area (a narrow window, or zoom) can
        // never fit: show its start rather than a later card's snap point,
        // which would move it offscreen.
        if (
            hiddenLeft ||
            rect.right - rect.left > visible.right - visible.left
        ) {
            left = snapOffset(card);
        } else {
            const needed = track.scrollLeft + rect.right - visible.right;
            for (const { nativeElement } of this.cardElements()) {
                const offset = snapOffset(nativeElement);
                if (offset >= needed - 1) {
                    left = offset;
                    break;
                }
            }
        }
        track.scrollTo({
            left: Math.max(0, Math.min(left, maxLeft)),
            behavior: 'auto',
        });
    }

    onTrackPointerDown(event: PointerEvent): void {
        this.pointerPress = {
            timeStamp: event.timeStamp,
            touch: event.pointerType === 'touch',
        };
    }

    /**
     * A press focuses the card it lands on too, but scrolling then would
     * slide the card from under the pointer and lose the click. A mouse or
     * pen focuses on the mousedown right after the pointerdown; a tap only
     * with the compatibility mouse events once the finger lifts, so it gets
     * the CDK FocusMonitor's 650ms touch buffer. Focus later than that, such
     * as `focus()` after a click elsewhere, is not the press's. Only
     * timestamps are compared: nothing in the DOM changes before the click.
     */
    private isFocusFromPointerPress(event: FocusEvent): boolean {
        const press = this.pointerPress;
        if (!press) return false;
        const elapsed = event.timeStamp - press.timeStamp;
        return elapsed >= 0 && elapsed <= (press.touch ? 650 : 100);
    }

    scrollBy(direction: 1 | -1): void {
        const el = this.track().nativeElement;
        el.scrollBy({
            left: direction * el.clientWidth * 0.85,
            behavior: 'smooth',
        });
    }

    markFailed(id: string): void {
        this.failedImages.update((state) =>
            state[id] ? state : { ...state, [id]: true }
        );
    }

    stopActionEvent(event: Event): void {
        event.stopPropagation();
    }

    playCard(card: DashboardRailCard, event: Event): void {
        if (!this.cardsPlay()) return;
        event.preventDefault();
        this.cardPlayed.emit(card);
    }

    /**
     * A poster's star clicked: a sibling of the card's link, so the page
     * stays; the host writes the favorite, and the star follows the
     * favorites once they are read again.
     */
    protected onFavoriteClick(card: DashboardRailCard, event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.favoriteToggled.emit(card);
    }

    /**
     * C145 d2: the sheet of a film's or series' card the pointer rests on
     * (`urgent` once pressed), asked ahead with the card's own playlist —
     * the one its link opens; any other card asks nothing.
     */
    prefetchCard(card: DashboardRailCard, urgent: boolean): void {
        const target = this.sheetPrefetch && sheetTargetOfLink(card.link);
        if (target) this.sheetPrefetch?.prefetch(target, urgent);
    }

    /**
     * A channel's name is written as Live TV writes it: its frames off
     * (« FRANCE 2 FHD ◉ » → « FRANCE 2 FHD », idea 7), then IPTVnator's
     * "strip country prefix" setting — the card's data keeps the provider's
     * name. A film's or a series' is written as the old Aurora wrote it under
     * its poster — without its language head, its year kept ("Hope Floats
     * (1998)", 125142.png) — its language framed on the poster instead, and
     * its closing country only where its account needs it (D798).
     */
    protected cardTitle(card: DashboardRailCard): string {
        if (isCatalogTitle(card))
            return dashboardTitleDisplay(
                card.title,
                card.titleCountries ?? null
            ).cardName;
        const live = card.contentType === 'live';
        return applyChannelNameStrip(
            live ? channelNameWithoutFrames(card.title) : card.title,
            live && this.settingsStore.stripCountryPrefix?.()
        );
    }

    /**
     * The old `.posterLangue`: "FR" on the poster's corner, or nothing — the
     * language its name tells, else the one its category names (D1202).
     */
    protected cardLanguage(card: DashboardRailCard): string | null {
        return isCatalogTitle(card)
            ? (dashboardTitleDisplay(card.title).language ??
                  categoryLanguageShown(card.categoryName))
            : null;
    }

    /**
     * The old `.cardTags`: the qualities a film's name tells (4K, HDR,
     * VOSTFR…), as Films' cards show them. Its « Reprendre » cards had none
     * (`resumeCard`, HomePage.tsx:656-690).
     */
    protected cardQualities(card: DashboardRailCard): readonly string[] {
        return isCatalogTitle(card) && !this.resume()
            ? dashboardTitleQualities(card.title)
            : NO_QUALITIES;
    }

    /**
     * A row of the ⋮. Its click goes on to the menu's panel, which closes on
     * it: stopped here, the menu stayed open until its card left, so for good
     * on a series marked watched, whose card goes on with the next episode
     * (5-ACCUEIL-RETIRER-UNE-CARTE-AU-CLIC-F4).
     */
    selectAction(card: DashboardRailCard, action: DashboardRailAction): void {
        this.actionSelected.emit({ card, action });
    }

    private updateScrollState(): void {
        const el = this.track().nativeElement;
        this.canScrollLeft.set(el.scrollLeft > 4);
        this.canScrollRight.set(
            el.scrollLeft + el.clientWidth < el.scrollWidth - 4
        );
    }

    /**
     * New cards are shown from the rail's start. The observer, asked again,
     * answers once they are laid out and before they are painted: two frames
     * later, they first showed where the old ones had been left. Scrolled in
     * their own render, the track would stop at the card that used to be
     * first: until its next layout, Chromium snaps to the cards of the last.
     */
    private startOver(): void {
        const track = this.track().nativeElement;
        this.startsOver = true;
        // `observe` alone does nothing for an element already observed.
        this.resizeObserver?.unobserve(track);
        this.resizeObserver?.observe(track);
    }

    private onTrackLaidOut(): void {
        if (this.startsOver) {
            this.startsOver = false;
            if (!this.scrollMemory.holdsRail(this.testId())) {
                this.track().nativeElement.scrollTo({
                    left: 0,
                    behavior: 'auto',
                });
            }
        }
        this.updateScrollState();
    }
}
