import { computed, inject, Signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
    PORTAL_CATALOG_FACADE,
    PortalCatalogSortMode,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import {
    type CatalogChoice,
    type CatalogChoiceOption,
    type CatalogChoiceSheet,
    CatalogChoiceSheetComponent,
    catalogChoiceSheetConfig,
} from './catalog-choice-sheet/catalog-choice-sheet.component';
import {
    type CatalogSortOption,
    catalogSortSelectLabelKey,
} from './catalog-sort-options';
import { CATALOG_WATCH_FILTER_OPTIONS } from './catalog-watch-filter-options';

type WatchFilterOption = (typeof CATALOG_WATCH_FILTER_OPTIONS)[number];

const SORT_SHEET_MOVIES = 'WORKSPACE.SHOWCASE_TOOLBAR.SORT_SHEET_MOVIES';
const SORT_SHEET_SERIES = 'WORKSPACE.SHOWCASE_TOOLBAR.SORT_SHEET_SERIES';
const WATCH_SHEET = 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_SHEET';
/** Its title names JustWatch, as TMDB asks (idea 65). */
const PLATFORM_SHEET = 'WORKSPACE.PLATFORMS.SHEET';
const PLATFORM_NONE = 'WORKSPACE.PLATFORMS.PILL';
const PLATFORM_ALL = 'WORKSPACE.PLATFORMS.ALL';
/** A sort outside the list (`catalogSortLabels`): read as custom. */
const CUSTOM_SORT = 'WORKSPACE.SORT_CUSTOM';

/** What the page lends: its sort and its watch filter, as its lists use them. */
export interface CatalogPhoneSheetsPage {
    readonly contentType: Signal<string | null | undefined>;
    readonly sortOptions: Signal<readonly CatalogSortOption[]>;
    readonly contentSortMode: Signal<PortalCatalogSortMode | null>;
    setContentSortMode(mode: PortalCatalogSortMode): void;
    readonly watch: {
        readonly options: readonly WatchFilterOption[];
        readonly value: Signal<PortalWatchStateFilter>;
        set(value: PortalWatchStateFilter): void;
        selectLabelKey(option: WatchFilterOption): string;
    };
}

/**
 * Films' sort and watch status on a phone held upright (T-FEUILLES-OUTILS ;
 * Hugo, 7 Dec 2026 at 19:53, #2170 ; 21:10, #2184): two pills « icon, value,
 * ▾ » instead of the PC's drop-down lists, each opening its sheet from the
 * bottom (`notes/maquettes-appareils/maquettes/films.html:190-192, 269-297`).
 * The rows and their names are the lists' own, so a choice does what the
 * list's does. Called in the page's injection context.
 */
export function createCatalogPhoneSheets(page: CatalogPhoneSheetsPage) {
    const dialog = inject(MatDialog);
    /** Idea 65: where the provider has them (Xtream's Films and Series). */
    const platforms = inject(PORTAL_CATALOG_FACADE, {
        optional: true,
    })?.platforms;
    const sortRows = computed<CatalogChoiceOption<PortalCatalogSortMode>[]>(
        () =>
            page.sortOptions().map((option) => ({
                value: option.mode,
                labelKey: catalogSortSelectLabelKey(option, page.contentType()),
            }))
    );
    const watchRows: CatalogChoiceOption<PortalWatchStateFilter>[] =
        page.watch.options.map((option) => ({
            value: option.value,
            labelKey: page.watch.selectLabelKey(option),
        }));

    /** One sheet at a time: a second touch while it rises opens nothing. */
    let open = false;
    const openSheet = <T>(
        sheet: CatalogChoiceSheet<T>,
        apply: (value: T) => void
    ): void => {
        if (open) return;
        open = true;
        dialog
            .open<
                CatalogChoiceSheetComponent,
                CatalogChoiceSheet<T>,
                CatalogChoice<T>
            >(CatalogChoiceSheetComponent, catalogChoiceSheetConfig(sheet))
            .afterClosed()
            .subscribe((choice) => {
                open = false;
                if (choice && choice.value !== sheet.chosen) {
                    apply(choice.value);
                }
            });
    };

    return {
        /** The sort pill's value: « Ajouts récents ». */
        sortLabelKey: computed(
            () =>
                sortRows().find((row) => row.value === page.contentSortMode())
                    ?.labelKey ?? CUSTOM_SORT
        ),
        /** The watch pill's value: « Tous les films », « Non vus »… */
        watchLabelKey: computed(
            () =>
                (
                    watchRows.find((row) => row.value === page.watch.value()) ??
                    watchRows[0]
                ).labelKey
        ),
        /**
         * The platform pill's value: « Netflix », a name no language
         * translates, or « Plateforme »; null without any platform.
         */
        platformLabelKey: computed(() =>
            platforms?.options().length
                ? (platforms.chosen()?.label ?? PLATFORM_NONE)
                : null
        ),
        openPlatform(): void {
            if (!platforms) return;
            openSheet<string | null>(
                {
                    titleKey: PLATFORM_SHEET,
                    options: [
                        { value: null, labelKey: PLATFORM_ALL },
                        ...platforms.options().map(({ key, label }) => ({
                            value: key,
                            labelKey: label,
                        })),
                    ],
                    chosen: platforms.chosen()?.key ?? null,
                },
                (key) => platforms.choose(key)
            );
        },
        openSort(): void {
            const chosen = page.contentSortMode();
            if (chosen === null) return;
            openSheet(
                {
                    titleKey:
                        page.contentType() === 'series'
                            ? SORT_SHEET_SERIES
                            : SORT_SHEET_MOVIES,
                    options: sortRows(),
                    chosen,
                },
                (mode) => page.setContentSortMode(mode)
            );
        },
        openWatch(): void {
            openSheet(
                {
                    titleKey: WATCH_SHEET,
                    options: watchRows,
                    chosen: page.watch.value(),
                },
                (value) => page.watch.set(value)
            );
        },
    };
}
