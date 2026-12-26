'use strict';

// Frame preload registered by e2e-main-loader.cjs. DOM storage is shared with
// the page's world, so the renderer reads this hint on its cold start: stored
// once the page is parsed, right before its deferred scripts (never sooner:
// e2e-main-loader.cjs says why). Main frame only.
(() => {
    const key = 'iptvnator:preferred-language';
    document.addEventListener(
        'readystatechange',
        () => {
            try {
                if (
                    window.top === window &&
                    window.localStorage.getItem(key) === null
                ) {
                    window.localStorage.setItem(key, 'en');
                }
            } catch {
                // about:blank and other opaque origins have no storage.
            }
        },
        { once: true }
    );
})();
