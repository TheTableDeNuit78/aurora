import type { APIRequestContext, Page } from '@playwright/test';
import { expect, xtreamMockServer } from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

/** The dates the app keeps per account (`live-muted-sweep.ts`). */
const LIVE_ASKED_STORAGE_PREFIX = 'aurora-live-asked-';
/** What the app keeps at most per account (`MAX_LIVE_ASKED`). */
const MAX_LIVE_ASKED = 50_000;

/**
 * R4 (C208 b, C212 a): Direct asks its channels in the background, the ones
 * on screen first, and leaves for 30 minutes a channel asked less than 30
 * minutes ago. A test of what a click does — a channel that fails to play is
 * asked, then kept — dates every channel of the account « asked a moment
 * ago », the state the app keeps itself: the sweep asks nothing, and the
 * click is the only one to ask. Called once the account is open, before
 * Direct.
 */
export async function quietLiveSweep(
    page: Page,
    request: APIRequestContext,
    credentials: { username: string; password: string }
): Promise<void> {
    await expect.poll(() => xtreamPlaylistIdFromUrl(page.url())).not.toBeNull();
    const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
    const response = await request.get(`${xtreamMockServer}/player_api.php`, {
        params: { ...credentials, action: 'get_live_streams' },
    });
    expect(response.ok()).toBe(true);
    const streams = (await response.json()) as { stream_id: number }[];
    const ids = streams
        .map((stream) => Number(stream.stream_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, MAX_LIVE_ASKED);
    expect(ids.length).toBeGreaterThan(0);
    await page.evaluate(
        ({ key, ids }) => {
            const now = Date.now();
            localStorage.setItem(
                key,
                JSON.stringify(ids.map((id) => [id, now]))
            );
        },
        { key: `${LIVE_ASKED_STORAGE_PREFIX}${playlistId}`, ids }
    );
}
