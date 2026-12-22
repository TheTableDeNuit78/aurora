import { createXtreamMockApp } from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => ({
    faker: { seed: jest.fn() },
}));

interface Answer {
    readonly status: number;
    readonly type: string | null;
    readonly cache: string | null;
    readonly body: Buffer;
}

/**
 * The marketing catalog's images, asked of the whole mock server: their route
 * moved out of server.ts (marketing-asset-routes.ts) to keep it under its line
 * limit, and must still answer there.
 */
describe('marketing asset routes', () => {
    async function get(path: string): Promise<Answer> {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const response = await fetch(`${running.origin}${path}`);
            return {
                status: response.status,
                type: response.headers.get('content-type'),
                cache: response.headers.get('cache-control'),
                body: Buffer.from(await response.arrayBuffer()),
            };
        } finally {
            await running.close();
        }
    }

    it('serves the shipped PNG when the catalog has one', async () => {
        const answer = await get(
            '/assets/marketing/backdrop/beacon-boy-and-the-clockwork-garden.svg'
        );

        expect(answer.status).toBe(200);
        expect(answer.type).toBe('image/png');
        expect(answer.cache).toBe('public, max-age=3600');
        expect(answer.body.subarray(1, 4).toString('latin1')).toBe('PNG');
    });

    it('draws an SVG when no PNG ships', async () => {
        const answer = await get('/assets/marketing/logo/aurora-news.svg');

        expect(answer.status).toBe(200);
        expect(answer.type).toContain('image/svg+xml');
        expect(answer.cache).toBe('public, max-age=3600');
        expect(answer.body.toString('utf8')).toContain('<svg');
    });

    it('refuses a kind the catalog does not have', async () => {
        const answer = await get('/assets/marketing/banner/aurora-news.svg');

        expect(answer.status).toBe(404);
        expect(answer.body.toString('utf8')).toBe(
            'Unknown marketing asset kind'
        );
    });
});
