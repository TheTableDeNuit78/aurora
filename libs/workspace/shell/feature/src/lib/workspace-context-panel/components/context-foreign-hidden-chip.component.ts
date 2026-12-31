import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    parseXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import {
    type CategoryListRequest,
    categoryListRequest,
    EveryXtreamCategoryService,
} from '../every-xtream-category.service';
import {
    foreignHiddenInBase,
    foreignHiddenInPcList,
} from './foreign-hidden-categories';

const KEYS = 'WORKSPACE.CONTEXT.FOREIGN_HIDDEN';

/**
 * 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »): under « Tout », the column of
 * Direct, Films and Séries says how many categories "Show French content
 * only" keeps off it — « ⊘ 12 d’une autre langue » — where nothing said it
 * (the old Aurora's chip, `CatalogBrowser.tsx:1369-1378`). The old one led
 * to the settings; this one opens « Catégories à afficher », where each of
 * them, or its group, is ticked to be seen anyway (C40 B). On the PC its own
 * base and the categories shown by hand; on a phone its PC feeds, the PC's
 * list. A browser fed by the provider alone has no such list to tick: no
 * chip there.
 */
@Component({
    selector: 'app-context-foreign-hidden-chip',
    imports: [MatIcon, TranslatePipe],
    template: `
        @if (count() > 0) {
            <button
                type="button"
                class="foreign-hidden-chip"
                data-test-id="context-foreign-hidden-chip"
                [attr.title]="KEYS + '.TITLE' | translate"
                (click)="choose()()"
            >
                <mat-icon
                    class="foreign-hidden-chip__icon"
                    aria-hidden="true"
                    svgIcon="block"
                />
                {{ KEYS + '.CHIP' | translate: { count: count() } }}
            </button>
        }
    `,
    styleUrl: './context-foreign-hidden-chip.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContextForeignHiddenChipComponent {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly dbService = inject(DatabaseService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly every = inject(EveryXtreamCategoryService);
    protected readonly KEYS = KEYS;

    readonly provider = input.required<string>();
    readonly playlistId = input.required<string>();
    readonly section = input.required<string>();
    /**
     * A click: the column opens « Catégories à afficher ». An input: the
     * column sets this line by its class (`context-column-lines.ts`).
     */
    readonly choose = input<() => void>(() => undefined);

    /** Direct's, Films' or Séries' list of an Xtream account, option on. */
    private readonly request = computed(() =>
        this.provider() !== 'xtreams' ||
        !this.dataSource ||
        this.settingsStore.showFrenchContentOnly?.() === false
            ? null
            : categoryListRequest(this.playlistId(), this.section())
    );

    /** What the last read said, from the first image; see the service. */
    readonly count = computed(() => {
        const request = this.request();
        return (request && this.every.foreignHidden(request.key)) ?? 0;
    });

    constructor() {
        // Read again whenever the store's list changes — a reload after the
        // dialog saved, the option ticked, another account — once it has
        // loaded, a turn after the column (as its own count does).
        effect((onCleanup) => {
            const request = this.request();
            const shown = this.xtreamStore.getCategoriesBySelectedType();
            if (!request || this.xtreamStore.isLoadingCategories()) return;
            let current = true;
            const later = setTimeout(() =>
                this.countHidden(request, shown).then(
                    (count) => {
                        if (current && count !== null) {
                            this.every.keepForeignHidden(request.key, count);
                        }
                    },
                    // Unread, the column stays as it is, without a word.
                    () => undefined
                )
            );
            onCleanup(() => {
                current = false;
                clearTimeout(later);
            });
        });
    }

    /**
     * The count, 0 where no list of hidden ones can be read. Null when nothing
     * was counted: the base has no category, its first import failed or
     * « Mettre à jour les listes » has just emptied it. The last count stays.
     */
    private async countHidden(
        request: CategoryListRequest,
        shown: object
    ): Promise<number | null> {
        if (this.runtime.supportsXtreamSqliteDataSource) {
            const [rows, saved] = await Promise.all([
                this.every.read(request, shown),
                this.dbService.getAppState(
                    xtreamCategoryLanguageExceptionsKey(request.playlistId)
                ),
            ]);
            if (!rows.length) return null;
            const shownByHand = new Set(
                parseXtreamCategoryLanguageExceptions(saved)
                    .filter((row) => row.categoryType === request.type)
                    .map((row) => row.xtreamId)
            );
            return foreignHiddenInBase(rows, shownByHand);
        }
        const lists = await this.dataSource?.pcCategoryLists?.();
        const list = await lists?.read(request.playlistId, request.type);
        return list ? foreignHiddenInPcList(list) : 0;
    }
}
