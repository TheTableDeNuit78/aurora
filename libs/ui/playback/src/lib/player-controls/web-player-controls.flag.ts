import { InjectionToken } from '@angular/core';

/**
 * Rollout switch for shared `app-player-controls` chrome on the web video
 * player (HTML5 with hls.js, mpegts.js and Shaka).
 *
 * DEFAULT ON. Users opt back out via `Settings.webPlayerSharedControls`; the
 * built-in HTML5 player consumes the injectable
 * {@link WEB_PLAYER_SHARED_CONTROLS} token and switches atomically between
 * shared controls and its legacy chrome.
 */
export const WEB_PLAYER_SHARED_CONTROLS_ENABLED = true;

/**
 * Injectable view of {@link WEB_PLAYER_SHARED_CONTROLS_ENABLED}. Components
 * inject this token; specs override it via TestBed providers without mocking a
 * module-level constant.
 */
export const WEB_PLAYER_SHARED_CONTROLS = new InjectionToken<boolean>(
    'WEB_PLAYER_SHARED_CONTROLS',
    {
        providedIn: 'root',
        factory: () => WEB_PLAYER_SHARED_CONTROLS_ENABLED,
    }
);
