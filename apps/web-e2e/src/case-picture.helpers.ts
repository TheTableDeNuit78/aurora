import type { Locator, Page } from '@playwright/test';

/**
 * The picture of a TESTS.md case, taken by the spec that already goes there:
 * only when asked, `CAPTURE_DIR` the folder and `CAPTURE_TAG` the code it
 * runs on, `avant` or `apres` (the default). The animations are brought to
 * their end first: a player still fading in let the page show through it.
 */
export async function pictureForCase(
    target: Locator | Page,
    name: string
): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await target.screenshot({
        path: `${dir}/${name}-${tag}.png`,
        animations: 'disabled',
    });
}
