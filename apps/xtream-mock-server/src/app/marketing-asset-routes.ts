import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express } from 'express';
import { renderMarketingAssetSvg } from './generators/marketing.generator.js';
import { installSubtitleFixtures } from './subtitle-fixtures.js';

/**
 * What the marketing catalog points at, under `marketingAssetOrigin()`: its
 * images (a rendered PNG when one ships, else a drawn SVG) and, for 4-14
 * (F7 and idea 19), the subtitles its subtitled film sends apart. Moved out
 * of server.ts whole when the subtitles came, so the server stays under its
 * line limit.
 */
const marketingRasterAssetRoot = join(
    process.cwd(),
    'apps/xtream-mock-server/public/marketing'
);

export function installMarketingAssetRoutes(app: Express): void {
    app.get('/assets/marketing/:kind/:slug', (request, response) => {
        const kind = request.params['kind'] as
            'backdrop' | 'episode' | 'logo' | 'poster' | 'season';
        const slug = request.params['slug'] ?? '';
        const size =
            typeof request.query['size'] === 'string'
                ? request.query['size']
                : undefined;
        if (
            !['backdrop', 'episode', 'logo', 'poster', 'season'].includes(kind)
        ) {
            response.status(404).send('Unknown marketing asset kind');
            return;
        }
        const rasterSlug = slug.replace(/\.(svg|png)$/i, '');
        const rasterPath = join(
            marketingRasterAssetRoot,
            kind,
            `${rasterSlug}.png`
        );
        if (existsSync(rasterPath)) {
            response
                .type('image/png')
                .set('Cache-Control', 'public, max-age=3600')
                .send(readFileSync(rasterPath));
            return;
        }
        response
            .type('image/svg+xml')
            .set('Cache-Control', 'public, max-age=3600')
            .send(renderMarketingAssetSvg(kind, slug, size));
    });
    installSubtitleFixtures(app);
}
