import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { TmdbCardPostersService } from '@iptvnator/services';
import {
    foldSearchText,
    isCatalogUnavailable,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_SHEET_PREFETCH,
    PortalPlaybackPositions,
    RemainingTimeLabel,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    posterInitials,
    PosterTwins,
    SheetPrefetchDirective,
} from '@iptvnator/ui/components';
import {
    ContentCardCategoryNames,
    shownCardName,
} from '../content-card/content-card-category-names';
import {
    GridPosterArtwork,
    tmdbPosterOf,
} from '../grid-list/grid-poster-artwork';
import { PosterDrawnDirective } from '../grid-list/poster-drawn.directive';
import { FavoritesEmptyPill } from './unified-collection-favorites-empty';
import { prefetchCollectionSheet } from './unified-collection-prefetch';
import { collectionItemHolds } from './unified-collection-search';
import { groupHistoryByDay, historyRowTime } from './unified-history-days';
import {
    HistoryPositionIndexes,
    HistoryResumeCard,
    historyResumeAccounts,
    historyResumeCards,
    HistoryRowState,
    historyRowState,
    indexHistoryPositions,
} from './unified-history-resume';

/** What the old app's « ailleurs » block says when a filter leaves nothing. */
export interface HistoryEmptyView {
    readonly titleKey: string;
    readonly query: string;
    readonly sentenceKey: string | null;
    readonly showAll: boolean;
    readonly sectionKey: string | null;
    readonly clearSearch: boolean;
}

type HistoryKind = Exclude<FavoritesEmptyPill, 'all'>;

const NONE: Record<HistoryKind, string> = {
    movie: 'WORKSPACE.HISTORY.NONE_MOVIES',
    series: 'WORKSPACE.HISTORY.NONE_SERIES',
    live: 'WORKSPACE.HISTORY.NONE_LIVE',
};
const NOT_IN: Record<FavoritesEmptyPill, string> = {
    all: 'WORKSPACE.HISTORY.NOT_IN_ALL',
    movie: 'WORKSPACE.HISTORY.NOT_IN_MOVIES',
    series: 'WORKSPACE.HISTORY.NOT_IN_SERIES',
    live: 'WORKSPACE.HISTORY.NOT_IN_LIVE',
};
const SEE: Record<HistoryKind, string> = {
    movie: 'WORKSPACE.HISTORY.SEE_MOVIES',
    series: 'WORKSPACE.HISTORY.SEE_SERIES',
    live: 'WORKSPACE.HISTORY.SEE_LIVE',
};

/**
 * The old app's empty block, its words adapted to IPTVnator's kinds
 * (series instead of episodes) and without its counting sentence (« Ton
 * historique compte 3 films… »): Hugo wants no number of what he watched
 * (20 Nov 2026 at 04:11).
 */
export function historyEmptyView(options: {
    shown: number;
    filter: FavoritesEmptyPill;
    query: string;
    /** Rows « Tout » would show with the same search. */
    elsewhere: number;
    hasSection: boolean;
}): HistoryEmptyView | null {
    const { shown, filter, query, elsewhere, hasSection } = options;
    if (shown > 0) return null;
    const showAll = filter !== 'all' && elsewhere > 0;
    if (query) {
        return {
            titleKey: NOT_IN[filter],
            query,
            sentenceKey: elsewhere > 0 ? null : 'WORKSPACE.HISTORY.NOWHERE',
            showAll,
            sectionKey: null,
            clearSearch: true,
        };
    }
    if (filter === 'all') {
        return {
            titleKey: 'WORKSPACE.HISTORY.EMPTY_TITLE',
            query,
            sentenceKey: 'WORKSPACE.HISTORY.EMPTY_SENTENCE',
            showAll: false,
            sectionKey: null,
            clearSearch: false,
        };
    }
    return {
        titleKey: NONE[filter],
        query,
        sentenceKey: elsewhere > 0 ? null : 'WORKSPACE.HISTORY.EMPTY_SENTENCE',
        showAll,
        sectionKey: hasSection ? SEE[filter] : null,
        clearSearch: false,
    };
}

/**
 * A picture fades in once read; initials until then, or for none. Heard by
 * one native listener on the page, on the way down (`load` does not
 * bubble): the app is zoneless, and a template `(load)` had the whole page
 * checked again at every picture that came, for a class no binding reads.
 */
function showLoadedPicture({ target }: Event): void {
    if (target instanceof HTMLImageElement) target.classList.add('shown');
}

/**
 * The history as the old Aurora drew it (`notes/ecrans-ancien/historique.md`
 * § 0 point 6): the rows day by day, each with its 16:9 picture, its title,
 * when it was opened, and its bin. IPTVnator's rows, actions and stores are
 * unchanged; only how they are drawn.
 */
@Component({
    selector: 'app-unified-history-days',
    templateUrl: './unified-history-days.component.html',
    styleUrls: [
        './unified-history-days.component.scss',
        // A phone held upright: the mock's timeline, after the PC's.
        './unified-history-days-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatIconModule,
        MatTooltip,
        PosterDrawnDirective,
        SheetPrefetchDirective,
        TranslatePipe,
    ],
})
export class UnifiedHistoryDaysComponent {
    /** The rows of the pill on, every account's or this one's. */
    readonly items = input.required<readonly UnifiedCollectionItem[]>();
    /** Every row shown under « Tout »: says whether the others hold some. */
    readonly allItems = input<readonly UnifiedCollectionItem[]>([]);
    readonly filter = input<FavoritesEmptyPill>('all');
    readonly searchTerm = input('');
    /** Where « Voir les films » leads; `null` without an active account. */
    readonly sectionPath = input<readonly string[] | null>(null);
    /** While the rows load: grey rows in their place. */
    readonly skeleton = input(false);

    readonly opened = output<UnifiedCollectionItem>();
    readonly channelOpened = output<UnifiedCollectionItem>();
    readonly removed = output<UnifiedCollectionItem>();
    readonly showAllRequested = output<void>();
    readonly searchCleared = output<void>();

    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly tmdbPosters = inject(TmdbCardPostersService);
    private readonly cardNames = inject(ContentCardCategoryNames);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    /** The pictures that broke: the next address is drawn, then initials. */
    protected readonly artwork = new GridPosterArtwork(inject(PosterTwins));
    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        {
            initialValue:
                this.translate.currentLang ||
                this.translate.defaultLang ||
                'en',
        }
    );

    readonly skeletonRows = [0, 1, 2, 3, 4, 5];
    readonly isUnavailable = isCatalogUnavailable;

    private readonly term = computed(() =>
        foldSearchText(this.searchTerm().trim())
    );
    private matching(
        rows: readonly UnifiedCollectionItem[]
    ): readonly UnifiedCollectionItem[] {
        const term = this.term();
        return term
            ? rows.filter((row) => collectionItemHolds(row, term))
            : rows;
    }

    readonly shownItems = computed(() => this.matching(this.items()));
    readonly days = computed(() =>
        groupHistoryByDay(this.shownItems(), this.language())
    );

    /** The positions, absent in a host that keeps none (no cards, no bars). */
    private readonly playback = inject(PORTAL_PLAYBACK_POSITIONS, {
        optional: true,
    });
    /** Each account's positions once read; a failed read stays out. */
    private readonly positionIndexes = signal<HistoryPositionIndexes>(
        new Map()
    );
    /**
     * Accounts asked once for this page's life: the page is rebuilt when a
     * film's page closes, so a position saved there is read again.
     */
    private readonly askedAccounts = new Set<string>();
    private destroyed = false;

    /** The rows « Reprendre » draws from: every kind, or the pill's own. */
    private readonly resumeRows = computed(() => {
        const all = this.allItems();
        const rows = all.length > 0 ? all : this.items();
        const kind = this.filter();
        return kind === 'all'
            ? rows
            : rows.filter((row) => row.contentType === kind);
    });

    /**
     * The old app's « Reprendre » cards, four at most. None while the rows
     * load, during a search (the cards would not follow it), under the
     * channels' pill, or before the positions are read: the list never
     * waits for them.
     */
    readonly resumeCards = computed<readonly HistoryResumeCard[]>(() => {
        if (
            this.skeleton() ||
            this.searchTerm().trim() !== '' ||
            this.filter() === 'live'
        ) {
            return [];
        }
        return historyResumeCards(this.resumeRows(), this.positionIndexes());
    });

    /** Each started row's watched share and what is left, by its uid. */
    private readonly rowProgress = computed(() => {
        const indexes = this.positionIndexes();
        const shares = new Map<string, HistoryRowState>();
        if (indexes.size === 0) return shares;
        for (const row of this.shownItems()) {
            const state = historyRowState(row, indexes.get(row.playlistId));
            if (state !== null) shares.set(row.uid, state);
        }
        return shares;
    });

    constructor() {
        const page = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        page.addEventListener('load', showLoadedPicture, true);
        inject(DestroyRef).onDestroy(() => {
            this.destroyed = true;
            page.removeEventListener('load', showLoadedPicture, true);
        });
        effect(() => {
            const accounts = historyResumeAccounts([
                ...this.items(),
                ...this.allItems(),
            ]);
            untracked(() => this.readPositions(accounts));
        });
    }
    readonly empty = computed(() =>
        historyEmptyView({
            shown: this.shownItems().length,
            filter: this.filter(),
            query: this.searchTerm().trim(),
            elsewhere: this.matching(this.allItems()).length,
            hasSection: this.sectionPath() !== null,
        })
    );

    time(item: UnifiedCollectionItem): string {
        return historyRowTime(item.viewedAt, this.language());
    }

    /**
     * The grid's own words for a title the account no longer has, or whose
     * section is switched off (« Films — Désactivé »), joined by « — ».
     */
    statusKeys(item: UnifiedCollectionItem): readonly string[] {
        if (isCatalogUnavailable(item)) {
            return [
                item.catalogStatus === 'missing'
                    ? 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
                    : 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN',
            ];
        }
        if (!item.catalogDisabled) return [];
        return [
            item.contentType === 'movie' ? 'PORTALS.MOVIES' : 'PORTALS.SERIES',
            'SETTINGS.STATUS_DISABLED',
        ];
    }

    /**
     * The picture a row draws: its own, then, as Films' cards, the same file
     * at TMDB and the poster TMDB gave the name; a channel's logo alone.
     */
    picture(item: UnifiedCollectionItem): string {
        const live = item.contentType === 'live';
        const own = live
            ? (item.logo ?? item.posterUrl)
            : (item.posterUrl ?? item.logo);
        const shown = this.artwork.shown(own ?? undefined, live, () =>
            tmdbPosterOf(
                this.tmdbPosters,
                { name: item.name },
                item.contentType
            )
        );
        return shown ?? '';
    }

    /** The name its card shows: « Le Masque (2022) », never the raw one. */
    name(item: UnifiedCollectionItem): string {
        return shownCardName(item.name, item.contentType);
    }

    /**
     * The language set apart from that name, the one its card frames: the
     * old app's small tag before the title (`TitreDuFournisseur`).
     */
    titleLanguage(item: UnifiedCollectionItem): string | null {
        return this.cardNames.language(
            item.name,
            item.contentType,
            item.playlistId,
            item.categoryId
        );
    }

    /** « FR - Dune (2021) » → « D », the letters Films' poster draws. */
    initials(item: UnifiedCollectionItem): string {
        return posterInitials(item.name).letters;
    }

    open(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        if (item.contentType === 'live') {
            this.channelOpened.emit(item);
        } else {
            this.opened.emit(item);
        }
    }

    /**
     * C145 d2: a row or a « Reprendre » card rested on (`urgent` once
     * pressed) asks its sheet ahead, as every other card does; the rows by
     * day had been left out.
     */
    prefetch(item: UnifiedCollectionItem, urgent: boolean): void {
        prefetchCollectionSheet(this.sheetPrefetch, item, urgent);
    }

    openSection(): void {
        const path = this.sectionPath();
        if (path) void this.router.navigate([...path]);
    }

    /** A started row's watched share (0–100), `null` for the others. */
    progress(item: UnifiedCollectionItem): number | null {
        return this.rowProgress().get(item.uid)?.percent ?? null;
    }

    /** « il reste … » of a started row (the phone's, after its date). */
    remaining(item: UnifiedCollectionItem): RemainingTimeLabel | null {
        return this.rowProgress().get(item.uid)?.remaining ?? null;
    }

    /**
     * A card opens its title as its row does: the film's page, whose
     * « Reprendre » plays on from the saved second. The home's direct resume
     * lives in the dashboard's data service, out of this library's reach.
     */
    resume(card: HistoryResumeCard): void {
        this.open(card.item);
    }

    /**
     * Enter on a card: once, even held down; the button's own click that
     * Enter would add is cancelled, so the title never opens twice.
     */
    onResumeKey(event: Event, card: HistoryResumeCard): void {
        event.preventDefault();
        if ((event as KeyboardEvent).repeat) return;
        this.resume(card);
    }

    private readPositions(accounts: readonly string[]): void {
        const playback = this.playback;
        if (!playback) return;
        for (const playlistId of accounts) {
            if (this.askedAccounts.has(playlistId)) continue;
            this.askedAccounts.add(playlistId);
            // The home read them at launch: « Reprendre » is there with the
            // list, instead of pushing it down once the storage answers
            // (5-HISTORIQUE-REPRENDRE-DES-LA-1RE-IMAGE-F3).
            const known = playback.knownPlaybackPositions?.(playlistId);
            if (known) this.showPositions(playlistId, known);
            void this.readAccount(playback, playlistId);
        }
    }

    private async readAccount(
        playback: PortalPlaybackPositions,
        playlistId: string
    ): Promise<void> {
        let positions: readonly PlaybackPositionData[];
        try {
            positions = await playback.getAllPlaybackPositions(playlistId);
        } catch {
            // A failed read leaves this account's cards and bars as they
            // are, none if none were known; the history itself stays too.
            return;
        }
        if (!this.destroyed) this.showPositions(playlistId, positions);
    }

    private showPositions(
        playlistId: string,
        positions: readonly PlaybackPositionData[]
    ): void {
        const index = indexHistoryPositions(positions);
        this.positionIndexes.update((indexes) =>
            new Map(indexes).set(playlistId, index)
        );
    }
}
