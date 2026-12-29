import { CatalogCardMenuComponent } from './catalog-card-menu/catalog-card-menu.component';
import { CatalogEmptyListComponent } from './catalog-empty-list/catalog-empty-list.component';
import { CatalogFeaturedComponent } from './catalog-featured/catalog-featured.component';

/**
 * The page's own pieces, one entry of its `imports` (the page sits at
 * ESLint's 400 lines): the featured title over IPTVnator's grid, the
 * cards' right-click menu (C73 B), and the old empty list.
 */
export const CATALOG_PAGE_PARTS = [
    CatalogFeaturedComponent,
    CatalogCardMenuComponent,
    CatalogEmptyListComponent,
] as const;
