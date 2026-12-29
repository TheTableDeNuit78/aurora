import { session } from 'electron';

/** What a taker may hold: a film, until its account is asked; a picture. */
type HeldKind = 'media' | 'image';

type BeforeRequest = (
    details: Electron.OnBeforeRequestListenerDetails
) => Electron.CallbackResponse | Promise<Electron.CallbackResponse>;

const takers: { [kind in HeldKind]?: BeforeRequest } = {};

/**
 * Always an answer: without one, Electron holds the request for ever. When
 * its taker fails, a film is dropped, as on any doubt about the account's
 * place, and a picture leaves as it is.
 */
async function answerOf(
    kind: HeldKind,
    details: Electron.OnBeforeRequestListenerDetails
): Promise<Electron.CallbackResponse> {
    try {
        return (await takers[kind]?.(details)) ?? {};
    } catch (error) {
        // Its text alone: the error may carry the address, and his password.
        console.error(`[Requests] No answer for a ${kind}: ${error}`);
        return { cancel: kind === 'media' };
    }
}

/**
 * The app's only listener of `onBeforeRequest`. Electron keeps the last one
 * set on a session and drops the others without a word: the pictures sent to
 * their new site (`moved-pictures.ts`) would end the gate that keeps a film
 * from taking a parent's place back (`media-redemand-gate.ts`). So each says
 * here what it does with its own kind of request. A kind without a taker
 * never comes through the main process.
 */
export function beforeRequestsOf(
    kind: HeldKind,
    taker: BeforeRequest | null
): void {
    if (taker) takers[kind] = taker;
    else delete takers[kind];
    const types = Object.keys(takers) as HeldKind[];
    const { webRequest } = session.defaultSession;
    if (types.length === 0) {
        webRequest.onBeforeRequest(null);
        return;
    }
    webRequest.onBeforeRequest(
        { urls: ['http://*/*', 'https://*/*'], types },
        async (details, callback) => {
            const kind = details.resourceType as HeldKind;
            callback(await answerOf(kind, details));
        }
    );
}
