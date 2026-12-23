/**
 * When the phone app may ask the provider for its lists again (3.39, 3.42):
 * not on his mobile data, nor under his finger, nor twice at once (4.15).
 */

/**
 * No finger on the page for this long before lists are asked again: once a
 * day, reading 40 MB of films holds it a moment, no loading screen above.
 */
export const UNTOUCHED_MS = 5_000;
const TOUCHES = ['pointerdown', 'touchmove', 'scroll', 'keydown'] as const;

/** Or data saved on purpose; a page that cannot tell counts as Wi-Fi. */
export function onMobileData(): boolean {
    const { connection } = navigator as Navigator & {
        connection?: { type?: string; saveData?: boolean };
    };
    return connection?.type === 'cellular' || connection?.saveData === true;
}

/**
 * Both at the same moment: no finger on the page for {@link UNTOUCHED_MS}, and
 * nothing plays. What plays is asked last: a film he launches during these
 * seconds is then watched without a finger, and the lists would come under its
 * start.
 */
export async function untouched(
    nothingPlays: () => Promise<void>
): Promise<void> {
    for (;;) {
        await noFinger();
        const asked = Date.now();
        await nothingPlays();
        // At once when nothing plays. After a film, his finger is back.
        if (Date.now() - asked < UNTOUCHED_MS) return;
    }
}

const asking = new WeakMap<object, Map<string, Promise<unknown>>>();

/** The same lists asked again while they come: what is on its way, shared. */
export function sharedAsk<T>(
    owner: object,
    key: string,
    ask: () => Promise<T>
): Promise<T> {
    const onTheWay = asking.get(owner) ?? new Map<string, Promise<unknown>>();
    asking.set(owner, onTheWay);
    let asked = onTheWay.get(key) as Promise<T> | undefined;
    if (!asked) {
        asked = ask().finally(() => onTheWay.delete(key));
        onTheWay.set(key, asked);
    }
    return asked;
}

function noFinger(): Promise<void> {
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
