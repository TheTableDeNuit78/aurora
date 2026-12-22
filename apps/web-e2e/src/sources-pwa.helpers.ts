import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import { setInputValue } from './e2e-helpers';
import {
    configureMockProviderBackend,
    getRegisteredProviderUrl,
    interceptProviderTargetRegistration,
} from './provider-target-route';

import {
    STALKER_PORTAL_URL,
    STALKER_MOCK_SERVER,
    XTREAM_MOCK_SERVER,
    type PwaMockIdentity,
} from './pwa-mock-state';
import {
    expectStalkerPortalAdded,
    openAddPlaylistWithStalker,
    STALKER_METHOD,
} from './stalker-portals.helpers';
import { openAddPlaylist, openBarTab } from './workspace-bar.helpers';
import { keepXtreamAccount } from './kept-account.helpers';
export {
    STALKER_MOCK_SERVER,
    STALKER_PORTAL_URL,
    XTREAM_MOCK_SERVER,
} from './pwa-mock-state';

const BACKEND_ORIGIN = 'http://localhost:3000';
const M3U_PLAYLIST_URL = `${XTREAM_MOCK_SERVER}/playlist.m3u`;

type RuntimeErrors = {
    consoleErrors: string[];
    pageErrors: string[];
};

type SourceDialogField =
    | 'macAddress'
    | 'password'
    | 'portalUrl'
    | 'serverUrl'
    | 'title'
    | 'username'
    | 'userAgent';

export async function interceptPwaProviderRequests(page: Page): Promise<void> {
    await configureMockProviderBackend(page);
    const providerTargets = await interceptProviderTargetRegistration(page);

    await page.route(`${BACKEND_ORIGIN}/parse**`, async (route) => {
        const originalUrl = new URL(route.request().url());
        const providerUrl = getRegisteredProviderUrl(
            originalUrl,
            providerTargets
        );

        await route.fulfill({
            body: JSON.stringify(createParsedM3uPlaylist(providerUrl)),
            contentType: 'application/json',
            status: 200,
        });
    });

    await page.route(`${BACKEND_ORIGIN}/xtream**`, async (route) => {
        const originalUrl = new URL(route.request().url());
        const mockUrl = new URL(`${XTREAM_MOCK_SERVER}/xtream`);
        const providerUrl = getRegisteredProviderUrl(
            originalUrl,
            providerTargets
        );

        if (providerUrl) {
            mockUrl.searchParams.set('url', providerUrl);
        }

        originalUrl.searchParams.forEach((value, key) => {
            if (key !== 'targetId') {
                mockUrl.searchParams.set(key, value);
            }
        });

        await route.continue({ url: mockUrl.toString() });
    });

    await page.route(`${BACKEND_ORIGIN}/stalker**`, async (route) => {
        const originalUrl = new URL(route.request().url());
        const mockUrl = new URL(`${STALKER_MOCK_SERVER}/stalker`);
        const providerUrl = getRegisteredProviderUrl(
            originalUrl,
            providerTargets
        );

        if (providerUrl) {
            mockUrl.searchParams.set('url', providerUrl);
        }

        originalUrl.searchParams.forEach((value, key) => {
            if (key !== 'targetId') {
                mockUrl.searchParams.set(key, value);
            }
        });

        await route.continue({ url: mockUrl.toString() });
    });
}

/** An Xtream account, opened on Movies; by its form only on a server's page. */
export async function addXtreamPortal(
    page: Page,
    title: string,
    identity: PwaMockIdentity
): Promise<void> {
    const { username, password } = identity;
    const serverUrl = XTREAM_MOCK_SERVER;
    if (await keepXtreamAccount(page, { title, serverUrl, username, password }))
        return;
    await openAddPlaylistDialog(page);
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();
    await setInputValue(dialog.locator('#title'), title);
    await setInputValue(dialog.locator('#serverUrl'), XTREAM_MOCK_SERVER);
    await setInputValue(dialog.locator('#username'), identity.username);
    await setInputValue(dialog.locator('#password'), identity.password);

    const addButton = dialog.getByRole('button', {
        name: 'Add playlist',
        exact: true,
    });
    await expect(addButton).toBeEnabled({ timeout: 10_000 });
    await addButton.click();
    await expect(dialog).toBeHidden();
    await page.waitForURL(/xtreams.*vod/);
}

export async function addM3uUrlPlaylist(
    page: Page,
    title: string
): Promise<void> {
    await openAddPlaylistDialog(page);
    const dialog = page.locator('mat-dialog-container');
    await setInputValue(
        dialog.getByRole('textbox', { name: /Playlist URL/ }),
        M3U_PLAYLIST_URL
    );
    await setInputValue(
        dialog.getByRole('textbox', { name: 'Playlist title' }),
        title
    );

    const addButton = dialog.getByRole('button', {
        name: 'Add playlist',
        exact: true,
    });
    await expect(addButton).toBeEnabled({ timeout: 10_000 });
    await addButton.click();
    await expect(dialog).toBeHidden();
    await page.waitForURL(/playlists.*all/);
}

export async function addStalkerPortal(
    page: Page,
    title: string,
    identity: PwaMockIdentity
): Promise<void> {
    // « Stalker portals » switched on first when the dialog lacks it (C546 D).
    const dialog = await openAddPlaylistWithStalker(page);
    await dialog.getByRole('radio', { name: STALKER_METHOD }).click();
    await setInputValue(dialog.locator('input#title'), title);
    await setInputValue(dialog.locator('input#portalUrl'), STALKER_PORTAL_URL);
    await setInputValue(
        dialog.locator('input#macAddress'),
        identity.macAddress
    );

    const addButton = dialog.getByRole('button', {
        name: 'Add playlist',
        exact: true,
    });
    await expect(addButton).toBeEnabled({ timeout: 10_000 });
    await addButton.click();
    await expectStalkerPortalAdded(dialog);
    await page.waitForURL(/stalker.*vod/);
}

export async function openSources(page: Page): Promise<void> {
    await page.goto('/workspace/sources');
    await page.waitForURL(/\/workspace\/sources(?:\?.*)?$/);
    await expect(page.locator('app-workspace-sources')).toBeVisible({
        timeout: 15_000,
    });
}

export function sourceRowByTitle(page: Page, title: string): Locator {
    return page
        .locator('app-workspace-sources app-source-row')
        .filter({ hasText: title })
        .first();
}

function titlePattern(title: string): RegExp {
    return new RegExp(
        title
            .trim()
            .split(/\s+/)
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('\\s+'),
        'i'
    );
}

/**
 * Every place the Sources page names a source: its row on IPTVnator's list,
 * or, for an account, the poster's name and the other accounts' cards
 * (S2-6; the Electron twin: support/open-active-account.ts).
 */
export function sourceNamed(page: Page, title: string): Locator {
    return page
        .locator(
            'app-workspace-sources app-source-row, [data-test-id="account-poster"] .poster__name, [data-test-id="account-card"] .card__name'
        )
        .filter({ hasText: titlePattern(title) });
}

/**
 * S2-6 (C167 b, Hugo, 28 Nov 2026 at 21:26: « je veux vraiment comme la
 * maquette »): with an Xtream or Stalker account, « Comptes » is the
 * mock-up's poster alone, no list under it. A source's controls are then its
 * row on IPTVnator's list (« Playlists M3U », or a library without an
 * account), or the poster's buttons for the account it shows — a card shows
 * another one. The Electron twin: electron-test-fixtures.ts.
 */
type SourceControls =
    | { readonly kind: 'row'; readonly row: Locator }
    | { readonly kind: 'poster'; readonly poster: Locator };

async function findSourceControls(
    page: Page,
    title: string
): Promise<SourceControls> {
    const row = sourceRowByTitle(page, title);
    // The web config has no `testIdAttribute`: the attribute, spelt out.
    const poster = page.locator('[data-test-id="account-poster"]');
    const m3uScreen = page.locator('app-workspace-sources .sources-page--m3u');
    await expect(row.or(poster).or(m3uScreen).first()).toBeVisible({
        timeout: 15_000,
    });
    if (await row.isVisible()) {
        return { kind: 'row', row };
    }
    if (await m3uScreen.isVisible()) {
        // « Playlists M3U » shows no account: back to « Comptes » (the bar's
        // « Sources »). An M3U playlist found there after all comes back to
        // its own tab below.
        await openBarTab(page, await barLabel(page, 'ACCOUNTS'));
        await expect(row.or(poster).first()).toBeVisible();
        if (await row.isVisible()) {
            return { kind: 'row', row };
        }
    }

    const pattern = titlePattern(title);
    const name = poster.locator('.poster__name');
    if (pattern.test((await name.textContent()) ?? '')) {
        return { kind: 'poster', poster };
    }
    const card = page
        .locator('[data-test-id="account-card"]')
        .filter({ has: page.locator('.card__name', { hasText: pattern }) })
        .first();
    if ((await card.count()) > 0) {
        await card.click();
        await expect(name).toHaveText(pattern);
        return { kind: 'poster', poster };
    }

    // Not an account: an M3U playlist, on its own tab.
    await openBarTab(page, await barLabel(page, 'M3U'));
    await expect(row).toBeVisible();
    return { kind: 'row', row };
}

/**
 * The bar's names of the two Sources tabs (`WORKSPACE.BAR` in `en.json` and
 * `fr.json`): both lead to /workspace/sources, so only the name tells them
 * apart, in the page's language (the French editor tests switch to it).
 */
async function barLabel(page: Page, tab: 'M3U' | 'ACCOUNTS'): Promise<string> {
    const french = /^fr/.test(
        (await page.locator('html').getAttribute('lang')) ?? ''
    );
    if (tab === 'M3U') return french ? 'Playlists M3U' : 'M3U playlists';
    return french ? 'Comptes' : 'Sources';
}

/**
 * Material puts the dialog's first focus after its opening transition: a
 * field filled before that loses the focus to it, mid-typing (seen on
 * 29 Nov 2026 at 05:19: the EPG address typed into the title). The Electron
 * twin waits the same way (electron-test-fixtures.ts, `openSourceEditor`).
 * Open first: Material starts that transition on the frame after it attaches
 * the dialog; before it, no animation runs yet, and there is none to wait for.
 */
export async function settleDialog(dialog: Locator): Promise<void> {
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveClass(/(^|\s)mdc-dialog--open(\s|$)/);
    await expect(dialog).not.toHaveClass(/mdc-dialog--opening/);
    await dialog.evaluate(async (element) => {
        await Promise.all(
            element
                .getAnimations({ subtree: true })
                .map((animation) => animation.finished.catch(() => undefined))
        );
    });
}

/** Clicks a source's edit button: on its row, or on the account's poster. */
export async function clickSourceEdit(
    page: Page,
    title: string
): Promise<void> {
    const controls = await findSourceControls(page, title);
    if (controls.kind === 'row') {
        await controls.row.hover();
        await controls.row.locator('.source-row__edit').click();
    } else {
        await controls.poster.locator('[data-test-id="account-edit"]').click();
    }
}

/**
 * Goes into an account as Hugo does: since R3 (C206 a, Hugo, 29 Nov 2026
 * at 20:15) it is chosen on « Sources » — the poster's own account, or
 * another one by its card, which makes it the active one —, then the bar's
 * tab opens (its first section: « Movies » for a VOD account). The
 * Electron twin: support/open-active-account.ts, `chooseAccount`.
 */
export async function enterAccount(
    page: Page,
    title: string,
    tab: 'Movies' | 'Series' | 'Live TV' = 'Movies'
): Promise<void> {
    await openBarTab(page, await barLabel(page, 'ACCOUNTS'));
    const pattern = titlePattern(title);
    const name = page.locator('[data-test-id="account-poster"] .poster__name');
    await expect(name).toBeVisible();
    if (!pattern.test((await name.textContent()) ?? '')) {
        await page
            .locator('[data-test-id="account-card"]')
            .filter({ has: page.locator('.card__name', { hasText: pattern }) })
            .first()
            .click();
        await expect(name).toHaveText(pattern);
    }
    await openBarTab(page, tab);
}

export async function openSourceEditor(
    page: Page,
    title: string
): Promise<Locator> {
    await clickSourceEdit(page, title);
    const dialog = page.locator('mat-dialog-container').last();
    await settleDialog(dialog);
    return dialog;
}

export async function updateSourceDialog(
    dialog: Locator,
    updates: Partial<Record<SourceDialogField, string>>
): Promise<void> {
    for (const [field, value] of Object.entries(updates)) {
        if (value == null) {
            continue;
        }

        await setInputValue(
            dialog.locator(`input[formcontrolname="${field}"]`),
            value
        );
    }
}

export async function saveSourceDialog(dialog: Locator): Promise<void> {
    const saveButton = dialog
        .locator('mat-dialog-actions')
        .getByRole('button', { name: 'Save', exact: true });

    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(dialog).toBeHidden();
}

export async function closeSourceDialog(dialog: Locator): Promise<void> {
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
}

export async function expectSourceDialogValues(
    dialog: Locator,
    expected: Partial<Record<SourceDialogField, string>>
): Promise<void> {
    for (const [field, value] of Object.entries(expected)) {
        if (value == null) {
            continue;
        }

        await expect(
            dialog.locator(`input[formcontrolname="${field}"]`)
        ).toHaveValue(value);
    }
}

export async function expectElectronBridgeUnavailable(
    page: Page
): Promise<void> {
    await expect
        .poll(() => page.evaluate(() => window.electron))
        .toBeUndefined();
}

export function collectRuntimeErrors(page: Page): RuntimeErrors {
    const errors: RuntimeErrors = {
        consoleErrors: [],
        pageErrors: [],
    };

    page.on('console', (message) => {
        if (message.type() === 'error') {
            errors.consoleErrors.push(message.text());
        }
    });
    page.on('pageerror', (error) => {
        errors.pageErrors.push(error.message);
    });

    return errors;
}

export function expectNoElectronDbRuntimeErrors(errors: RuntimeErrors): void {
    const electronDbErrorPattern =
        /window\.electron|Cannot read properties of undefined.*db|db(UpdatePlaylist|SetAppState|GetContentByXtreamId|GetAllCategories|UpdateCategoryVisibility)|DB_(UPDATE_PLAYLIST|SET_APP_STATE|GET_CONTENT_BY_XTREAM_ID|GET_ALL_CATEGORIES|UPDATE_CATEGORY_VISIBILITY)|updateXtreamPlaylistDetails/i;
    const matchingErrors = [
        ...errors.consoleErrors,
        ...errors.pageErrors,
    ].filter((message) => electronDbErrorPattern.test(message));

    expect(matchingErrors).toEqual([]);
}

async function openAddPlaylistDialog(page: Page): Promise<void> {
    await openAddPlaylist(page);
    await expect(page.locator('mat-dialog-container')).toBeVisible();
}

function createParsedM3uPlaylist(providerUrl: string | null) {
    return {
        _id: 'pwa-url-source-id',
        autoRefresh: false,
        count: 2,
        filename: 'pwa-url-source.m3u',
        importDate: new Date('2026-01-01T00:00:00.000Z').toISOString(),
        items: [
            {
                group: { title: 'News' },
                http: {
                    origin: '',
                    referrer: '',
                    'user-agent': '',
                },
                id: 'pwa-url-channel-1',
                name: 'PWA URL Channel One',
                radio: 'false',
                tvg: {
                    id: 'pwa-url-1',
                    logo: '',
                    name: 'PWA URL Channel One',
                    rec: '',
                    url: '',
                },
                url: 'https://streams.example.test/pwa-url-one.m3u8',
            },
            {
                group: { title: 'News' },
                http: {
                    origin: '',
                    referrer: '',
                    'user-agent': '',
                },
                id: 'pwa-url-channel-2',
                name: 'PWA URL Channel Two',
                radio: 'false',
                tvg: {
                    id: 'pwa-url-2',
                    logo: '',
                    name: 'PWA URL Channel Two',
                    rec: '',
                    url: '',
                },
                url: 'https://streams.example.test/pwa-url-two.m3u8',
            },
        ],
        lastUsage: '',
        title: 'pwa-url-source.m3u',
        url: providerUrl ?? M3U_PLAYLIST_URL,
    };
}
