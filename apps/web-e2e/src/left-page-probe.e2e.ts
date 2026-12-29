import { test, type Page, type Request } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { watchChromium, whose } from './stuck-request-probe';

/**
 * 5-ESSAI-SANS-ANIMATIONS-RESEAU-SANS-FIN-INSTABLE-F5, a probe for one night:
 * a page left while it still asks, sixty times. Is the page that follows ever
 * told « no request left »? Each test falls on purpose, to say its count.
 */
const ROUNDS = 60;
const ENOUGH = 200_000;

const LEAVING = `<!doctype html><title>leaving</title><script>
let n = 0;
setInterval(() => fetch('/left-' + n++ + '-' + Math.random()).catch(() => 0), 4);
</script>`;
const QUIET = '<!doctype html><title>quiet</title><p>quiet</p>';

let server: Server;
let origin = '';

test.beforeAll(async () => {
    server = createServer((request, response) => {
        const page = request.url === '/leaving' ? LEAVING : QUIET;
        const late = request.url?.startsWith('/left-') ? 30 : 0;
        setTimeout(() => {
            response.setHeader('content-type', 'text/html');
            response.end(late ? 'left' : page);
        }, late);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve())
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
    server.close();
    server.closeAllConnections();
});

async function rounds(page: Page, name: string, blank: boolean): Promise<void> {
    const watch = await watchChromium(page);
    const asked = new Set<Request>();
    page.on('request', (request) => asked.add(request));
    page.on('requestfinished', (request) => asked.delete(request));
    page.on('requestfailed', (request) => asked.delete(request));
    const start = Date.now();
    const said: string[] = [];
    let stuck = 0;
    let done = 0;
    while (done < ROUNDS && Date.now() - start < ENOUGH) {
        done++;
        await page.goto(`${origin}/leaving`);
        await page.waitForTimeout(20 + ((done * 7) % 50));
        if (blank) await page.goto('about:blank');
        asked.clear();
        await page.goto(`${origin}/quiet`);
        try {
            // eslint-disable-next-line playwright/no-networkidle -- what this probe is about
            await page.waitForLoadState('networkidle', { timeout: 3_000 });
        } catch {
            stuck++;
            const left = [...asked].map((r) => whose(watch, r.url()));
            said.push(`[${left.slice(0, 2).join(' | ')}]`);
        }
        watch.asked.clear();
    }
    throw new Error(
        `TOLD ${name}: ${stuck} stuck of ${done} ${said.slice(0, 5).join(' ')}`
    );
}

test('left straight, its requests held by a route', async ({ page }) => {
    test.setTimeout(260_000);
    await page.route('**/left-*', async (route) => {
        await route.continue();
    });
    await rounds(page, 'straight, route', false);
});

test('left through a blank page, its requests held by a route', async ({
    page,
}) => {
    test.setTimeout(260_000);
    await page.route('**/left-*', async (route) => {
        await route.continue();
    });
    await rounds(page, 'blank, route', true);
});

test('left straight, no route at all', async ({ page }) => {
    test.setTimeout(260_000);
    await rounds(page, 'straight, no route', false);
});
