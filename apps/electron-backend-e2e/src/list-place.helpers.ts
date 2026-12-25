import { expect, type Locator, type Page } from '@playwright/test';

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

/**
 * One notch of the wheel over a list, then its arrival, or the list's end;
 * lost, it is sent again. Sent until the list had moved, a second one was
 * still on its way when the place was read: the title was opened from
 * further down than that (500 for 250, 25 Dec 2026).
 */
export async function wheelOnce(list: Locator, notch: number): Promise<void> {
    await expect(async () => {
        const to = notch + (await list.evaluate((box) => box.scrollTop));
        await list.page().mouse.wheel(0, notch);
        await expect
            .poll(
                () =>
                    list.evaluate((box, asked) => {
                        const end = box.scrollHeight - box.clientHeight;
                        return Math.abs(box.scrollTop - Math.min(asked, end));
                    }, to),
                { timeout: 5_000 }
            )
            .toBeLessThan(1);
    }).toPass({ timeout: 20_000 });
}

/** Goes down a list by one notch of the wheel, and opens the title there. */
export async function openTitleFurtherDown(
    page: Page,
    list: ScrolledList
): Promise<ListPlace> {
    const box = page.locator(list.box).filter({ visible: true }).first();
    await box.hover();
    await wheelOnce(box, 250);
    const place = await readPlace(page, list);
    if (!place) throw new Error(`no title in ${list.box}`);
    expect(place.top, `${list.box}: too short to go down`).toBeGreaterThan(200);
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
