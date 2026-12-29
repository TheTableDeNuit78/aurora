import type { Page, Request } from '@playwright/test';

/**
 * 5-ESSAI-SANS-ANIMATIONS-RESEAU-SANS-FIN-INSTABLE-F5, a probe for one night:
 * a request never over, and the page that asked it — the one on screen, or the
 * one it replaced. Chromium names the page of each request (its loader).
 */
interface Asked {
    readonly url: string;
    readonly loader: string;
    readonly at: number;
    over: string;
}

export interface Watch {
    readonly asked: Map<string, Asked>;
    /** The pages this tab showed, the last one on screen. */
    readonly pages: { readonly loader: string; readonly at: number }[];
}

const watches = new WeakMap<Page, Watch>();

/** Every request as Chromium itself says it, and every page that came. */
export async function watchChromium(page: Page): Promise<Watch> {
    const watch: Watch = { asked: new Map(), pages: [] };
    watches.set(page, watch);
    const cdp = await page.context().newCDPSession(page);
    cdp.on('Page.frameNavigated', ({ frame }) => {
        if (frame.parentId) return;
        watch.pages.push({ loader: frame.loaderId, at: Date.now() });
    });
    cdp.on('Network.requestWillBeSent', (e) => {
        watch.asked.set(e.requestId, {
            url: e.request.url,
            loader: e.loaderId,
            at: Date.now(),
            over: '',
        });
    });
    const end = (id: string, how: string): void => {
        const asked = watch.asked.get(id);
        if (asked) asked.over = how;
    };
    cdp.on('Network.loadingFinished', (e) => end(e.requestId, 'finished'));
    cdp.on('Network.loadingFailed', (e) => end(e.requestId, e.errorText));
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    return watch;
}

/** Whose request it was, when it was asked, and how Chromium ended it. */
export function whose(watch: Watch, url: string): string {
    const now = watch.pages[watch.pages.length - 1];
    if (!now) return 'no page told';
    const told = [...watch.asked.values()]
        .filter((asked) => asked.url === url)
        .slice(-3)
        .map((asked) => {
            const page = asked.loader === now.loader ? 'THIS PAGE' : 'PAGE LEFT';
            return `${page} ${asked.at - now.at} ms ${asked.over || 'NEVER OVER'}`;
        });
    return told.join(', ') || 'never told by Chromium';
}

/** One line, short: the tool keeps 900 signs of a message. */
export function tellStuck(page: Page, request: Request): string {
    const watch = watches.get(page);
    const url = request.url();
    const name = url.split('/').pop()?.slice(0, 60);
    return `${name} : ${watch ? whose(watch, url) : 'not watched'}`;
}
