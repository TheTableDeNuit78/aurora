import type { Locator } from '@playwright/test';
import sharp from 'sharp';

/** The brightest point of a box as it is drawn, 0 to 255: a light text's ink. */
export async function brightestPoint(box: Locator): Promise<number> {
    const { channels } = await sharp(await box.screenshot()).stats();
    return Math.max(...channels.slice(0, 3).map(({ max }) => max));
}

/**
 * A poster's frame as it is drawn, 0 to 255: the middle of its top line, and
 * its left one above the veil. The same line, unless something covers the top.
 */
export async function frameLines(poster: Locator) {
    const box = await poster.boundingBox();
    if (!box) throw new Error('no poster on the screen');
    const [x, y] = [Math.round(box.x), Math.round(box.y)];
    const ink = async (clip: { x: number; y: number }, along: 'x' | 'y') => {
        const line =
            along === 'x' ? { width: 20, height: 1 } : { width: 1, height: 20 };
        const shot = await poster.page().screenshot({
            clip: { ...clip, ...line },
        });
        const { channels } = await sharp(shot).stats();
        return Math.max(...channels.slice(0, 3).map(({ mean }) => mean));
    };
    return {
        top: await ink({ x: Math.round(x + box.width / 2 - 10), y }, 'x'),
        side: await ink({ x, y: Math.round(y + box.height * 0.2) }, 'y'),
    };
}

/**
 * A card lifted under the mouse, in whole pixels: how far it `rose`, and how
 * much of its top is `cut` by the boxes around it that hide what passes them.
 */
export async function liftedCard(card: Locator) {
    const settled = () =>
        card.evaluate(async (element) => {
            await Promise.all(
                element.getAnimations().map(({ finished }) => finished)
            );
            const { top } = element.getBoundingClientRect();
            let cut = 0;
            for (let box = element.parentElement; box;) {
                if (getComputedStyle(box).overflowY !== 'visible') {
                    cut = Math.max(cut, box.getBoundingClientRect().top - top);
                }
                box = box.parentElement;
            }
            return { top, cut: Math.round(cut) };
        });
    await card.page().mouse.move(1, 1);
    const { top } = await settled();
    await card.hover();
    const lifted = await settled();
    return { rose: Math.round(top - lifted.top), cut: lifted.cut };
}

/**
 * A card under the mouse, in whole pixels: the shape of its veil beside its
 * poster's, and how far its round is from the card's middle.
 */
export function hoveredCard(
    card: Locator,
    parts: { veil: string; poster: string; round: string }
) {
    return card.evaluate((element, { veil, poster, round }) => {
        const part = (css: string) => element.querySelector(css) as HTMLElement;
        const shape = (css: string, pseudo?: string) => {
            const style = getComputedStyle(part(css), pseudo);
            const frame =
                style.boxSizing === 'border-box'
                    ? 0
                    : 2 * parseFloat(style.borderTopWidth);
            return {
                width: Math.round(parseFloat(style.width) + frame),
                height: Math.round(parseFloat(style.height) + frame),
                lift: style.transform,
            };
        };
        const middle = (box: DOMRect) => [
            box.left + box.width / 2,
            box.top + box.height / 2,
        ];
        const [x, y] = middle(element.getBoundingClientRect());
        const [roundX, roundY] = middle(part(round).getBoundingClientRect());
        return {
            veil: shape(veil, '::before'),
            poster: shape(poster),
            round: [
                Math.round(Math.abs(roundX - x)),
                Math.round(Math.abs(roundY - y)),
            ],
        };
    }, parts);
}

/**
 * The wheel over a list, the mouse where it was: what it set in motion on the
 * cards (`parts`) that passed under it, how far the list went; then, the list
 * at rest, what the mouse moves on `next`, the next card it is put on.
 */
export async function motionsUnderTheWheel(
    list: Locator,
    { parts, notches }: { parts: string; notches: readonly number[] },
    next: () => Locator
) {
    const page = list.page();
    const motions = await list.evaluateHandle((element, css) => {
        const seen = new Set<string>();
        element.addEventListener('transitionrun', (event) => {
            const part = event.target as Element;
            const { propertyName } = event as TransitionEvent;
            if (part.matches(css)) {
                seen.add(`${part.classList[0]} ${propertyName}`);
            }
        });
        return seen;
    }, parts);
    const places = [await list.evaluate((element) => element.scrollTop)];
    for (const notch of notches) {
        await page.mouse.wheel(0, notch);
        await page.waitForTimeout(40);
        places.push(await list.evaluate((element) => element.scrollTop));
    }
    await list.evaluate(async (element) => {
        while (element.classList.contains('is-scrolling')) {
            await new Promise((later) => setTimeout(later, 20));
        }
    });
    const onTheWay = await motions.evaluate((seen) => {
        const all = Array.from(seen);
        seen.clear();
        return all;
    });
    await next().hover();
    await page.waitForTimeout(300);
    return {
        went: Math.max(...places) - Math.min(...places),
        onTheWay,
        atRest: await motions.evaluate((seen) => Array.from(seen)),
    };
}
