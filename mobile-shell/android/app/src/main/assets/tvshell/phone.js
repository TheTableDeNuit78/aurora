/*
 * The page's side of the phone app: `window.AuroraPhone`.
 *
 * Loaded by the app's own server before the bundle (same origin, so the page's CSP allows it), and
 * only there: `window.AuroraPhone` is also how the page knows it is in the app.
 *
 *   AuroraPhone.tell(order, ...args)   page → app (TvShellBridge.java, then each PhonePart.onOrder)
 *   window 'aurora:app' event          app → page, detail { order, args } (MainActivity.tell)
 *                                      preventDefault(): the page has carried the order out
 *   window 'aurora:leave' event        the app is hidden: detail.waitUntil(promise) keeps the page
 *                                      awake until what must be written or sent is.
 */
(function () {
    'use strict';

    if (window.AuroraPhone || !window.TvShell) return;

    var bridge = window.TvShell;
    var hidden = false;
    var playing = false;
    // What another player may open where ours cannot; a lost connection would fail there too.
    var UNREADABLE = [
        'unsupported-codec',
        'unsupported-container',
        'media-decode-error',
    ];

    function tell() {
        bridge.postMessage(
            JSON.stringify(Array.prototype.slice.call(arguments))
        );
    }

    function isMedia(target) {
        return (
            !!target &&
            (target.tagName === 'VIDEO' || target.tagName === 'AUDIO')
        );
    }

    function allMedia() {
        return Array.prototype.slice.call(
            document.querySelectorAll('video,audio')
        );
    }

    // ------------------------------------------------------------ playing
    /** The screen stays on while something plays, and only then. */
    function syncPlaying(started) {
        var now =
            started ||
            allMedia().some(function (media) {
                return !media.paused && !media.ended;
            });
        if (now === playing) return;
        playing = now;
        tell('setKeepScreenOn', now);
    }

    function onStopped() {
        syncPlaying(false);
    }

    document.addEventListener(
        'play',
        function (event) {
            // A player that starts late, the app already hidden.
            if (hidden && isMedia(event.target)) event.target.pause();
        },
        true
    );
    document.addEventListener(
        'playing',
        function (event) {
            var media = event.target;
            if (!isMedia(media)) return;
            // A player that goes takes its element away before it stops, and the events of a
            // detached element never reach the document: listened to on the element.
            ['pause', 'ended', 'emptied'].forEach(function (type) {
                media.addEventListener(type, onStopped);
            });
            syncPlaying(true);
        },
        true
    );

    // ------------------------------------------------------ hidden, and back
    /** Cut now, never « in a minute »: nothing here waits for a timer. */
    function cut() {
        allMedia().forEach(function (media) {
            media.pause();
        });
        // A trailer plays in YouTube's own frame, out of reach: the frame goes, then its window.
        document
            .querySelectorAll('app-trailer-dialog iframe')
            .forEach(function (frame) {
                frame.removeAttribute('src');
            });
        document
            .querySelectorAll(
                'app-trailer-dialog [data-test-id="trailer-dialog-close"]'
            )
            .forEach(function (button) {
                button.click();
            });
    }

    /** « Everything is cut, everything is written »: the app stops the page's timers on `quiet`. */
    function leave(turn) {
        hidden = true;
        cut();
        var work = [];
        window.dispatchEvent(
            new CustomEvent('aurora:leave', {
                detail: {
                    waitUntil: function (promise) {
                        // One that fails must not keep the page awake.
                        work.push(
                            Promise.resolve(promise).catch(function () {
                                return undefined;
                            })
                        );
                    },
                },
            })
        );
        Promise.all(work).then(function () {
            if (hidden) tell('quiet', turn);
        });
    }

    function receive(order, args) {
        if (order === 'leave') leave(args[0]);
        else if (order === 'back') hidden = false;
        var free = window.dispatchEvent(
            new CustomEvent('aurora:app', {
                cancelable: true,
                detail: { order: order, args: args },
            })
        );
        // Android's Back, and nothing in the page took it (phone-app-back.ts).
        if (free && order === 'takeBack' && document.fullscreenElement)
            document.exitFullscreen();
    }

    // --------------------------------------------- a video ours cannot read
    document.addEventListener('iptvnator:playback-issue', function (event) {
        var issue = event.detail || {};
        if (issue.url && UNREADABLE.indexOf(issue.code) >= 0)
            tell('onPlaybackError', issue.url, issue.title || '');
    });

    // -------------------------------------------------------------- opening
    // No opening animation on the phone (Hugo, 8 Dec 2026): intro-gate.ts reads this.
    try {
        sessionStorage.setItem('aurora:intro', 'off');
    } catch (e) {
        /* no storage: the page opens all the same */
    }

    /** main.ts takes `#initial-splash` away once the first screen is drawn; said at once. */
    function watchReady() {
        if (!document.getElementById('initial-splash')) {
            tell('onReady', location.href);
            // The app kept the screen on until now.
            playing = false;
            syncPlaying(false);
            return true;
        }
        return false;
    }

    function init() {
        if (watchReady()) return;
        var observer = new MutationObserver(function () {
            if (watchReady()) observer.disconnect();
        });
        observer.observe(document.body, { childList: true });
    }

    window.AuroraPhone = { tell: tell, receive: receive };
    // A page read again: what the one before it had asked of Android's Back is void.
    tell('takesBack', false);
    tell('keepEdges');
    if (document.body) init();
    else document.addEventListener('DOMContentLoaded', init);
})();
