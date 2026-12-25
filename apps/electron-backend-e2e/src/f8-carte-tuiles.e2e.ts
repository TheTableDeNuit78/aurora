// THROWAWAY (window 8, 25 Dec 2026), never on master: a measure (f8-carte-molette.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-carte-molette.support';

test('@electron @xtream the first wheel down the channel tiles: does the graphics card prepare its programs meanwhile', async ({
    dataDir,
    request,
}) => {
    await jouer(
        {
            nom: 'LES TUILES DU DIRECT',
            ouvrir: '[data-test-id="bar-tab-live"]',
            jusqua: '.channel-tile-name',
            carte: 'app-grid-list.live-all-items-grid mat-card',
            crans: [12, 28],
            guide: true,
            avant: '@keyframes f8-pulse { 50% { opacity: 0.35 } }\n.channel-tile-live-dot { animation: f8-pulse 1.6s ease-in-out 3 !important }',
            arrets: {
                'points arrêtés':
                    '.channel-tile-live-dot { animation: none !important }',
                'dès le 1er cran': '',
            },
        },
        dataDir,
        request
    );
});
