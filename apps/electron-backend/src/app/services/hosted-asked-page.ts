/** The PC's page, as Electron's `webContents`. */
interface PageContents {
    send(channel: string, ...args: unknown[]): void;
    executeJavaScript(code: string): Promise<unknown>;
    isCrashed(): boolean;
    once(event: string, listener: () => void): unknown;
    removeListener(event: string, listener: () => void): unknown;
}

type AskedPage = Pick<PageContents, 'send' | 'executeJavaScript'>;

/** After one of these, the page of before answers nothing any more. */
const ENDS = ['render-process-gone', 'destroyed'];

/**
 * The PC's page, for what its server's mirror and the phone ask of it.
 *
 * Electron leaves a question for ever unanswered when the page falls before
 * its reply (43.8.7, `ipc-main-internal-utils.ts`: only the page's own message
 * settles it). The page comes back by itself (`fallen-window.ts`), but what
 * waited for that reply never did: the lane of « Retirer », and behind it the
 * whole mirror — accounts, favourites, history, resume points — stood still
 * until Aurora was opened again. Such a question is refused here instead, and
 * the next pass asks the page that came back. No time limit: a page that is
 * only busy still answers.
 */
export function askedPage(contents: PageContents): AskedPage {
    return {
        send: (channel, ...args) => contents.send(channel, ...args),
        executeJavaScript: (code) =>
            new Promise((resolve, reject) => {
                function forget(): void {
                    for (const end of ENDS) contents.removeListener(end, gone);
                }
                function gone(): void {
                    forget();
                    reject(new Error('the page is gone'));
                }
                if (contents.isCrashed()) {
                    gone();
                    return;
                }
                const answer = contents.executeJavaScript(code);
                for (const end of ENDS) contents.once(end, gone);
                void answer.then(resolve, reject).finally(forget);
            }),
    };
}
