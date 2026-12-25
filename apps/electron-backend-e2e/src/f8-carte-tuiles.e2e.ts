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
            arrets: {
                'points arrêtés':
                    '.channel-tile-live-dot { animation: none !important }',
                'points en pause en route':
                    '.is-scrolling .channel-tile-live-dot { animation-play-state: paused !important }',
                'cartes sans fondu':
                    'mat-card, mat-card * { transition: none !important }',
            },
        },
        dataDir,
        request
    );
});
