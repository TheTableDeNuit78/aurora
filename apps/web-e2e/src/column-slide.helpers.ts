import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect } from './fixtures';

/** Where the column's slide is stopped and read; 1: it is there. */
const MOMENTS = [0, 0.1, 0.35, 0.6, 0.8, 1];

/**
 * Slides a live page's column open or shut by `press` and returns what
 * `read`, run in the page, says once there. On the way, only the column may
 * change: what it holds is laid out at its last width from the start. Its
 * transitions are held and set to each moment, for a busy machine paints too
 * few frames of a slide this short.
 */
export async function slideColumn<T>(
    page: Page,
    column: string,
    step: string,
    press: Locator,
    read: () => T
): Promise<T> {
    const held = await page.evaluateHandle(
        (selector) => ({
            slides: new Promise<Animation[]>((resolve) => {
                const hold = (event: TransitionEvent): void => {
                    if (
                        event.propertyName !== 'width' ||
                        !(event.target as HTMLElement).matches(selector)
                    ) {
                        return;
                    }
                    document.removeEventListener('transitionrun', hold);
                    const slides = document
                        .getAnimations()
                        .filter((slide) =>
                            /^(min-)?width$|^padding/.test(
                                (slide as CSSTransition).transitionProperty
                            )
                        );
                    slides.forEach((slide) => slide.pause());
                    resolve(slides);
                };
                document.addEventListener('transitionrun', hold);
            }),
        }),
        column
    );
    await press.click();

    const columns: number[] = [];
    const inside: T[] = [];
    for (const moment of MOMENTS) {
        const width = await held.evaluate(
            async ({ slides }, { part, selector }) => {
                for (const slide of await slides) {
                    const duration = slide.effect?.getComputedTiming().duration;
                    if (part === 1) slide.finish();
                    else slide.currentTime = part * Number(duration);
                }
                const box = document
                    .querySelector(selector)
                    ?.getBoundingClientRect();
                return Math.round(box?.width ?? 0);
            },
            { part: moment, selector: column }
        );
        columns.push(width);
        inside.push(await page.evaluate(read));
        if (moment === 0.35) await pictureForCase(page, step);
    }
    await held.dispose();

    const there = inside[inside.length - 1];
    expect(new Set(columns).size, `${step}: the column slides`).toBe(
        MOMENTS.length
    );
    expect
        .soft(inside, `${step}: only the column changes on the way`)
        .toEqual(MOMENTS.map(() => there));
    return there;
}
