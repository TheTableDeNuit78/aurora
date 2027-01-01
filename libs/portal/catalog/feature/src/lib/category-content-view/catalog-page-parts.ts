import { CatalogCardMenuComponent } from './catalog-card-menu/catalog-card-menu.component';
import { CatalogEmptyListComponent } from './catalog-empty-list/catalog-empty-list.component';
import { CatalogPlatformsComponent } from './catalog-platforms/catalog-platforms.component';

/**
 * The page's own pieces, one entry of its `imports` (the page sits at
 * ESLint's 400 lines): the cards' right-click menu (C73 B), the old empty
 * list, and the platforms (idea 65).
 */
export const CATALOG_PAGE_PARTS = [
    CatalogCardMenuComponent,
    CatalogEmptyListComponent,
    CatalogPlatformsComponent,
] as const;
