import type { MatSnackBar } from '@angular/material/snack-bar';
import type { TranslateService } from '@ngx-translate/core';
import type { CategoryWithSelection } from './category-pc-list';

/** A sentence of two lines to read: longer than a failure's three seconds. */
export const FOREIGN_LEFT_MS = 7000;

const KEYS = 'XTREAM.CATEGORY_MANAGEMENT';

/** The listed categories of another language still unchecked. */
export function foreignLeftCount(
    categories: readonly Pick<CategoryWithSelection, 'foreign' | 'selected'>[]
): number {
    return categories.filter((c) => c.foreign && !c.selected).length;
}

/**
 * 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »; the old « Tout »,
 * `CatalogBrowser.tsx:566-572`): « All » leaves the listed categories of
 * another language as they were (C126 a); those still unchecked stay off the
 * column, and the dialog says so rather than an « All » that shows less than
 * it seems. Nothing left: no word.
 */
export function sayForeignLeft(
    categories: readonly Pick<CategoryWithSelection, 'foreign' | 'selected'>[],
    snackBar: Pick<MatSnackBar, 'open'>,
    translate: Pick<TranslateService, 'instant'>
): void {
    const left = foreignLeftCount(categories);
    if (left === 0) return;
    snackBar.open(
        translate.instant(
            left === 1
                ? `${KEYS}.FOREIGN_LEFT_ONE`
                : `${KEYS}.FOREIGN_LEFT_MANY`,
            { count: left }
        ),
        translate.instant('CLOSE'),
        { duration: FOREIGN_LEFT_MS }
    );
}
