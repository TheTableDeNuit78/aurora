import { expect, type Locator } from '@playwright/test';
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
 * Until a list wears the mark of a list on its way no longer, and what the
 * mouse then lit on its cards has come to its end.
 */
async function atRest(list: Locator): Promise<void> {
    await expect
        .poll(
            () =>
                list.evaluate(
                    (element) =>
                        element.classList.contains('is-scrolling') ||
                        element
                            .getAnimations({ subtree: true })
                            .some((motion) => motion instanceof CSSTransition)
                ),
            {
                message: 'the list on its way, or its cards in motion',
                intervals: [20],
                timeout: 10_000,
            }
        )
        .toBe(false);
}

/**
 * The wheel over a list, the mouse where it was: what it set in motion on the
 * cards (`parts`) that passed under it, how seen the `veil` of the one under
 * it was, how far the list went; then, the list at rest, that veil again, and
 * what the mouse moves on `next`, the next card it is put on.
 *
 * On a slow machine the list may rest between two notches: the card under the
 * mouse then lights up, as it must, and part of that may be told once the next
 * notch has set the list off again. Or it sets off only later. Such a go tells
 * nothing, another is made.
 */
export async function motionsUnderTheWheel(
    list: Locator,
    {
        parts,
        veil,
        notches,
    }: { parts: string; veil: string; notches: readonly number[] },
    next: () => Locator
) {
    const page = list.page();
    const motions = await list.evaluateHandle((element, css) => {
        const seen = {
            now: new Set<string>(),
            /** Kept as the list comes to rest: the card then lights up. */
            onTheWay: null as string[] | null,
            /** How many times the list set off: once, unless it rested. */
            starts: 0,
        };
        element.addEventListener('transitionrun', (event) => {
            const part = event.target as Element;
            const { propertyName } = event as TransitionEvent;
            if (part.matches(css)) {
                seen.now.add(`${part.classList[0]} ${propertyName}`);
            }
        });
        const marked = () => element.classList.contains('is-scrolling');
        let moving = marked();
        new MutationObserver(() => {
            if (marked() === moving) return;
            moving = !moving;
            if (moving) seen.starts++;
            else seen.onTheWay = Array.from(seen.now);
            seen.now.clear();
        }).observe(element, { attributeFilter: ['class'] });
        return seen;
    }, parts);
    const look = () =>
        list.evaluate((element, css) => {
            const lit = element.querySelector(css);
            return {
                top: element.scrollTop,
                moving: element.classList.contains('is-scrolling'),
                veil: lit && getComputedStyle(lit).opacity,
            };
        }, veil);
    const looks = [await look()];
    let onTheWay: string[];
    for (let go = 1; ; go++) {
        for (const notch of notches) {
            await page.mouse.wheel(0, notch);
            await page.waitForTimeout(40);
            looks.push(await look());
        }
        await atRest(list);
        const told = await motions.evaluate((seen) => ({
            starts: seen.starts,
            onTheWay: seen.onTheWay,
        }));
        if (told.starts === 1 && told.onTheWay) {
            onTheWay = told.onTheWay;
            break;
        }
        if (go === 10) {
            throw new Error(
                `the list never went in one go, ten times (it set off ${told.starts} times the last one)`
            );
        }
        await motions.evaluate((seen) => {
            seen.onTheWay = null;
            seen.starts = 0;
        });
        looks.splice(0, looks.length, await look());
    }
    const { veil: veilAtRest } = await look();
    await next().hover();
    await atRest(list);
    const places = looks.map(({ top }) => top);
    return {
        went: Math.max(...places) - Math.min(...places),
        onTheWay,
        veilsOnTheWay: Array.from(
            new Set(
                looks
                    .filter((seen) => seen.moving && seen.veil !== null)
                    .map((seen) => seen.veil)
            )
        ),
        veilAtRest,
        atRest: await motions.evaluate((seen) => Array.from(seen.now)),
    };
}

/**
 * A click given while the list is still on its way, kept from the app: did it
 * reach a card? The list then goes back to its place.
 *
 * On a slow machine the click may come once the list is at rest again, or its
 * two halves on two cards: it is given anew, the other way, ten times at most.
 */
export async function clickOnTheWay(list: Locator, notch: number) {
    const { mouse } = list.page();
    const told = await list.evaluateHandle((element) => {
        const marked = () => element.classList.contains('is-scrolling');
        const state = { setOff: false, moving: false, card: false };
        const kept = new AbortController();
        element.addEventListener(
            'click',
            (event) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                state.moving = marked();
                state.card = !!(event.target as Element).closest('mat-card');
            },
            { capture: true, signal: kept.signal }
        );
        // Watched from before the wheel: the mark may be gone again when a
        // question asked after the wheel reaches the page.
        const watch = new MutationObserver(() => {
            if (marked()) state.setOff = true;
        });
        watch.observe(element, { attributeFilter: ['class'] });
        const top = element.scrollTop;
        return {
            state,
            forget() {
                Object.assign(state, {
                    setOff: false,
                    moving: false,
                    card: false,
                });
            },
            /** The list has set off, or two seconds went by. */
            async setOff() {
                const from = performance.now();
                while (!state.setOff && !marked()) {
                    if (performance.now() - from > 2000) return;
                    await new Promise((later) => setTimeout(later, 4));
                }
            },
            end() {
                watch.disconnect();
                kept.abort();
                element.scrollTop = top;
            },
        };
    });
    let click = { moving: false, card: false };
    const again = { atRest: 0, offCard: 0 };
    for (let go = 0; go < 10 && !(click.moving && click.card); go++) {
        await told.evaluate((page) => page.forget());
        await mouse.wheel(0, go % 2 ? -notch : notch);
        await told.evaluate((page) => page.setOff());
        await mouse.down();
        await mouse.up();
        click = await told.evaluate(({ state: { moving, card } }) => ({
            moving,
            card,
        }));
        if (!click.moving) again.atRest++;
        else if (!click.card) again.offCard++;
    }
    // A click lost now and then would show here only: a next one is enough.
    console.log(
        `[click on the way] ${again.atRest} came at rest, ${again.offCard} on the way but on no card`
    );
    await atRest(list);
    await told.evaluate((page) => page.end());
    return click;
}
