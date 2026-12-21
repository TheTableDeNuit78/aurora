import { expect, type Page } from '@playwright/test';
import { getXtreamContentRoute } from '@iptvnator/shared/interfaces';
import {
    activeAccountTitle,
    openSources,
    waitForXtreamWorkspaceReady,
} from '../electron-test-fixtures';
import { openBarTab } from '../workspace-bar.helpers';

type AccountTab = 'movies' | 'series' | 'live';

/** The bar's names for the account's tabs (`en.json`, `WORKSPACE.BAR`). */
const TAB_NAMES: Record<AccountTab, string> = {
    movies: 'Movies',
    series: 'Series',
    live: 'Live TV',
};

/**
 * S2-6 (C167 b, Hugo, 28 Nov 2026 at 21:26: « c'était iptvnator ça je le veux
 * pas, je veux vraiment comme la maquette »): « Comptes » with an account is
 * the mock-up's poster alone — no source list under it to click a row of.
 * An account opens from the bar instead, as Hugo does: the one last opened
 * comes back by itself at a restart (`PlaylistContextFacade`, its stored
 * active id), so the bar keeps its « Films », « Séries » and « Direct »
 * tabs. Since R3 (C206 a, Hugo, 29 Nov 2026 at 20:15) the switcher is gone:
 * another account is chosen by its card on « Comptes », which makes it the
 * active one; the poster's own account is active already, or becomes so
 * when no account is (`WorkspaceSourcesComponent`).
 *
 * Goes into an account without waiting for its catalogue (an unavailable
 * portal shows its own page): `title` picks it on « Comptes » first.
 */
export async function enterAccount(
    page: Page,
    options: { title?: string; tab?: AccountTab } = {}
): Promise<void> {
    if (options.title) await chooseAccount(page, options.title);
    // In the bar while it fits, under « More » in a narrow window.
    await openBarTab(page, TAB_NAMES[options.tab ?? 'movies']);
}

/**
 * Makes `title` the active account from « Comptes », as Hugo does since R3
 * took the switcher out: the poster's own account is active already, or
 * becomes so when no account is; another one is chosen by its card. Waits
 * until the app holds it active, so the bar's tabs are its.
 */
export async function chooseAccount(page: Page, title: string): Promise<void> {
    await openSources(page);
    const pattern = titlePattern(title);
    const posterName = page
        .getByTestId('account-poster')
        .locator('.poster__name');
    await expect(posterName).toBeVisible();
    if (!pattern.test((await posterName.innerText()).trim())) {
        const card = page
            .getByTestId('account-card')
            .filter({ hasText: pattern })
            .first();
        await expect(card).toBeVisible();
        await card.click();
        await expect(posterName).toHaveText(pattern);
    }
    await expect
        .poll(
            async () => pattern.test((await activeAccountTitle(page)) ?? ''),
            { message: `« ${title} » is the active account` }
        )
        .toBe(true);
}

/**
 * Where a click on the account's row led before S2-6
 * (`recent-playlists.component.ts`, `open`): its first enabled section, in
 * the sidebar's order (`getXtreamContentRoute`). The bar's « Movies » of a
 * live-only account would open a section that loads nothing.
 */
export async function enterAccountFirstSection(
    page: Page,
    title: string
): Promise<void> {
    const types = await page.evaluate(
        async (name) =>
            (await window.electron.dbGetAppPlaylists()).find(
                (row) => row.title === name
            )?.xtreamContentTypes,
        title
    );
    const section = getXtreamContentRoute(types);
    await enterAccount(page, {
        title,
        tab: section === 'live' || section === 'series' ? section : 'movies',
    });
}

/**
 * Every place the Sources page names a source: its row on IPTVnator's list,
 * or, for an account, the poster's name and the other accounts' cards.
 */
export function sourceNamed(page: Page, title: string) {
    return page
        .locator(
            'app-workspace-sources app-source-row, [data-test-id="account-poster"] .poster__name, [data-test-id="account-card"] .card__name'
        )
        .filter({ hasText: titlePattern(title) });
}

/** « Playlists M3U »: IPTVnator's list of the M3U playlists, filters and all. */
export async function openM3uPlaylists(page: Page): Promise<void> {
    await openBarTab(page, 'M3U playlists');
    await expect(page.getByTestId('account-poster')).toHaveCount(0);
}

/** The active Xtream account's catalogue, from the bar. */
export async function openActiveAccount(
    page: Page,
    tab: AccountTab = 'movies'
): Promise<void> {
    await enterAccount(page, { tab });
    await waitForXtreamWorkspaceReady(page);
}

/** One Xtream account's catalogue by its title, whichever is active. */
export async function openAccountByTitle(
    page: Page,
    title: string,
    tab: AccountTab = 'movies'
): Promise<void> {
    await enterAccount(page, { title, tab });
    await waitForXtreamWorkspaceReady(page);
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
