import type { Page } from '@playwright/test';
import { expect as baseExpect, test } from './fixtures';
import {
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

// 3B-SAUVEGARDE-FICHIER (Hugo, 1 Dec 2026 at 13:06: « quand je reset mon PC
// et que je remets l'application, j'ai plus qu'à déposer ce fichier, ça se
// connecte automatiquement »; 3 Dec 2026 at 19:10: « fini la sauvegarde dans
// un fichier »). The backup exported from Settings → Backup and data, dropped
// anywhere on the workspace of a fresh install: the account comes back with
// its login, and opens — its catalog loads with the restore.

// The account's first open restarts the app past « Preparing your library »:
// as its Xtream neighbours, a busy machine gets 20 s.
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 90_000 });

const backup = {
    kind: 'iptvnator-playlist-backup',
    version: 1,
    exportedAt: '2026-12-03T18:00:00Z',
    includeSecrets: true,
    playlists: [
        {
            portalType: 'xtream',
            exportedId: 'dropped-xtream',
            title: 'Compte de la sauvegarde',
            autoRefresh: false,
            connection: {
                serverUrl: MOCK_SERVER,
                username: DEFAULT_USERNAME,
                password: DEFAULT_PASSWORD,
            },
            userState: {
                hiddenCategories: [],
                favorites: [],
                recentlyViewed: [],
                playbackPositions: [],
            },
        },
    ],
};

/** A real file dragged over the workspace shell, then dropped (or not). */
async function dragFile(
    page: Page,
    file: { name: string; text: string },
    steps: readonly ('dragenter' | 'dragover' | 'drop')[]
): Promise<void> {
    await page.locator('.workspace-shell').evaluate(
        (shell, { name, text, steps }) => {
            const data = new DataTransfer();
            data.items.add(
                new File([text], name, { type: 'application/json' })
            );
            for (const type of steps) {
                shell.dispatchEvent(
                    new DragEvent(type, {
                        dataTransfer: data,
                        bubbles: true,
                        cancelable: true,
                    })
                );
            }
        },
        { ...file, steps }
    );
}

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${DEFAULT_USERNAME}&password=${DEFAULT_PASSWORD}`
    );
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@xtream @persistence a backup dropped on a fresh install brings the account back and opens it', async ({
    page,
}) => {
    const file = {
        name: 'aurora-sauvegarde-2026-12-03.json',
        text: JSON.stringify(backup),
    };

    // While it is dragged, the overlay says a backup, not a playlist.
    await dragFile(page, file, ['dragenter', 'dragover']);
    await expect(
        page.getByText('Drop to restore your backup', { exact: true })
    ).toBeVisible();

    await dragFile(page, file, ['drop']);

    // The account connects with its restored login: its catalog opens.
    await page.waitForURL(/xtreams.*vod/);
    await expect(page.locator('[data-category-id]').first()).toBeVisible();
    await expect(
        page.getByText('Backup restored: your sources are back.')
    ).toBeVisible();
    // One account, as the file holds one.
    await page.goto('/workspace/sources');
    await expect(
        page.getByText('Compte de la sauvegarde', { exact: true })
    ).toHaveCount(1);
});

test('@persistence another JSON file is refused, and nothing moves', async ({
    page,
}) => {
    // « / » leads to the dashboard first: the page it settles on.
    await page.waitForURL(/\/workspace\//);
    await expect(page.locator('.workspace-shell')).toBeVisible();
    const before = page.url();

    await dragFile(
        page,
        { name: 'package.json', text: '{"name":"not-a-backup"}' },
        ['dragenter', 'dragover', 'drop']
    );

    await expect(
        page.getByText('That file is not an Aurora backup', { exact: true })
    ).toBeVisible();
    expect(page.url()).toBe(before);
});
