import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/** Six secondes de H.264 + AAC (fixtures/README.md du faux serveur). */
const SEGMENT = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDES = 6;
const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * Les chaînes du faux serveur jouent (sinon il les renvoie vers une adresse
 * que les essais coupent, et la carte d'erreur vient) : un direct HLS dont la
 * fenêtre de trois segments glisse toutes les 6 s, comme
 * `hls-live-recovery.e2e.ts`. Sorti de `aurora-telephone-direct-cadenas.e2e.ts`
 * pour `aurora-telephone-direct-lecteur.e2e.ts` (3R-TEL-MINI-ERREUR-DEBORDE-F5).
 */
export async function chainesQuiJouent(page: Page): Promise<void> {
    const debut = Date.now();
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/live/'),
        async (route) => {
            const chemin = new URL(route.request().url()).pathname;
            if (!chemin.endsWith('.m3u8')) {
                return route.fulfill({
                    contentType: 'video/mp2t',
                    headers: CORS,
                    body: SEGMENT,
                });
            }
            const premier = Math.floor(
                (Date.now() - debut) / 1000 / SEGMENT_SECONDES
            );
            const lignes = [
                '#EXTM3U',
                '#EXT-X-VERSION:3',
                `#EXT-X-TARGETDURATION:${SEGMENT_SECONDES}`,
                `#EXT-X-MEDIA-SEQUENCE:${premier}`,
                `#EXT-X-DISCONTINUITY-SEQUENCE:${premier}`,
            ];
            for (let rang = premier; rang < premier + 3; rang++) {
                lignes.push(
                    '#EXT-X-DISCONTINUITY',
                    `#EXTINF:${SEGMENT_SECONDES}.0,`,
                    `${MOCK_SERVER}/live/cadenas/segment-${rang}.ts`
                );
            }
            return route.fulfill({
                contentType: 'application/vnd.apple.mpegurl',
                headers: { ...CORS, 'Cache-Control': 'no-store' },
                body: `${lignes.join('\n')}\n`,
            });
        }
    );
}
