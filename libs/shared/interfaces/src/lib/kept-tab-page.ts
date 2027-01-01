/**
 * Route data flag: a page a phone keeps aside as it is left, and shows again as
 * it was (`KeptTabPages`): a tab's (the home page, Direct, Films, Series), and
 * the account's gate around the last three. Here, for the portals' own routes
 * to say it too.
 */
export const KEPT_TAB = 'keptTab';

/** What such a page does as it goes aside and comes back; all optional. */
export interface KeptTabPage {
    /** False: it goes for good, as before (a channel plays in it). */
    mayStayAside?(): boolean;
    /** Out of the document: what its `ngOnDestroy` would have left behind. */
    routeAside?(): void;
    /** About to be in the document again, before its first check. */
    routeBack?(): void;
}
