import type { Locator, Page } from '@playwright/test';
import { openAddPlaylist, openBarTab } from '../workspace-bar.helpers';

export interface XtreamSyntheticPortalFields {
    readonly password: 'performance';
    readonly serverUrl: string;
    readonly sourceTitle: string;
    readonly username: 'performance';
}

export type XtreamSourceAction = 'delete' | 'refresh';

export const XTREAM_PREPARATION_TIMEOUT_MS = 60_000;

const XTREAM_METHOD_NAME = /xtream(?:\s+credentials)?/i;
const XTREAM_ROUTE = /\/workspace\/xtreams\/[^/]+/;

export async function prepareXtreamAddTrigger(
    page: Page,
    fields: XtreamSyntheticPortalFields
): Promise<Locator> {
    await waitForEmptyDashboardReady(page);
    await openBarTab(page, 'Sources');
    await page.waitForURL(/\/workspace\/sources$/);
    await page.locator('app-workspace-sources').waitFor({ state: 'visible' });
    await openAddPlaylist(page);
    const dialog = page.locator('mat-dialog-container').last();
    await dialog.waitFor({ state: 'visible' });
    await selectXtreamMethod(dialog);
    await dialog.locator('#title').fill(fields.sourceTitle);
    await dialog.locator('#serverUrl').fill(fields.serverUrl);
    await dialog.locator('#username').fill(fields.username);
    await dialog.locator('#password').fill(fields.password);

    const exactAdd = dialog
        .getByRole('button', { name: 'Add', exact: true })
        .last();
    const add =
        (await exactAdd.count()) > 0
            ? exactAdd
            : dialog
                  .getByRole('button', {
                      name: /^(add|add playlist)$/i,
                  })
                  .last();
    await assertTriggerReady(add, 'xtream-final-add');
    return add;
}

async function waitForEmptyDashboardReady(page: Page): Promise<void> {
    await page.waitForURL(/\/workspace\/dashboard$/);
    await page.waitForFunction(
        () =>
            document.querySelector(
                'lib-workspace-dashboard-rails.rails-page-host--empty'
            ) !== null,
        { waitFor: 'empty-dashboard-ready' }
    );
}

export async function prepareXtreamSourceActionTrigger(
    page: Page,
    sourceTitle: string,
    action: XtreamSourceAction
): Promise<Locator> {
    // Bounded: a selector that drifted from the app failed the run in a
    // minute with its name, where it hung the benchmark forever (30 Nov 2026).
    const bounded = { timeout: XTREAM_PREPARATION_TIMEOUT_MS };
    await openBarTab(page, 'Sources', bounded);
    await page.waitForURL(/\/workspace\/sources$/, bounded);
    const source = await openXtreamSource(page, sourceTitle);
    await waitForXtreamSourceIdle(source);
    if (action === 'refresh') {
        // « Actualiser » since R5 (C216 a, Hugo, 29 Nov 2026): a fully
        // imported account is updated in place at once — no confirmation, no
        // route change, nothing emptied. The measured refresh starts with
        // this click: the row's refresh, or the account poster's « Prepare »
        // (the same PlaylistRefreshActionService.refresh).
        const refresh = source.root.locator(
            source.kind === 'row'
                ? '.source-row__refresh'
                : '[data-test-id="account-prepare"]'
        );
        await assertTriggerReady(refresh, 'xtream-source-refresh');
        return refresh;
    }

    if (source.kind === 'poster') {
        // The poster's bin removes at once and starts the same Undo toast.
        const bin = source.root.locator('[data-test-id="account-delete"]');
        await assertTriggerReady(bin, 'xtream-source-delete');
        return bin;
    }
    // Remove starts the Undo window, which commits on its own after four
    // seconds: preparation stops at the open menu, and the trigger removes
    // and commits at once (removeXtreamSource).
    const row = source.root;
    const more = row.locator('.source-row__more');
    await assertTriggerReady(more, 'xtream-source-delete-menu');
    await more.click();
    const remove = page
        .locator('.cdk-overlay-pane [mat-menu-item]')
        .filter({ hasText: 'Remove playlist' })
        .first();
    await assertTriggerReady(remove, 'xtream-source-delete');
    return remove;
}

/**
 * Clicks Remove and returns the Undo toast's close button, which commits the
 * delete without waiting out the Undo window: the measured delete starts
 * with that click.
 */
export async function removeXtreamSource(
    page: Page,
    remove: Locator
): Promise<Locator> {
    await remove.click();
    const commit = page.locator(
        'mat-snack-bar-container.app-toast .source-removal-toast__close'
    );
    await assertTriggerReady(commit, 'xtream-source-delete-confirm');
    return commit;
}

export async function waitForXtreamCatalogTerminal(page: Page): Promise<void> {
    await page.waitForURL(XTREAM_ROUTE);
    await page
        .locator(
            '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
        )
        .waitFor({ state: 'detached' });
    await page
        .locator('app-workspace-context-panel .category-item')
        .first()
        .waitFor({ state: 'visible' });
    await page
        .locator('.content-card, [data-test-id="channel-item"], mat-card')
        .first()
        .waitFor({ state: 'visible' });
}

/**
 * The update in place ends on the Sources page: once its « … is up to
 * date. » message was seen (by the update window, armed before the click:
 * the toast can be replaced before a polling wait sees it), the source is
 * idle again. The route never leaves Sources and no loading screen comes
 * (electron-test-fixtures.ts, expectRefreshInPlace and waitForSourceRowIdle).
 */
export async function waitForXtreamUpdateTerminal(
    page: Page,
    sourceTitle: string
): Promise<void> {
    await waitForXtreamSourceIdle(await openXtreamSource(page, sourceTitle));
    if (!/\/workspace\/sources$/.test(new URL(page.url()).pathname)) {
        throw new Error('xtream-update-left-sources');
    }
}

export async function waitForXtreamCancellationTerminal(
    page: Page
): Promise<void> {
    await page
        .locator(
            '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
        )
        .waitFor({ state: 'detached' });
    await page.waitForFunction(
        ({ selector, text }) =>
            document.querySelector(selector)?.textContent?.trim() === text,
        {
            selector: '.xtream-content-gate .error-view__title',
            text: 'Import cancelled',
            waitFor: 'cancellation-terminal',
        },
        { timeout: 120_000 }
    );
}

/**
 * After the database reports the delete complete: the row, back as
 * "Removing…" while it ran or never shown again for a fast delete, leaves.
 */
export async function waitForXtreamSourceRowGone(
    page: Page,
    sourceTitle: string
): Promise<void> {
    // Neither a row, nor the poster, nor an account card names it any more.
    await page.waitForFunction(
        ({ title }) =>
            ![
                'app-source-row .source-row__name',
                '[data-test-id="account-poster"] .poster__name',
                '[data-test-id="account-card"] .card__name',
            ].some((selector) =>
                Array.from(document.querySelectorAll(selector)).some(
                    (name) => name.textContent?.trim() === title
                )
            ),
        { title: sourceTitle, waitFor: 'xtream-source-gone' },
        { timeout: 120_000 }
    );
}

/**
 * Aurora's Sources page shows an Xtream account as its poster, chosen among
 * the account cards (C184); a source without one keeps IPTVnator's row.
 */
export interface XtreamSourceView {
    readonly kind: 'poster' | 'row';
    readonly root: Locator;
}

async function openXtreamSource(
    page: Page,
    sourceTitle: string
): Promise<XtreamSourceView> {
    const bounded = { timeout: XTREAM_PREPARATION_TIMEOUT_MS };
    const exactTitle = exactTitlePattern(sourceTitle);
    const row = xtreamSourceRow(page, sourceTitle);
    const poster = page.locator(
        'app-workspace-sources [data-test-id="account-poster"]'
    );
    await row.or(poster).first().waitFor({ state: 'visible', ...bounded });
    if (await row.isVisible()) return { kind: 'row', root: row };
    const name = poster.locator('.poster__name');
    if (!exactTitle.test((await name.textContent()) ?? '')) {
        await page
            .locator('app-workspace-sources [data-test-id="account-card"]')
            .filter({
                has: page.locator('.card__name', { hasText: exactTitle }),
            })
            .first()
            .click(bounded);
        await name
            .filter({ hasText: exactTitle })
            .waitFor({ state: 'visible', ...bounded });
    }
    return { kind: 'poster', root: poster };
}

/** No refresh, import or delete holds the source any more. */
async function waitForXtreamSourceIdle(source: XtreamSourceView): Promise<void> {
    const bounded = { timeout: XTREAM_PREPARATION_TIMEOUT_MS };
    if (source.kind === 'row') {
        for (const selector of [
            '.source-row__busy',
            'mat-spinner',
            '.source-row__cancel',
        ]) {
            await source.root
                .locator(selector)
                .waitFor({ state: 'detached', ...bounded });
        }
        return;
    }
    await source.root
        .locator('[data-test-id="account-busy"]')
        .waitFor({ state: 'detached', ...bounded });
    // The poster's busy() disables the bin, which is always shown.
    await source.root
        .locator('[data-test-id="account-delete"]:not([disabled])')
        .waitFor({ state: 'visible', ...bounded });
    // Arriving on the poster counts the catalogue in the database
    // (workspace-sources.component.ts, countContent): « … » until it answers.
    // A measured capture must not start with that read in flight (the smoke
    // of 30 Nov 2026: « database-worker-not-idle » at the rollover).
    await source.root
        .locator('[data-test-id="account-catalogue"] .box__value')
        .filter({ hasNotText: /^\s*…\s*$/u })
        .waitFor({ state: 'visible', ...bounded });
}

function exactTitlePattern(sourceTitle: string): RegExp {
    return new RegExp(`^\\s*${escapeRegex(sourceTitle)}\\s*$`, 'u');
}

async function selectXtreamMethod(dialog: Locator): Promise<void> {
    const radio = dialog
        .getByRole('radio', { name: XTREAM_METHOD_NAME })
        .first();
    if ((await radio.count()) > 0) {
        await radio.click();
        return;
    }
    const button = dialog
        .getByRole('button', { name: XTREAM_METHOD_NAME })
        .first();
    if ((await button.count()) > 0) {
        await button.click();
        return;
    }
    const fallback = dialog.locator('mat-button-toggle[value="xtream"]');
    if ((await fallback.count()) === 0) {
        throw new Error('xtream-method-selector-missing');
    }
    await fallback.click();
}

function xtreamSourceRow(page: Page, sourceTitle: string): Locator {
    const exactTitle = exactTitlePattern(sourceTitle);
    return page
        .locator('app-workspace-sources app-source-row')
        .filter({
            has: page.locator('.source-row__name', {
                hasText: exactTitle,
            }),
        })
        .first();
}

async function assertTriggerReady(
    trigger: Locator,
    label: string
): Promise<void> {
    await trigger.waitFor({
        state: 'visible',
        timeout: XTREAM_PREPARATION_TIMEOUT_MS,
    });
    if (await trigger.isDisabled()) {
        throw new Error(`${label}-disabled`);
    }
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
