import type { Page } from '@playwright/test';

/** One text of one item: a tile, a row or a card, found by its name. */
interface WatchedText {
    /** The items' selector. */
    items: string;
    /** The one watched: its `title`, or a name written in it. */
    named: string;
    /** The text's own selector, in the item; a logo's letters count as one. */
    text: string;
}

/**
 * What an item says, each time it changes, from the first picture it is in;
 * empty while its text is missing. Ask for it before the page opens.
 *
 * Read once each picture is painted, not at each change of the page: a tile
 * is built empty and told its programme 10 to 13 ms later in the same task,
 * and no picture ever shows it empty (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-
 * IMAGE-F4: run 51503405265, twelve returns to Direct out of twelve).
 */
export async function watchPaintedText(
    page: Page,
    watched: WatchedText
): Promise<() => Promise<string[]>> {
    const said = await page.evaluateHandle(({ items, named, text }) => {
        const seen: string[] = [];
        const isWatched = (item: Element): boolean => {
            const title = item.getAttribute('title');
            return title === null
                ? !!item.textContent?.includes(named)
                : title === named;
        };
        const painted = new MessageChannel();
        painted.port1.onmessage = () => {
            const item = Array.from(document.querySelectorAll(items)).find(
                isWatched
            );
            if (!item) return;
            const said = item.querySelector(text);
            const now =
                said?.getAttribute('data-initials') ??
                said?.textContent?.trim() ??
                '';
            if (seen[seen.length - 1] !== now) seen.push(now);
        };
        // A message sent from a frame comes once that frame is painted.
        const eachFrame = () => {
            painted.port2.postMessage(0);
            requestAnimationFrame(eachFrame);
        };
        requestAnimationFrame(eachFrame);
        return seen;
    }, watched);
    return () => said.jsonValue();
}

/**
 * Where a box stands in each picture it is in, from the first one: a Back's
 * place, not the top. Ask for it before the page opens.
 */
export async function watchPaintedTop(
    page: Page,
    box: string
): Promise<() => Promise<number[]>> {
    const tops = await page.evaluateHandle((selector) => {
        const seen: number[] = [];
        const painted = new MessageChannel();
        painted.port1.onmessage = () => {
            const top = document.querySelector(selector)?.scrollTop;
            if (top !== undefined && seen[seen.length - 1] !== top)
                seen.push(top);
        };
        const eachFrame = () => {
            painted.port2.postMessage(0);
            requestAnimationFrame(eachFrame);
        };
        requestAnimationFrame(eachFrame);
        return seen;
    }, box);
    return () => tops.jsonValue();
}

/** The page's clock, that much later: no answer of its guide is good any more. */
export async function letTimePass(page: Page, ms: number): Promise<void> {
    await page.evaluate((later) => {
        const now = Date.now.bind(Date);
        Date.now = () => now() + later;
    }, ms);
}
