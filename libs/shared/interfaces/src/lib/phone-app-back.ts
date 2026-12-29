import { phoneApp } from './phone-app';
import { phoneAppPage } from './phone-app-page';

interface Taker {
    readonly close: () => void;
}

/** What asks for Android's Back, in the order it came. */
const takers: Taker[] = [];
let listening = false;
let told = false;
let due = false;

/**
 * In the phone app, asks for Android's Back until the returned stop: `close`
 * is called instead of a step back in the history. The last to ask answers
 * first, and keeps answering until it stops asking (the player's lock does).
 *
 * Android must know before the gesture starts whether the page has a use for
 * it (`PhoneBack.java`): it shows the home screen behind the finger otherwise.
 * So whoever opens asks as it opens, and stops as it closes.
 *
 * In a browser, nothing: a page is never handed Android's Back there.
 */
export function takePhoneBack(close: () => void): () => void {
    if (!phoneApp()) {
        return () => undefined;
    }
    if (!listening) {
        listening = true;
        phoneAppPage().addEventListener('aurora:app', onApp);
    }
    const taker: Taker = { close };
    takers.push(taker);
    tellSoon();
    return () => {
        const at = takers.indexOf(taker);
        if (at >= 0) {
            takers.splice(at, 1);
            tellSoon();
        }
    };
}

function onApp(event: Event): void {
    if ((event as CustomEvent).detail?.order !== 'takeBack') {
        return;
    }
    // Over our own full-screen player, everything open is in sight. Over a
    // trailer's (YouTube's frame), nothing of ours is.
    const taker =
        phoneAppPage().document.fullscreenElement?.tagName === 'IFRAME'
            ? undefined
            : takers[takers.length - 1];
    if (taker) {
        // Else `phone.js` leaves the full screen.
        event.preventDefault();
        taker.close();
    }
}

/** Once for a sheet that takes the place of another. */
function tellSoon(): void {
    if (due) {
        return;
    }
    due = true;
    queueMicrotask(() => {
        due = false;
        const takes = takers.length > 0;
        if (takes !== told) {
            told = takes;
            phoneApp()?.tell('takesBack', takes);
        }
    });
}
