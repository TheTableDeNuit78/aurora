import type { Page } from '@playwright/test';
import { expect } from './fixtures';

/** Un point de l'écran, en pixels. */
export interface PointDuDoigt {
    readonly x: number;
    readonly y: number;
}

/**
 * Un doigt posé sur le premier point, passé par les autres, puis levé : de
 * vrais touchers, que Chromium peut prendre pour lui (`touch-action`).
 * `avantDeLacher` se vérifie le doigt encore posé.
 */
export async function passerLeDoigt(
    page: Page,
    points: readonly PointDuDoigt[],
    avantDeLacher?: () => Promise<void>
): Promise<void> {
    const doigt = await page.context().newCDPSession(page);
    for (const [rang, { x, y }] of points.entries()) {
        await doigt.send('Input.dispatchTouchEvent', {
            type: rang === 0 ? 'touchStart' : 'touchMove',
            touchPoints: [{ x, y }],
        });
    }
    await avantDeLacher?.();
    await doigt.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
    });
    await doigt.detach();
}

/** Le même, sur l'image du lecteur : de `de` à `a`, en parts de l'image. */
export async function glisserSurLImage(
    page: Page,
    de: PointDuDoigt,
    a: PointDuDoigt,
    avantDeLacher?: () => Promise<void>
): Promise<void> {
    const b = await page.locator('video').first().boundingBox();
    expect(b).not.toBeNull();
    if (!b) return;
    const points = [0, 0.1, 0.4, 0.7, 1].map((part) => ({
        x: b.x + b.width * (de.x + (a.x - de.x) * part),
        y: b.y + b.height * (de.y + (a.y - de.y) * part),
    }));
    await passerLeDoigt(page, points, avantDeLacher);
}
