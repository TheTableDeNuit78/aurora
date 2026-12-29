import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DbCategoryType,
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
    foreignHiddenInBase,
    foreignHiddenInPcList,
} from './foreign-hidden-categories';

const KEYS = 'WORKSPACE.CONTEXT.FOREIGN_HIDDEN';

interface ChipRequest {
    readonly key: string;
    readonly playlistId: string;
    readonly type: DbCategoryType;
}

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
                (click)="choose.emit()"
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
    protected readonly KEYS = KEYS;

    readonly provider = input.required<string>();
    readonly playlistId = input.required<string>();
    readonly section = input.required<string>();
    /** A click: the column opens « Catégories à afficher ». */
    readonly choose = output<void>();

    /** Direct's, Films' or Séries' list of an Xtream account, option on. */
    private readonly request = computed((): ChipRequest | null => {
        const section = this.section();
        const type: DbCategoryType | null =
            section === 'vod'
                ? 'movies'
                : section === 'series'
                  ? 'series'
                  : section === 'live'
                    ? 'live'
                    : null;
        if (
            !type ||
            this.provider() !== 'xtreams' ||
            !this.dataSource ||
            this.settingsStore.showFrenchContentOnly?.() === false
        ) {
            return null;
        }
        const playlistId = this.playlistId();
        return { key: `${playlistId}\n${type}`, playlistId, type };
    });

    private readonly read = signal<{
        readonly key: string;
        readonly count: number;
    } | null>(null);

    readonly count = computed(() => {
        const request = this.request();
        const read = this.read();
        return request && read?.key === request.key ? read.count : 0;
    });

    constructor() {
        // Read again whenever the store's list changes — a reload after the
        // dialog saved, the option ticked, another account — once it has
        // loaded, a turn after the column (as its own count does).
        effect((onCleanup) => {
            const request = this.request();
            this.xtreamStore.getCategoriesBySelectedType();
            if (!request || this.xtreamStore.isLoadingCategories()) return;
            let current = true;
            const later = setTimeout(() =>
                this.countHidden(request).then(
                    (count) => {
                        if (current && count !== null) {
                            this.read.set({ key: request.key, count });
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

    /** The count, or null where no list of hidden ones can be read. */
    private async countHidden(request: ChipRequest): Promise<number | null> {
        const dataSource = this.dataSource;
        if (!dataSource) return null;
        if (this.runtime.supportsXtreamSqliteDataSource) {
            const [rows, saved] = await Promise.all([
                dataSource.getAllCategories(request.playlistId, request.type),
                this.dbService.getAppState(
                    xtreamCategoryLanguageExceptionsKey(request.playlistId)
                ),
            ]);
            const shownByHand = new Set(
                parseXtreamCategoryLanguageExceptions(saved)
                    .filter((row) => row.categoryType === request.type)
                    .map((row) => row.xtreamId)
            );
            return foreignHiddenInBase(rows, shownByHand);
        }
        const lists = await dataSource.pcCategoryLists?.();
        const list = await lists?.read(request.playlistId, request.type);
        return list ? foreignHiddenInPcList(list) : null;
    }
}
