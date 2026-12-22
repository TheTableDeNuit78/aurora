/**
 * The home page's names under its own words. The rule itself — the old
 * Aurora's clean name, its framed language, its quality tags — moved to
 * `@iptvnator/shared/interfaces` (`content-title-display.util.ts`) when the
 * Films grid started writing its cards the same way (T7a F5, 18 Nov 2026):
 * one rule for both screens. Its tests stay here, beside the home page.
 */
export {
    type TitleDisplay as DashboardTitleDisplay,
    titleDisplay as dashboardTitleDisplay,
    titleQualityTags as dashboardTitleQualities,
} from '@iptvnator/shared/interfaces';
