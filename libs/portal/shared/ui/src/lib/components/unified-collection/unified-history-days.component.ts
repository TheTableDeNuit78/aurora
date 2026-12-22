import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import {
    foldSearchText,
    isCatalogUnavailable,
} from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { FavoritesEmptyPill } from './unified-collection-favorites-empty';
import { groupHistoryByDay, historyRowTime } from './unified-history-days';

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
 * The history as the old Aurora drew it (`notes/ecrans-ancien/historique.md`
 * § 0 point 6): the rows day by day, each with its 16:9 picture, its title,
 * when it was opened, and its bin. IPTVnator's rows, actions and stores are
 * unchanged; only how they are drawn.
 */
@Component({
    selector: 'app-unified-history-days',
    templateUrl: './unified-history-days.component.html',
    styleUrl: './unified-history-days.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, MatTooltip, TranslatePipe],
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
            ? rows.filter((row) => foldSearchText(row.name).includes(term))
            : rows;
    }

    readonly shownItems = computed(() => this.matching(this.items()));
    readonly days = computed(() =>
        groupHistoryByDay(this.shownItems(), this.language())
    );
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

    picture(item: UnifiedCollectionItem): string {
        return (
            (item.contentType === 'live'
                ? (item.logo ?? item.posterUrl)
                : (item.posterUrl ?? item.logo)) ?? ''
        );
    }

    /** « Le Bureau des légendes » → « LB », as the old app's poster did. */
    initials(name: string): string {
        return name
            .split(/\s+/)
            .filter((word) => /\p{L}|\p{N}/u.test(word))
            .slice(0, 2)
            .map((word) => [...word][0]?.toLocaleUpperCase() ?? '')
            .join('');
    }

    open(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        if (item.contentType === 'live') {
            this.channelOpened.emit(item);
        } else {
            this.opened.emit(item);
        }
    }

    openSection(): void {
        const path = this.sectionPath();
        if (path) void this.router.navigate([...path]);
    }

    /** The picture fades in once read; a broken one gives way to initials. */
    onPictureLoaded(event: Event): void {
        (event.target as HTMLElement).classList.add('shown');
    }

    onPictureFailed(event: Event): void {
        (event.target as HTMLElement)
            .closest('.hist-poster')
            ?.classList.add('hist-poster--failed');
    }
}
