import { m3uChannels } from './m3u-channels.helpers';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectActiveSource, openAddPlaylist } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// 3R-FILTRES-SANS-ACCENTS-F5 (Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' … il ne
// trouve pas »): a list's filter finds a channel typed without its accents,
// its apostrophe or its hyphen — here an M3U list's, which reads the term
// from the address (`?q=`, channel-list-container), as every other list's
// filter folds it the same way (`foldSearchText`).
// ---------------------------------------------------------------------------

test.use({ serviceWorkers: 'block' });

// Never played: the addresses only have to be valid.
const FIXTURE_HOST = 'https://aurora-filtres-fixture.local';
const NAMES = ['TÉLÉ-QUÉBEC', 'L’ÉQUIPE', 'Amélie TV', 'Alien TV'];

/** The case's pictures, before (the old fold) and after, when a run asks. */
async function captureCase(page: Page, typed: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (typed !== 'amelie' || !dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page.screenshot({
        path: `${dir}/3R-FILTRES-SANS-ACCENTS-F5-${tag}.png`,
    });
}

async function importM3u(page: Page): Promise<string> {
    const playlist = [
        '#EXTM3U',
        ...NAMES.flatMap((name, index) => [
            `#EXTINF:-1 group-title="Info",${name}`,
            `${FIXTURE_HOST}/live/filtre-${index + 1}.ogv`,
        ]),
    ].join('\n');
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.getByLabel('Insert m3u(8) playlist as text').fill(playlist);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
    await expectActiveSource(page, { detail: `${NAMES.length} channels` });
    return page.url();
}

test('@m3u a list’s filter finds a channel typed without its accents, apostrophe or hyphen', async ({
    page,
}) => {
    test.setTimeout(120_000);
    const list = await importM3u(page);
    const rows = m3uChannels(page);
    await expect(rows).toHaveCount(NAMES.length);

    const cases: readonly (readonly [string, string])[] = [
        ['amelie', 'Amélie TV'],
        ['lequipe', 'L’ÉQUIPE'],
        ["l'equipe", 'L’ÉQUIPE'],
        ['telequebec', 'TÉLÉ-QUÉBEC'],
        ['Télé-Québec', 'TÉLÉ-QUÉBEC'],
    ];
    for (const [typed, found] of cases) {
        await page.goto(`${list}?q=${encodeURIComponent(typed)}`);
        try {
            await expect(rows).toHaveCount(1, { timeout: 15_000 });
            await expect(rows.first()).toContainText(found);
        } finally {
            await captureCase(page, typed);
        }
    }
});
