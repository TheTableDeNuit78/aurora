'use strict';

// Frame preload registered by e2e-main-loader.cjs only with
// IPTVNATOR_E2E_INTRO=play, for aurora-intro.e2e.ts. The intro may come and
// go before the test holds the window (waitForAppReady), so this witness,
// installed before the page's scripts, notes in DOM storage (shared with the
// page's world) when it appears, when the splash goes, when its warm-up
// ends, the time its animations show at that instant (D764: zero) and when
// it leaves.
// It also turns the intro on: under Playwright `navigator.webdriver` is
// true, and the gate (apps/web/src/app/intro/intro-gate.ts) skips the intro
// for automation unless `aurora:intro` says 'on', as the web e2e does.
// It writes nothing before the page is parsed (e2e-main-loader.cjs says why):
// the intro only comes with the page's deferred scripts, after that.
// Main frame only.
(() => {
    if (window.top !== window) return;
    const note = (key, value) => {
        try {
            window.sessionStorage.setItem(
                `aurora:e2e-intro:${key}`,
                String(value)
            );
        } catch {
            // about:blank and other opaque origins have no storage.
        }
    };
    let root = null;
    let started = false;
    new MutationObserver((changes) => {
        for (const change of changes) {
            if (change.type === 'childList') {
                for (const node of change.addedNodes) {
                    if (
                        node instanceof HTMLElement &&
                        node.classList.contains('aurora-intro')
                    ) {
                        root = node;
                        note('seen', performance.now());
                    }
                }
                for (const node of change.removedNodes) {
                    if (node === root) note('gone', performance.now());
                    else if (node.id === 'initial-splash')
                        note('splash-gone', performance.now());
                }
            } else if (
                change.target === root &&
                !started &&
                root.classList.contains('is-ready') &&
                !root.classList.contains('is-warming')
            ) {
                started = true;
                note('start', performance.now());
                note(
                    'time-at-start',
                    Math.max(
                        ...root
                            .getAnimations({ subtree: true })
                            .map((a) => Number(a.currentTime ?? 0))
                    )
                );
            }
        }
    }).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
    });

    // The dashboard showcase under the intro (dashboard-hero-rotation.e2e.ts):
    // frame by frame while the intro is there, is the showcase on the page,
    // does it turn, which dot is active; after it, when its first title
    // gives way. Stops then, or 20 s after the intro has gone.
    const hero = {
        under: 0,
        running: 0,
        dots: [],
        afterAt: null,
        afterDot: null,
        changeAt: null,
        count: 0,
    };
    const activeDot = () => {
        const dots = [
            ...document.querySelectorAll('[data-test-id="dashboard-hero-dot"]'),
        ];
        hero.count = Math.max(hero.count, dots.length);
        return dots.findIndex((dot) =>
            dot.classList.contains('hero__dot--active')
        );
    };
    let introSeen = false;
    let goneAt = null;
    const frame = () => {
        const now = performance.now();
        const intro = document.querySelector('.aurora-intro');
        const showcase = document.querySelector(
            '[data-test-id="dashboard-hero"]'
        );
        if (intro) {
            introSeen = true;
            if (showcase) {
                hero.under += 1;
                if (!showcase.classList.contains('hero--paused')) {
                    hero.running += 1;
                }
                const dot = activeDot();
                if (!hero.dots.includes(dot)) hero.dots.push(dot);
            }
        } else if (introSeen) {
            goneAt ??= now;
            if (showcase && hero.afterAt === null) {
                hero.afterAt = now;
                hero.afterDot = activeDot();
            } else if (showcase && activeDot() !== hero.afterDot) {
                hero.changeAt = now;
            }
        }
        note('hero', JSON.stringify(hero));
        if (
            hero.changeAt !== null ||
            (goneAt !== null && now - goneAt > 20000)
        ) {
            return;
        }
        requestAnimationFrame(frame);
    };
    document.addEventListener(
        'readystatechange',
        () => {
            note('webdriver', navigator.webdriver ? 1 : 0);
            try {
                window.sessionStorage.setItem('aurora:intro', 'on');
            } catch {
                // No storage: the gate decides alone.
            }
            requestAnimationFrame(frame);
        },
        { once: true }
    );
})();
