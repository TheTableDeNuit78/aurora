import { expect, type Page } from '@playwright/test';

/** A list that scrolls in a box of its own, and its titles. */
export interface ScrolledList {
    box: string;
    title: string;
}

/** How far down a list is, and the first title whose middle shows there. */
export interface ListPlace {
    top: number;
    title: string;
}

function readPlace(page: Page, list: ScrolledList) {
    return page.evaluate(({ box, title }) => {
        const frame = Array.from(document.querySelectorAll(box)).find(
            (found) => found.getClientRects().length > 0
        );
        if (!frame) return null;
        const seen = frame.getBoundingClientRect();
        for (const found of Array.from(frame.querySelectorAll(title))) {
            const at = found.getBoundingClientRect();
            const y = (at.top + at.bottom) / 2;
            if (y < seen.top + 8 || y > seen.bottom - 8) continue;
            return {
                top: Math.round(frame.scrollTop),
                title: (
                    found.getAttribute('aria-label') ||
                    found.textContent ||
                    ''
                ).trim(),
                x: (at.left + at.right) / 2,
                y,
            };
        }
        return null;
    }, list);
}

/** One notch of the wheel, in pixels. */
const NOTCH = 250;

/** Goes down a list by one notch of the wheel, and opens the title there. */
export async function openTitleFurtherDown(
    page: Page,
    list: ScrolledList
): Promise<ListPlace> {
    await page.locator(list.box).first().hover();
    const top = async () => (await readPlace(page, list))?.top ?? 0;
    // One notch, then its arrival. Sent again until the list had moved, a
    // second one was still on its way when the place was read: the title was
    // opened from 500, not from 250 (25 Dec 2026).
    await expect(async () => {
        const end = (await top()) + NOTCH;
        await page.mouse.wheel(0, NOTCH);
        await expect.poll(top, { timeout: 5_000 }).toBe(end);
    }).toPass({ timeout: 20_000 });
    const place = await readPlace(page, list);
    if (!place) throw new Error(`no title in ${list.box}`);
    // Where it is on screen: a locator's click may move the list first.
    await page.mouse.click(place.x, place.y);
    return { top: place.top, title: place.title };
}

/** Where a list is once back: the place asked for, or its own after 5 s. */
export async function placeOnceBack(
    page: Page,
    list: ScrolledList,
    left: ListPlace
): Promise<ListPlace | null> {
    let place: ListPlace | null = null;
    for (let tries = 0; tries < 25; tries++) {
        const read = await readPlace(page, list);
        place = read && { top: read.top, title: read.title };
        if (place?.top === left.top && place.title === left.title) break;
        await page.waitForTimeout(200);
    }
    return place;
}
