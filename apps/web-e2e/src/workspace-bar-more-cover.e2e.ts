import { expect, test } from './fixtures';
import {
    closeBarMore,
    openBarMore,
    showM3uPlaylists,
} from './workspace-bar.helpers';
import { addXtreamPortal } from './xtream-series-playback.fixture';

/**
 * "More" is a native popover, above everything (the top layer). A cover that
 * comes up over its button — Aurora's loading screen does, a fixed layer at
 * z-index 1000, as soon as a portal just added starts its import — takes the
 * press meant for the button: the popover closes on that press, outside it,
 * and the click Playwright retries once the cover leaves opens it again
 * (xtream.e2e.ts "add portal and see it in the playlist list", the b12
 * common e2e run, 28 Nov 2026 at 18:39: #rail-more-panel still open 30 s
 * after "More" was pressed to close it). In that gesture, unloaded, the
 * loading screen came up 133 to 183 ms after "More" closed (3 runs of 5):
 * a slower machine puts it before the press.
 */
test('@barre closing More survives a cover that comes up over its button', async ({
    page,
}) => {
    await page.goto('/');
    // Empty, « ⋯ » is not drawn: an account, then « M3U playlists » (#3309).
    await addXtreamPortal(page);
    await showM3uPlaylists(page);
    await openBarMore(page);
    // The cover comes up while the pointer reaches the button: after
    // Playwright found the button free, before it pressed.
    await page.mouse.move(5, 500);
    await page.locator('[data-test-id="rail-more"]').evaluate((more) => {
        more.addEventListener(
            'pointermove',
            () => {
                const cover = document.createElement('div');
                cover.id = 'e2e-cover';
                cover.style.cssText =
                    'position: fixed; inset: 0; z-index: 1000; background: rgb(0 0 0 / 0.5)';
                document.body.append(cover);
                setTimeout(() => cover.remove(), 1_000);
            },
            { once: true }
        );
    });

    await closeBarMore(page);

    await expect(page.locator('#e2e-cover')).toHaveCount(0);
    await expect(page.locator('#rail-more-panel')).toBeHidden();
    await expect(page.locator('[data-test-id="rail-more"]')).toHaveAttribute(
        'aria-expanded',
        'false'
    );
});
