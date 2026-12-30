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
 * Read once in each picture, not at each change of the page: a tile is built
 * empty and told its programme 10 to 13 ms later in the same task, and no
 * picture ever shows it empty (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4:
 * run 51503405265, twelve returns to Direct out of twelve).
 */
export function watchPaintedText(
    page: Page,
    watched: WatchedText
): Promise<() => Promise<string[]>> {
    return watchPictures<string>(page, watched);
}

/**
 * Where a box stands in each picture it is in, from the first one: a Back's
 * place, not the top. Ask for it before the page opens.
 */
export function watchPaintedTop(
    page: Page,
    box: string
): Promise<() => Promise<number[]>> {
    return watchPictures<number>(page, { box });
}

/**
 * Read as the picture is about to be painted, when a resize is told: every
 * `requestAnimationFrame` has run. Not in a message received after it: a
 * page is made in one task and filled in the next (Angular without zones),
 * and a message between the two reads it empty and at its top, which no
 * picture shows (5-ESSAI-ACTEUR-HAUT-DE-PAGE-861-INSTABLE-F5).
 */
async function watchPictures<T extends string | number>(
    page: Page,
    watched: WatchedText | { box: string }
): Promise<() => Promise<T[]>> {
    const pictures = await page.evaluateHandle((asked) => {
        const seen: (string | number)[] = [];
        const read = (): string | number | undefined => {
            if ('box' in asked) {
                return document.querySelector(asked.box)?.scrollTop;
            }
            const item = Array.from(
                document.querySelectorAll(asked.items)
            ).find((one) => {
                const title = one.getAttribute('title');
                return title === null
                    ? !!one.textContent?.includes(asked.named)
                    : title === asked.named;
            });
            if (!item) return undefined;
            const said = item.querySelector(asked.text);
            return (
                said?.getAttribute('data-initials') ??
                said?.textContent?.trim() ??
                ''
            );
        };
        const probe = document.createElement('i');
        probe.style.cssText = 'position: fixed; top: -9px; height: 1px';
        document.body.append(probe);
        new ResizeObserver(() => {
            const now = read();
            if (now !== undefined && seen[seen.length - 1] !== now) {
                seen.push(now);
            }
        }).observe(probe);
        let images = 0;
        const next = () => {
            probe.style.width = `${1 + (++images % 2)}px`;
            requestAnimationFrame(next);
        };
        next();
        return seen;
    }, watched);
    return () => pictures.jsonValue() as Promise<T[]>;
}

/** The page's clock, that much later: no answer of its guide is good any more. */
export async function letTimePass(page: Page, ms: number): Promise<void> {
    await page.evaluate((later) => {
        const now = Date.now.bind(Date);
        Date.now = () => now() + later;
    }, ms);
}
