import { phoneApp } from '@iptvnator/shared/interfaces';

/** The page never waits longer for the app. */
const ANSWER_LIMIT_MS = 3000;

/**
 * One order to the phone app, then the first thing it answers under that name
 * (`MainActivity.tell`). No answer is a failure: the page updates on its own,
 * and an app older than it does not know every order.
 */
export function askPhoneApp(
    page: Window,
    answer: string,
    order: string,
    ...args: unknown[]
): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const app = phoneApp();
        if (app === null) {
            reject(new Error('This page is not in the phone app.'));
            return;
        }
        const end = () => {
            clearTimeout(late);
            page.removeEventListener('aurora:app', heard);
        };
        const heard = (event: Event) => {
            const said = (event as CustomEvent).detail;
            if (said.order !== answer) return;
            end();
            resolve(said.args[0]);
        };
        const late = setTimeout(() => {
            end();
            reject(new Error(`The phone app did not answer « ${order} ».`));
        }, ANSWER_LIMIT_MS);
        page.addEventListener('aurora:app', heard);
        app.tell(order, ...args);
    });
}
