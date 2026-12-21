/**
 * #25 of window 5 (seen in the app on 21 Nov 2026 at 01:53, global search
 * « Allen », capture `notes/fenetre-5-cases/captures/c64-recherche-allen.png`):
 * the badge on each result card read the raw content type, « MOVIE » and
 * « SERIES » in a French app. It now speaks the app's language, as the rest of
 * the page; and a film carries none, as in the old app (`recherche.md:54-57`:
 * « SÉRIE » on a series, nothing on a film) — a channel keeps « Live ».
 * Since R3 (Hugo, 29 Nov 2026 at 20:15), the global search left « ⋯ »: the
 * same cards are the account's search, opened by the bar's field and Enter.
 */
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
} from './portal-mock-fixtures';

const credentials = { username: 'minimal', password: 'minimal' };

/**
 * A title no other kind shares, and one of its plain words to search for
 * (the mock's titles carry colons: « The Power of Love: appono viduo »).
 */
function pickTitle(
    names: (string | undefined)[],
    taken: ReadonlySet<string>
): { title: string; query: string } {
    for (const name of names) {
        const title = (name ?? '').trim();
        const query = title.split(/[^a-z]+/i).find((word) => word.length >= 4);
        if (query && !taken.has(title.toLowerCase())) {
            return { title, query };
        }
    }
    throw new Error(`No searchable title among ${names.join(', ')}`);
}

test.describe('Aurora: a search card names its type in the language shown (#25 of window 5)', () => {
    test('account search: a series reads « Series », a channel « Live », a film nothing', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const [vod, series, live] = await Promise.all([
            fetchXtreamVodFixture(request, credentials),
            fetchXtreamSeriesFixture(request, credentials),
            fetchXtreamLiveFixture(request, credentials),
        ]);
        const names = (items: { name?: string }[]) =>
            items.map((item) => item.name);
        const lower = (items: { name?: string }[]) =>
            new Set(items.map((item) => (item.name ?? '').toLowerCase()));
        const film = pickTitle(
            names(vod.items),
            new Set([...lower(series.items), ...lower(live.items)])
        );
        const show = pickTitle(
            names(series.items),
            new Set([...lower(vod.items), ...lower(live.items)])
        );
        const channel = pickTitle(
            names(live.items),
            new Set([...lower(vod.items), ...lower(series.items)])
        );

        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            const main = page.getByRole('main');
            await addXtreamPortal(page, credentials);
            await waitForXtreamWorkspaceReady(page);

            const cases: [{ title: string; query: string }, string | null][] = [
                [show, 'Series'],
                [channel, 'Live'],
                [film, null],
            ];
            for (const [{ title, query }, word] of cases) {
                await fillWorkspaceSearch(page, query, { submit: true });
                await expect(page).toHaveURL(
                    /\/workspace\/xtreams\/[^/]+\/search\?/
                );
                const card = main
                    .getByRole('button', { name: title, exact: true })
                    .first();
                await expect(card, title).toBeVisible({ timeout: 20000 });
                const badge = card.locator('.type-badge');
                if (word) {
                    await expect(badge, title).toHaveText(word);
                } else {
                    await expect(badge, title).toHaveCount(0);
                }
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
