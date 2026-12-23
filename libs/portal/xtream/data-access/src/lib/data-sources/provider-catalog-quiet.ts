/**
 * When the phone app may ask the provider for its lists again (3.39, 3.42):
 * not under his finger (nor on his mobile data: `heavyWaits`).
 */

/**
 * No finger on the page for this long before lists are asked again: once a
 * day, reading 40 MB of films holds it a moment, no loading screen above.
 */
export const UNTOUCHED_MS = 5_000;
const TOUCHES = ['pointerdown', 'touchmove', 'scroll', 'keydown'] as const;

export function untouched(): Promise<void> {
    return new Promise((resolve) => {
        const listening = { capture: true, passive: true };
        const still = () => {
            for (const touch of TOUCHES)
                document.removeEventListener(touch, touched, listening);
            resolve();
        };
        let timer = setTimeout(still, UNTOUCHED_MS);
        const touched = () => {
            clearTimeout(timer);
            timer = setTimeout(still, UNTOUCHED_MS);
        };
        for (const touch of TOUCHES)
            document.addEventListener(touch, touched, listening);
    });
}
