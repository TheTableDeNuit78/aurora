'use strict';

// Frame preload registered by e2e-main-loader.cjs. The startup intro
// (apps/web/src/app/intro) covers the window for 2.6 s on a cold start, and
// this suite's tests click and measure from the first frame; Playwright's
// Electron launch does not promise `navigator.webdriver`, which the intro's
// gate also reads. DOM storage is shared with the page's world, so this
// switch is read by `shouldPlayStartupIntro` before the app boots. It is set
// once the page is parsed, right before its deferred scripts (never sooner:
// e2e-main-loader.cjs says why). A value already set (a test that asks for the
// intro) is kept. Main frame only.
(() => {
    const key = 'aurora:intro';
    document.addEventListener(
        'readystatechange',
        () => {
            try {
                if (
                    window.top === window &&
                    window.sessionStorage.getItem(key) === null
                ) {
                    window.sessionStorage.setItem(key, 'off');
                }
            } catch {
                // about:blank and other opaque origins have no storage.
            }
        },
        { once: true }
    );
})();
