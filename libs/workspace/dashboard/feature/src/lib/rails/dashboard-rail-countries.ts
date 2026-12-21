/**
 * D798 and D1202 on the home page's cards: what a film's or a series' account
 * tells of its name (its closing country, its category's language). The two
 * moved to `@iptvnator/workspace/dashboard/data-access`
 * (`dashboard-title-lookups.ts`) when the Search's « À reprendre » started
 * writing its titles the same way (R3-noms-reprendre, 30 Nov 2026): the
 * Search may not import this lazily loaded library. One rule for both
 * screens; its tests stay here, beside the home page.
 */
export {
    injectDashboardCategoryNames,
    injectDashboardTitleCountries,
} from '@iptvnator/workspace/dashboard/data-access';
