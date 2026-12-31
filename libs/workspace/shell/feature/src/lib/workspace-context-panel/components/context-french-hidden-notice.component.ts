import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    signal,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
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
    type CategoryListRequest,
    categoryListRequest,
    EveryXtreamCategoryService,
    phoneListRequest,
} from '../every-xtream-category.service';
import { hiddenFrenchCategories } from './french-hidden-categories';

const KEYS = 'WORKSPACE.CONTEXT.FRENCH_HIDDEN';
/** How long « Annuler » stays offered. */
const UNDO_MS = 8000;
/** As the categories dialog's failure (`showSaveFailure`). */
const FAILURE_MS = 3000;

/**
 * 3R-CATEGORIES-FR-CACHEES C (C406 C, Hugo, 8 Dec 2026 at 08:18): with
 * "Show French content only" on and every French category of Films or Séries
 * hidden, the column says so at its top — « Tes 16 catégories en français
 * sont cachées » — with one button that shows them again, undoable. Nothing
 * changes without his click. An Xtream account only: the visibility lives in
 * the PC's base, or in the lists a phone keeps or its PC lends it (4.64).
 */
@Component({
    selector: 'app-context-french-hidden-notice',
    imports: [TranslatePipe],
    templateUrl: './context-french-hidden-notice.component.html',
    styleUrl: './context-french-hidden-notice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.is-on-page]': 'page()',
        '[class.is-silent]': 'count() === 0',
    },
})
export class ContextFrenchHiddenNoticeComponent {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly dbService = inject(DatabaseService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly every = inject(EveryXtreamCategoryService);
    private destroyed = false;

    readonly provider = input.required<string>();
    readonly playlistId = input.required<string>();
    readonly section = input.required<string>();
    /**
     * Lent to Films' page, under its pills: a phone held upright does not
     * show the column (4.64).
     */
    readonly page = input(false);

    /** "Show French content only", on unless Hugo turned it off. */
    private readonly frenchOnly = computed(
        () => this.settingsStore.showFrenchContentOnly?.() !== false
    );

    /** Films' or Séries' list of an Xtream account, French only on. */
    private readonly request = computed(() => {
        const request =
            this.section() === 'live' ||
            this.provider() !== 'xtreams' ||
            !this.dataSource ||
            !this.frenchOnly()
                ? null
                : categoryListRequest(this.playlistId(), this.section());
        if (!request || this.runtime.supportsXtreamSqliteDataSource) {
            return request;
        }
        return this.dataSource?.pcCategoryLists
            ? phoneListRequest(request)
            : null;
    });

    /** Every French category of the list, when all of them are hidden. */
    readonly hidden = computed(() => {
        const request = this.request();
        const every = request && this.every.known(request.key);
        return every
            ? hiddenFrenchCategories(every.categories, this.frenchOnly())
            : [];
    });
    readonly count = computed(() => this.hidden().length);
    readonly noticeKey = computed(() =>
        this.count() === 1 ? `${KEYS}.NOTICE_ONE` : `${KEYS}.NOTICE_MANY`
    );
    readonly showKey = computed(() =>
        this.count() === 1 ? `${KEYS}.SHOW_ONE` : `${KEYS}.SHOW_MANY`
    );
    /** One write at a time: a second click waits for the first. */
    readonly saving = signal(false);

    constructor() {
        inject(DestroyRef).onDestroy(() => (this.destroyed = true));
        // Read again whenever the store's list changes (a reload, another
        // account), once it has loaded — as the column's own count does.
        effect((onCleanup) => {
            const request = this.request();
            if (!request) return;
            const shown = this.xtreamStore.getCategoriesBySelectedType();
            if (this.xtreamStore.isLoadingCategories()) return;
            const later = setTimeout(() =>
                // Unread, the column stays as it is, without a word.
                this.every.read(request, shown).catch(() => undefined)
            );
            onCleanup(() => clearTimeout(later));
        });
    }

    /** « Les montrer »: one write, then « N catégories remontrées ». */
    async showThem(): Promise<void> {
        const request = this.request();
        const ids = this.hidden().map((row) => row.id);
        if (this.saving() || !request || ids.length === 0) return;
        if (!(await this.write(request, ids, false))) return;
        const message = this.translate.instant(
            ids.length === 1 ? `${KEYS}.SHOWN_ONE` : `${KEYS}.SHOWN_MANY`,
            { count: ids.length }
        );
        this.snackBar
            .open(message, this.translate.instant(`${KEYS}.UNDO`), {
                duration: UNDO_MS,
            })
            .onAction()
            .subscribe(() => void this.write(request, ids, true));
    }

    /**
     * Writes the categories' visibility as the dialog does (explicit: the
     * backup carries it to the other PCs). Done, the notice follows at once,
     * and the store reads its lists again — only while this column still
     * shows the account it started on. Failed, nothing moves.
     */
    private async write(
        request: CategoryListRequest,
        ids: readonly number[],
        hidden: boolean
    ): Promise<boolean> {
        this.saving.set(true);
        let saved: boolean;
        try {
            saved = (await this.save(request, ids, hidden)) === true;
        } catch {
            saved = false;
        } finally {
            this.saving.set(false);
        }
        if (!saved) {
            this.snackBar.open(
                this.translate.instant(`${KEYS}.FAILED`),
                this.translate.instant('CLOSE'),
                { duration: FAILURE_MS }
            );
            return false;
        }
        this.every.markHidden(request.key, ids, hidden);
        if (!this.destroyed && this.playlistId() === request.playlistId) {
            void this.xtreamStore.reloadCategories();
        }
        return true;
    }

    /**
     * On a phone, as its dialog does, but for the foreign ones shown by hand,
     * not said: they stay as they are.
     */
    private async save(
        { playlistId, type, phoneLists }: CategoryListRequest,
        ids: readonly number[],
        hidden: boolean
    ): Promise<boolean | undefined> {
        if (!phoneLists) {
            return this.dbService.updateCategoryVisibility(
                [...ids],
                hidden,
                true
            );
        }
        const lists = await this.dataSource?.pcCategoryLists?.();
        return lists?.save(playlistId, type, {
            hide: hidden ? ids : [],
            show: hidden ? [] : ids,
        });
    }
}
