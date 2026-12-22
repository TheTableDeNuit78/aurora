import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    HostListener,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import {
    CollectionScope,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { channelInitials } from '@iptvnator/shared/m3u-utils';
import { SheetPrefetchDirective } from '@iptvnator/ui/components';
import { LogoLoadedDirective } from '../grid-list/logo-loaded.directive';
import { frenchOnlyCollectionItems } from './unified-collection-french-only';
import { prefetchCollectionSheet } from './unified-collection-prefetch';

/** The old row's length (`FavoritesPage.tsx:234`). */
export const FAVORITES_SUGGESTIONS_MAX = 8;

/** One 16/9 thumbnail of the row: its picture, over its initials. */
export interface FavoritesSuggestion {
    readonly item: UnifiedCollectionItem;
    /** The poster, else the logo; `null` leaves the initials alone. */
    readonly image: string | null;
    /** Shown until the picture has loaded, and for good without one. */
    readonly initials: string;
}

/**
 * « Tu regardes souvent ça » (C93 A, Hugo, 20 Nov 2026 at 03:33): under the
 * empty Favourites screen, up to eight rows of the history, newest first, as
 * the old app drew them (`notes/ecrans-ancien/favoris.md` § 4, « L'écran
 * vide, au pixel »; old `FavoritesPage.tsx:224-260`). The page places it inside
 * that screen only, so the history is read only while it is shown. The rows
 * come from IPTVnator's own history service, in the page's scope; nothing is
 * stored, and no time watched nor any count is shown (C90 A). A click hands
 * the row back to the page, which opens it as its history does.
 */
@Component({
    selector: 'app-unified-favorites-suggestions',
    templateUrl: './unified-favorites-suggestions.component.html',
    styleUrl: './unified-favorites-suggestions.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [LogoLoadedDirective, SheetPrefetchDirective, TranslatePipe],
})
export class UnifiedFavoritesSuggestionsComponent {
    readonly scope = input.required<CollectionScope>();
    readonly playlistId = input<string | undefined>();
    readonly portalType = input<string | undefined>();
    /** A thumbnail was clicked: the page opens its row. */
    readonly opened = output<UnifiedCollectionItem>();

    private readonly recent = inject(UnifiedRecentDataService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    private readonly rows = signal<readonly UnifiedCollectionItem[]>([]);
    /** « Show French content only », as in the lists (C56 B, C142 a). */
    private readonly shownRows = frenchOnlyCollectionItems(this.rows);
    /** Bumped when the history changes elsewhere, to read it again. */
    private readonly version = signal(0);
    private request = 0;

    readonly suggestions = computed<readonly FavoritesSuggestion[]>(() =>
        this.shownRows()
            .slice(0, FAVORITES_SUGGESTIONS_MAX)
            .map((item) => ({
                item,
                image: item.posterUrl || item.logo || null,
                initials: channelInitials(item.name),
            }))
    );

    constructor() {
        effect(() => {
            this.version();
            const scope = this.scope();
            const playlistId = this.playlistId();
            const portalType = this.portalType();
            const id = ++this.request;
            untracked(() => void this.load(id, scope, playlistId, portalType));
        });
    }

    /**
     * C145 d2: a film's or series' thumbnail the pointer rests on (`urgent`
     * once pressed) asks its sheet ahead, as the history's cards do.
     */
    prefetch(item: UnifiedCollectionItem, urgent: boolean): void {
        prefetchCollectionSheet(this.sheetPrefetch, item, urgent);
    }

    @HostListener('window:iptvnator-history-changed')
    onHistoryChanged(): void {
        this.version.update((value) => value + 1);
    }

    /** Only the last request's answer is kept; a failed read shows nothing. */
    private async load(
        id: number,
        scope: CollectionScope,
        playlistId: string | undefined,
        portalType: string | undefined
    ): Promise<void> {
        let items: readonly UnifiedCollectionItem[] = [];
        try {
            items = await this.recent.getRecentItems(
                scope,
                playlistId,
                portalType
            );
        } catch {
            items = [];
        }
        if (id === this.request) {
            this.rows.set(items);
        }
    }
}
