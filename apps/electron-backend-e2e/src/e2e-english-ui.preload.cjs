'use strict';

// Frame preload registered by e2e-main-loader.cjs. It runs before the page's
// own scripts; DOM storage is shared with the page's world, so the renderer
// reads this hint on its cold start. Main frame only.
(() => {
    const key = 'iptvnator:preferred-language';
    try {
        if (window.top === window && window.localStorage.getItem(key) === null) {
            window.localStorage.setItem(key, 'en');
        }
    } catch {
        // about:blank and other opaque origins have no storage.
    }
})();
