import type { Locator, Page } from '@playwright/test';
import {
    expect,
    switchUnifiedCollectionContent,
} from './electron-test-fixtures';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

type RecentKind = 'Live TV' | 'Movies' | 'Series';

/**
 * `/workspace/<provider>/<id>/recent` of the source the page is in: the
 * source's own recently viewed page, which the dashboard's recently viewed
 * rails open.
 */
export function sourceRecentPath(page: Page): string {
    const source = /\/workspace\/(?:xtreams|stalker|playlists)\/[^/]+/.exec(
        new URL(page.url()).pathname
    );
    if (!source) {
        throw new Error(`The page is not inside a source: ${page.url()}`);
    }
    return `${source[0]}/recent`;
}

/** The source's own collection page, one per kind of source. */
const SOURCE_COLLECTION_ROUTES =
    'app-xtream-collection-route, app-stalker-collection-route, app-m3u-collection-route';

export async function openSourceRecent(
    page: Page,
    recentPath: string
): Promise<void> {
    await navigateWithinWorkspace(page, recentPath);
    // The route loads on demand: the URL changes while the page it replaces
    // (often the global history, with the same bar) is still there. Return
    // only once the source's own history is drawn and awake (T16).
    await expect(
        page
            .locator(SOURCE_COLLECTION_ROUTES)
            .locator('.hist-toolbar:not([inert])')
    ).toBeVisible();
}

/** Every control on the page that clears recently viewed items. */
function clearRecentControls(page: Page): Locator {
    return page.getByRole('button', { name: /^Clear recently viewed\b/ });
}

/**
 * Presses the page's only "Clear recently viewed <type>" control and returns
 * the confirmation it opens: one control per page, one question per press.
 */
async function askToClearRecent(
    page: Page,
    typeLabel: RecentKind
): Promise<Locator> {
    // The history opens on « Tout », whose « Tout vider » clears every kind
    // (T16): a kind's own Clear waits on its pill, as in Favourites.
    await switchUnifiedCollectionContent(page, typeLabel);
    await expect(clearRecentControls(page)).toHaveCount(1);
    await page
        .getByRole('button', {
            name: `Clear recently viewed ${typeLabel}`,
            exact: true,
        })
        .click();

    const dialogs = page.locator('mat-dialog-container');
    await expect(dialogs).toHaveCount(1);
    await expect(
        dialogs.getByRole('heading', {
            name: `Clear recently viewed ${typeLabel}?`,
        })
    ).toBeVisible();
    return dialogs;
}

export async function cancelClearRecentItems(
    page: Page,
    typeLabel: RecentKind
): Promise<void> {
    const dialog = await askToClearRecent(page, typeLabel);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('mat-dialog-container')).toHaveCount(0);
}

export async function clearRecentItems(
    page: Page,
    typeLabel: RecentKind
): Promise<void> {
    const dialog = await askToClearRecent(page, typeLabel);
    await dialog.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('mat-dialog-container')).toHaveCount(0);
}
