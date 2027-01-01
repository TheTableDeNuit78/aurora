/*
 * The page's side of the phone app: `window.AuroraPhone`.
 *
 * Loaded by the app's own server before the bundle (same origin, so the page's CSP allows it), and
 * only there: `window.AuroraPhone` is also how the page knows it is in the app.
 *
 *   AuroraPhone.tell(order, ...args)   page → app (TvShellBridge.java, then each PhonePart.onOrder)
 *   AuroraPhone.film(url, sound, track) where the player asks for a film (TvShellServer.java, /film)
 *   AuroraPhone.filmTracks(url, patience)    the sounds of a film the app reads, said before it loads
 *   AuroraPhone.filmLanguages(url, patience) how many sounds and subtitles a film has, that the page could play
 *   AuroraPhone.filmLeft(url)          neither is waited for any more: its provider says nothing
 *   AuroraPhone.filmSubtitles(url, after) its subtitles, read as it goes by; their pictures: /film/subtitle/<number>.png
 *   AuroraPhone.downloads              what downloads films to the phone (Films.java), as the PC does (downloader.ts)
 *   AuroraPhone.player                 the app plays films itself, under the page (FilmPlayer.java)
 *   AuroraPhone.small                  the page is in Android's small window
 *   AuroraPhone.photograph(place)      a photo of that place of the page; without one, of the film the
 *                                      app plays (FilmPhoto.java)
 *   window 'aurora:app' event          app → page, detail { order, args } (MainActivity.tell)
 *                                      preventDefault(): the page has carried the order out
 *   window 'aurora:leave' event        the app is hidden: detail.waitUntil(promise) keeps the page
 *                                      awake until what must be written or sent is;
 *                                      detail.playing: the videos and sounds it cut.
 */
(function () {
    'use strict';

    if (window.AuroraPhone || !window.TvShell) return;

    var bridge = window.TvShell;
    var hidden = false;
    var playing = false;
    /** What is held in pause, and the `play` put on it for that (`hold`). */
    var holds = new WeakMap();
    // What another player may open where ours cannot; a lost connection would fail there too.
    var UNREADABLE = [
        'unsupported-codec',
        'unsupported-container',
        'media-decode-error',
        'browser-access-error',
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

    function isPlaying(media) {
        return !media.paused && !media.ended;
    }

    // ------------------------------------------------------------ playing
    /** The screen stays on while something plays, and only then. */
    function syncPlaying(started) {
        var now = started || allMedia().some(isPlaying);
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
            if (!isMedia(event.target)) return;
            // A player that starts late, the app already hidden; or one held in pause.
            if (hidden || isHeld(event.target)) event.target.pause();
            follow(event.target);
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

    /**
     * How many pauses the page asked for, and has not heard of yet. Any other is the browser's own: an
     * alarm rings, another app takes the sound. Android gives it back, and the browser would go on by
     * itself: held, as after a call (4.44). A film of Android's has a `pause` of its own, and does the
     * same (FilmPlayer).
     */
    var pauses = new WeakMap();
    var pause = HTMLMediaElement.prototype.pause;
    function pauseIt() {
        if (!this.paused) pauses.set(this, (pauses.get(this) || 0) + 1);
        return pause.apply(this, arguments);
    }
    HTMLMediaElement.prototype.pause = pauseIt;
    document.addEventListener(
        'pause',
        function (event) {
            var media = event.target;
            if (!isMedia(media) || media.pause !== pauseIt) return;
            var asked = pauses.get(media) || 0;
            if (asked) pauses.set(media, asked - 1);
            else if (!media.ended) receive('pause', []);
        },
        true
    );
    // Another film in it: the pauses of the one before are never heard of.
    document.addEventListener(
        'emptied',
        function (event) {
            pauses.delete(event.target);
        },
        true
    );

    // --------------- what plays, for Android's buttons and its small window
    /*
     * A WebView has no media session. This one has the browser's shape, so the player fills it as in any
     * browser (controls-media-keys.ts); the app shows it to Android (MediaButtons.java): the headset, the
     * locked screen, the small window. `media` and `video` are said again each time they change.
     */
    /** From one episode or channel to the next, a player goes and another comes: the card stays. */
    var GONE_MS = 1000;
    /** The place said and the film's own drift apart: past this, it is said again. */
    var DRIFT_SECONDS = 1.5;
    /** What changes what is said, on the video itself: those of a detached one reach nothing else. */
    var CHANGES = ['pause', 'ended', 'emptied', 'resize'];

    /** The last video or sound asked to play. */
    var current = null;
    var buttons = {};
    var about = null;
    /** { position, duration, playbackRate }, in seconds; null: a channel, live. */
    var clock = null;
    var saidMedia = null;
    var saidAt = 0;
    var saidPicture = null;
    var due = false;
    var pictureDue = false;
    var gone = 0;

    Object.defineProperty(navigator, 'mediaSession', {
        configurable: true,
        value: {
            get metadata() {
                return about;
            },
            set metadata(value) {
                about = value;
                sayLater();
            },
            setActionHandler: function (action, handler) {
                buttons[action] = handler;
                sayLater();
            },
            setPositionState: function (state) {
                clock = state && state.duration ? state : null;
                sayLater();
            },
        },
    });
    window.MediaMetadata = function MediaMetadata(init) {
        this.title = (init && init.title) || '';
        this.artist = (init && init.artist) || '';
    };

    /** Its place in the page is only read when it may have moved: reading it lays the page out. */
    var places = new ResizeObserver(pictureLater);
    /** Another picture format (picture-format.ts). */
    var formats = new MutationObserver(pictureLater);
    function placeMayMove(event) {
        var target = event.target;
        if (current && target.contains && target.contains(current))
            pictureLater();
    }
    ['fullscreenchange', 'scrollend', 'transitionend', 'animationend'].forEach(
        function (type) {
            document.addEventListener(type, placeMayMove, true);
        }
    );
    window.addEventListener('resize', pictureLater);
    // The small player moved, over a film of Android's (phone-video-window.ts).
    window.addEventListener('aurora:place', pictureLater);

    function follow(media) {
        if (media !== current) {
            if (current) places.unobserve(current);
            current = media;
            places.observe(media);
            formats.disconnect();
            formats.observe(media, {
                attributeFilter: ['data-picture-format', 'style'],
            });
            CHANGES.forEach(function (type) {
                media.addEventListener(type, pictureLater);
            });
        }
        shrink();
        pictureLater();
    }

    function pictureLater() {
        pictureDue = true;
        sayLater();
    }

    /** Once for all that changes together. */
    function sayLater() {
        if (due) return;
        due = true;
        Promise.resolve().then(function () {
            due = false;
            sayMedia();
            if (pictureDue) sayPicture();
        });
    }

    /** No « lecture » button: no player holds the session (closed, or on its error message). */
    function held() {
        return !!current && current.isConnected && !!buttons.play;
    }

    function mediaNow() {
        if (!held()) return null;
        return {
            title: about ? about.title : '',
            artist: about ? about.artist : '',
            playing: isPlaying(current),
            position: clock ? clock.position : 0,
            duration: clock ? clock.duration : 0,
            rate: (clock && clock.playbackRate) || 1,
            next: !!buttons.nexttrack,
            previous: !!buttons.previoustrack,
        };
    }

    /** As the app already shows it, its own clock included. */
    function shown(now) {
        if (!now || !saidMedia) return now === saidMedia;
        var same = Object.keys(now).every(function (name) {
            return name === 'position' || now[name] === saidMedia[name];
        });
        if (!same || !now.duration) return same;
        var since = saidMedia.playing
            ? ((performance.now() - saidAt) / 1000) * saidMedia.rate
            : 0;
        return (
            Math.abs(now.position - saidMedia.position - since) <= DRIFT_SECONDS
        );
    }

    function sayMedia() {
        clearTimeout(gone);
        var now = mediaNow();
        if (shown(now)) return;
        // Hidden, the page's timers are about to stop.
        if (now || hidden) say(now);
        else gone = setTimeout(say, GONE_MS, null);
    }

    function say(media) {
        saidMedia = media;
        saidAt = performance.now();
        tell('media', media);
    }

    /**
     * Where the picture itself is, without its black bars: the small window grows out of it. Filled or enlarged,
     * its edges are cut: `whole` says where all of it goes (FilmPlayer.java draws a film of Android's there).
     */
    function pictureNow() {
        if (!held() || !current.videoWidth) return null;
        var frame = current.getBoundingClientRect();
        var size = drawnIn(frame);
        // Seen through a hole that a finger drags (phone-video-window.ts): the picture goes with it, as exactly.
        var mini =
            document.documentElement.getAttribute('data-phone-film') === 'mini';
        var whole = placed(frame, size.width, size.height, mini);
        var seen = placed(
            frame,
            Math.min(size.width, frame.width),
            Math.min(size.height, frame.height),
            mini
        );
        var now = {
            width: current.videoWidth,
            height: current.videoHeight,
            x: seen.x,
            y: seen.y,
            w: seen.w,
            h: seen.h,
            playing: isPlaying(current),
            ended: current.ended,
        };
        if (whole.w > seen.w || whole.h > seen.h) now.whole = whole;
        if (mini) {
            now.mini = true;
            // To the edges of the hole, or to its own black bars: what shows beside it until it comes (FilmEdges.java).
            now.across = whole.w > frame.width - 1;
            now.down = whole.h > frame.height - 1;
        }
        return now;
    }

    /** The size of the whole picture in its frame, as the page's sheet draws each format of picture-format.ts. */
    function drawnIn(frame) {
        var format = current.getAttribute('data-picture-format');
        if (format === 'fill' || format === '16:9' || format === '4:3')
            return { width: frame.width, height: frame.height };
        var ratio = current.videoWidth / current.videoHeight;
        // Its width when the part that is seen is as wide as the frame, or as high.
        var wide = frame.width / seenShare('--picture-sides');
        var high = (frame.height * ratio) / seenShare('--picture-cut');
        var fills = format === 'cover' || format === 'zoom';
        var width = (fills ? Math.max : Math.min)(wide, high);
        return { width: width, height: width / ratio };
    }

    /** What « enlarged » keeps of the picture between two of its sides: each loses this share of it, in percent. */
    function seenShare(name) {
        var enlarged = current.getAttribute('data-picture-format') === 'zoom';
        var cut = enlarged && parseFloat(current.style.getPropertyValue(name));
        return 1 - (2 * (cut || 0)) / 100;
    }

    /** In the middle of the frame: to the point, or to its hundredth. */
    function placed(frame, width, height, fine) {
        var parts = fine ? 100 : 1;
        function near(value) {
            return Math.round(value * parts) / parts;
        }
        return {
            x: near(frame.left + (frame.width - width) / 2),
            y: near(frame.top + (frame.height - height) / 2),
            w: near(width),
            h: near(height),
        };
    }

    function sayPicture() {
        pictureDue = false;
        var now = pictureNow();
        if (small) {
            // The next video gives the window its shape; the place stays the one to go back to.
            if (!now || !saidPicture) return;
            var place = ['x', 'y', 'w', 'h', 'whole', 'mini', 'across', 'down'];
            place.forEach(function (name) {
                now[name] = saidPicture[name];
            });
        }
        if (JSON.stringify(now) === JSON.stringify(saidPicture)) return;
        saidPicture = now;
        tell('video', now);
    }

    /** One of Android's buttons: the player does as if it were its own. */
    function press(action, seconds) {
        // The card touched: « back » may already have tuned the channel again.
        var plays = !!current && isPlaying(current);
        if (buttons[action] && !(action === 'play' && plays))
            buttons[action]({ action: action, seekTime: seconds });
        if (action === 'seekto' && saidMedia) {
            // The app already shows this place, the film is on its way there: looked at once it is.
            saidMedia.position = seconds;
            saidAt = performance.now();
            setTimeout(sayLater, GONE_MS);
            return;
        }
        // The app showed it done; said again as it is.
        if (saidMedia) saidMedia.playing = null;
        if (saidPicture) saidPicture.playing = null;
        pictureLater();
    }

    // ------------------------------------------------------ the small window
    /*
     * Android shrinks the whole app: the page then shows its video alone, over everything. The video stays
     * where it is in the page (moved, it would load again): a popover draws it above.
     */
    var SMALL =
        'video[data-aurora-small]{position:fixed!important;inset:0!important;' +
        'width:100%!important;height:100%!important;min-width:0!important;min-height:0!important;' +
        'max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;' +
        'border:0!important;border-radius:0!important;transform:none!important;transition:none!important;' +
        'animation:none!important;filter:none!important;clip-path:none!important;opacity:1!important;' +
        'visibility:visible!important;object-fit:contain!important;background:#000!important}';
    var small = false;
    var shrunk = null;

    function shrink() {
        // Android fills the window with its own picture (FilmPlayer.java): nothing over it.
        if (current && current.hasAttribute('data-phone-film-glass')) {
            grow();
            return;
        }
        if (!small || shrunk === current) return;
        grow();
        // Itself in full screen, it is alone already.
        if (
            !current ||
            !current.isConnected ||
            !current.showPopover ||
            document.fullscreenElement === current
        )
            return;
        if (!document.getElementById('aurora-small')) {
            var style = document.createElement('style');
            style.id = 'aurora-small';
            style.textContent = SMALL;
            document.head.appendChild(style);
        }
        shrunk = current;
        shrunk.setAttribute('data-aurora-small', '');
        shrunk.setAttribute('popover', 'manual');
        shrunk.showPopover();
    }

    /** Without its attribute, a popover is hidden: the video is back in its place. */
    function grow() {
        if (!shrunk) return;
        shrunk.removeAttribute('popover');
        shrunk.removeAttribute('data-aurora-small');
        shrunk = null;
    }

    function onSmallWindow(on) {
        small = on;
        // Kept here for the page’s code (html-video-phone.ts).
        window.AuroraPhone.small = on;
        if (on) shrink();
        else grow();
        pictureLater();
        // Android opens it on the last it was told: the film had just gone, and nothing else would close it.
        if (on && !held()) tell('smallWindowEmpty');
    }

    // ------------------------------------------------------ hidden, and back
    /**
     * At night the engine is told that the hidden page is seen, or it freezes it (MainActivity.wakeHidden).
     * The page must not take it for the morning: once hidden, it stays so until « back », and hears nothing
     * that changes nothing for it.
     */
    var engineHides = Object.getOwnPropertyDescriptor(
        Document.prototype,
        'hidden'
    ).get;
    var heardHidden = engineHides.call(document);

    function isHidden() {
        return engineHides.call(document) || (hidden && heardHidden);
    }

    Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: isHidden,
    });
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: function () {
            return isHidden() ? 'hidden' : 'visible';
        },
    });
    // On the window, and before the page's own code: the first to hear it.
    window.addEventListener(
        'visibilitychange',
        function (event) {
            if (isHidden() === heardHidden) event.stopImmediatePropagation();
            else heardHidden = !heardHidden;
        },
        true
    );

    /** Seen again just before « back », the page has not heard it: said now. */
    function back() {
        hidden = false;
        if (isHidden() !== heardHidden)
            document.dispatchEvent(
                new Event('visibilitychange', { bubbles: true })
            );
    }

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

    /**
     * Only the page plays these again. A call or an alarm over, Android gives the sound back and the browser
     * goes on by itself with what it cut: Hugo wants it paused (C643). The browser does not go through
     * `play`, the page always does; another film in the same element is free.
     */
    function hold() {
        allMedia().forEach(function (media) {
            if (isHeld(media)) return;
            // A film of Android's has a `play` of its own (phone-video.ts): it is given back.
            var before = Object.getOwnPropertyDescriptor(media, 'play');
            function play() {
                free();
                return media.play();
            }
            function free() {
                if (holds.get(media) !== play) return;
                var held = isHeld(media);
                holds.delete(media);
                if (!held) return;
                if (before) Object.defineProperty(media, 'play', before);
                else delete media.play;
            }
            holds.set(media, play);
            Object.defineProperty(media, 'play', {
                configurable: true,
                value: play,
            });
            media.addEventListener('emptied', free, { once: true });
        });
    }

    function isHeld(media) {
        return holds.has(media) && media.play === holds.get(media);
    }

    /** « Everything is cut, everything is written »: the app stops the page's timers on `quiet`. */
    function leave(turn) {
        hidden = true;
        var cutNow = allMedia().filter(isPlaying);
        cut();
        sayLater();
        var work = [];
        window.dispatchEvent(
            new CustomEvent('aurora:leave', {
                detail: {
                    playing: cutNow,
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

    // ------------------------------------------- hot, or short of battery
    /** Kept here for the page's code, which may come later (phone-calm.ts); its sheets read the class. */
    function onCalm(calm) {
        window.AuroraPhone.calm = calm;
        document.documentElement.classList.toggle('phone-calm', calm);
    }

    /** Kept here for the page's code (phone-network.ts). */
    function onNetwork(network) {
        var before = window.AuroraPhone.network;
        window.AuroraPhone.network = network;
        // A hotel's page signed, or left for the mobile network: the browser was « online » all along.
        if (
            before &&
            before.state === 'signIn' &&
            (network.state === 'internet' || network.state === 'unproven')
        )
            window.dispatchEvent(new Event('online'));
    }

    // ------------------------------------------------- a photo of a film
    /** Those asked for: who waits for each, by its number. The app answers them all. */
    var photos = {};
    var photoNumber = 0;

    function photograph(place) {
        photoNumber += 1;
        var number = photoNumber;
        return new Promise(function (resolve) {
            photos[number] = resolve;
            tell('photo', number, place || null);
        });
    }

    /** One byte a dot, its strongest colour; the page reads four, as in any picture. */
    function onPhoto(number, photo) {
        var answer = photos[number];
        delete photos[number];
        if (!answer) return;
        if (!photo) {
            answer(null);
            return;
        }
        var light = atob(photo.light);
        var dots = new Uint32Array(light.length);
        for (var at = 0; at < light.length; at++)
            dots[at] = light.charCodeAt(at) * 0x01010101;
        answer({
            data: new Uint8Array(dots.buffer),
            width: photo.width,
            height: photo.height,
        });
    }

    function receive(order, args) {
        if (order === 'leave') leave(args[0]);
        else if (order === 'back') onBack();
        // The headphones just went, the phone or an alarm rings: nothing goes on, now or after.
        else if (order === 'pause') {
            cut();
            hold();
        } else if (order === 'media') press(args[0], args[1]);
        else if (order === 'smallWindow') onSmallWindow(args[0]);
        else if (order === 'calm') onCalm(args[0]);
        else if (order === 'network') onNetwork(args[0]);
        else if (order === 'photo') onPhoto(args[0], args[1]);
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
            tell(
                'onPlaybackError',
                issue.url,
                issue.title || '',
                issue.startTime || 0,
                issue.film || null
            );
    });

    // ---------------------------------------------------- an address copied
    // It carries the account's password: Android copies it, marked so, and its bubble shows
    // dots (Secrets.java). The browser cannot say it, in neither of the two ways a page copies.
    function copySecret(text) {
        if (text.indexOf('://') < 0) return false;
        tell('copySecret', text);
        return true;
    }

    function selected() {
        var field = document.activeElement;
        return field && typeof field.selectionStart === 'number'
            ? field.value.slice(field.selectionStart, field.selectionEnd)
            : String(window.getSelection());
    }

    var execCommand = document.execCommand;
    document.execCommand = function (command) {
        return (
            (/^copy$/i.test(command) && copySecret(selected())) ||
            execCommand.apply(document, arguments)
        );
    };
    var clipboard = navigator.clipboard;
    var writeText = clipboard && clipboard.writeText;
    if (writeText) {
        clipboard.writeText = function (text) {
            return copySecret(String(text))
                ? Promise.resolve()
                : writeText.call(clipboard, text);
        };
    }

    // --------------------------------------------------- a film by the app
    /**
     * Chrome 161 no longer knows how long a piece of Vorbis sound lasts, and throws away those whose
     * film does not say it: read through the app, it does (VorbisLength.java). Said here, not in the
     * page's code: a newer page may run over an older app. `track`: the place, among its sounds, of
     * the one to play (FilmStart.java); its first when none is said.
     */
    function film(url, sound, track) {
        if (!/^vorbis$/i.test(sound) || !/^https?:/i.test(url)) return url;
        return readAt('/film', url) + (track > 0 ? '&sound=' + track : '');
    }

    function readAt(path, url) {
        return location.origin + path + '?u=' + encodeURIComponent(url);
    }

    /**
     * The sounds of a film the app reads (FilmRelay.java), on the very connection its player goes on
     * with. Null: refused, and the film asked for says why. `patience`: how many seconds its provider
     * may say nothing before `{ silent: true }` is the answer; asked again, the app waits on, on the
     * same connection, until `filmLeft`.
     */
    function filmTracks(url, patience) {
        return fetch(readWithin('/film/tracks', url, patience)).then(read);
    }

    function readWithin(path, url, patience) {
        return (
            readAt(path, url) + (patience > 0 ? '&patience=' + patience : '')
        );
    }

    /** That one, left for another: the account's place is given back once this is answered. */
    function filmLeft(url) {
        return fetch(readAt('/film/leave', url)).then(read);
    }

    /**
     * How many sounds and subtitles a film has that the page could play by itself (FilmRelay.java): it
     * lists neither, Android's player both. `address`: nothing to choose from, the page goes on there,
     * on the very connection they were read on. Null: refused, and the film asked for says why.
     * `patience`: as for its sounds.
     */
    function filmLanguages(url, patience) {
        return fetch(readWithin('/film/languages', url, patience))
            .then(read)
            .then(function (found) {
                if (found && found.kept) found.address = readAt('/film', url);
                return found;
            });
    }

    /**
     * Its subtitles since `after`, read as it goes by to its player (FilmSubtitles.java): the phone's
     * browser shows none of them. Null: another film is read, this one says nothing more.
     */
    function filmSubtitles(url, after) {
        return fetch(readAt('/film/subtitles', url) + '&after=' + after).then(
            read
        );
    }

    function read(answer) {
        return answer.ok ? answer.json() : null;
    }

    // ------------------------------------------- the films kept on the phone
    /*
     * The page has one way to download, the PC's (downloader.ts): the phone's own queue (Films.java) answers
     * under the same names. What only a PC has is not there: a folder to choose or to show, another player,
     * a recycle bin.
     */
    var FILMS_EVERY_MS = 1000;
    /** The list as it was last said, and its revision. */
    var kept = [];
    var keptSeen = 0;
    /** Their pictures come after them. */
    var picturesCome = false;
    var followers = [];
    var nextLook = 0;
    /** The accounts his own films leave no place on. */
    var watched = [];

    function askFilms(what, more) {
        return fetch('/api/films', {
            method: 'POST',
            body: JSON.stringify(Object.assign({ do: what }, more)),
        }).then(function (answer) {
            if (!answer.ok) throw new Error('The phone said ' + answer.status);
            return answer.json();
        });
    }

    /** The list is read again at once, whatever the answer. */
    function order(what, more) {
        return askFilms(what, more).then(function (said) {
            look();
            return said;
        });
    }

    function orderOne(what) {
        return function (id) {
            return order(what, { id: id });
        };
    }

    function listFilms() {
        // A page loaded again: what the one before watched is over.
        if (!keptSeen) sayWatched().catch(function () {});
        return askFilms('list', { seen: keptSeen }).then(
            function (said) {
                if (said.films) kept = said.films.map(withPictures);
                else if (said.id)
                    kept = kept.map(function (film) {
                        return film.id === said.id
                            ? Object.assign({}, film, {
                                  bytesDownloaded: said.bytesDownloaded,
                              })
                            : film;
                    });
                keptSeen = said.revision;
                picturesCome = !!said.pictures;
                lookLater();
                return kept;
            },
            function (error) {
                lookLater();
                throw error;
            }
        );
    }

    /** Each picture kept at its whole address, as the PC says its own. */
    function withPictures(film) {
        for (var address in film.keptImages)
            film.keptImages[address] =
                location.origin + film.keptImages[address];
        return film;
    }

    /** What comes or waits moves by itself; nothing else does. */
    function lookLater() {
        clearTimeout(nextLook);
        var moves =
            picturesCome ||
            kept.some(function (film) {
                return (
                    film.status === 'queued' || film.status === 'downloading'
                );
            });
        if (moves && followers.length)
            nextLook = setTimeout(look, FILMS_EVERY_MS);
    }

    function look() {
        followers.forEach(function (follower) {
            follower();
        });
    }

    function sayWatched() {
        return askFilms('watches', { accounts: watched });
    }

    /** Hidden, the page's timers slept, and the app gave the films their place back (Films.java). */
    function onBack() {
        back();
        if (watched.length) sayWatched().catch(function () {});
        look();
    }

    /** The picture sites that moved, as the page found them (moved-picture-sites.ts): the phone asks the new ones. */
    function movedSites() {
        var sites = {};
        try {
            var found = JSON.parse(
                localStorage.getItem('aurora.moved-pictures')
            );
            for (var account in found)
                Object.assign(sites, found[account].sites);
        } catch (e) {
            /* none: the pictures are asked where they were */
        }
        return sites;
    }

    /** One by one: { id, deleted, bytes } as the PC says it. */
    function erase(ids) {
        var results = [];
        return ids
            .reduce(function (before, id) {
                return before.then(function () {
                    var film = kept.find(function (one) {
                        return one.id === id;
                    });
                    return askFilms('remove', { id: id }).then(function (said) {
                        results.push(
                            said.success
                                ? {
                                      id: id,
                                      deleted: true,
                                      bytes:
                                          (film && film.bytesDownloaded) || 0,
                                  }
                                : { id: id, deleted: false, reason: 'failed' }
                        );
                    });
                });
            }, Promise.resolve())
            .then(function () {
                look();
                return results;
            });
    }

    var films = {
        downloadsGetList: listFilms,
        downloadsStart: function (film) {
            return order('start', {
                film: Object.assign({}, film, { movedSites: movedSites() }),
            });
        },
        downloadsCancel: orderOne('cancel'),
        downloadsPause: orderOne('pause'),
        downloadsResume: orderOne('resume'),
        downloadsRetry: orderOne('retry'),
        downloadsRedownloadMissing: orderOne('again'),
        downloadsRemove: orderOne('remove'),
        downloadsMove: function (id, place) {
            return order('move', {
                id: id,
                position: place.position,
                target: place.targetId,
            });
        },
        downloadsUpdateMetadata: function (id, sheet) {
            return order('describe', { id: id, sheet: sheet });
        },
        downloadsClearCompleted: function (account) {
            return order('clear', { account: account });
        },
        downloadsDiskSpace: function () {
            return askFilms('space');
        },
        /** « 1767080000000/Film.mkv »: its number comes first. */
        downloadsOpenFileHere: function (path) {
            return askFilms('open', { id: parseInt(path, 10) }).then(
                function (said) {
                    if (said.url) said.url = location.origin + said.url;
                    return said;
                }
            );
        },
        downloadsDeleteFiles: function (ids) {
            return erase(ids).then(function (results) {
                var freed = results.reduce(function (sum, one) {
                    return sum + (one.bytes || 0);
                }, 0);
                return { success: true, results: results, freedBytes: freed };
            });
        },
        /** For good: a phone has no recycle bin. */
        downloadsRemoveFile: function (id) {
            return erase([id]).then(function (results) {
                return results[0].deleted
                    ? {
                          outcome: 'removed',
                          mode: 'permanent',
                          bytes: results[0].bytes,
                      }
                    : { outcome: 'kept', reason: 'failed' };
            });
        },
        downloadsRedownloadFile: function (id) {
            return order('again', { id: id }).then(function (said) {
                return said.success
                    ? { outcome: 'requeued' }
                    : { outcome: 'requeue-failed', error: said.error };
            });
        },
        /** Its folder is the app's own: the page asks whether there is one. */
        downloadsGetDefaultFolder: function () {
            return Promise.resolve('phone');
        },
        /** The phone's own: these accounts have no place left for a film (playback-download-pause.service.ts). */
        downloadsWatches: function (accounts) {
            if (accounts.join('\n') === watched.join('\n'))
                return Promise.resolve();
            watched = accounts.slice();
            return sayWatched();
        },
        onDownloadsUpdate: function (follower) {
            followers.push(follower);
            return function () {
                followers = followers.filter(function (one) {
                    return one !== follower;
                });
            };
        },
    };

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

    /**
     * Who keeps the time's room, the page or the app (PhoneScreen.java): the page where it says it
     * does (index.html), its images then behind the time. An older page says nothing: the app does.
     */
    function shareTop() {
        var kept = document.querySelector('meta[name="aurora-phone-top"]');
        var held = kept && window.matchMedia(kept.content);
        var say = function () {
            tell('top', !!held && held.matches);
        };
        if (held) held.addEventListener('change', say);
        say();
    }

    function init() {
        shareTop();
        if (watchReady()) return;
        // The page is the phone's own: no PC to check (index.html).
        var late = document.querySelector('#initial-splash p');
        if (late) late.textContent = 'C’est plus long que d’habitude.';
        var observer = new MutationObserver(function () {
            if (watchReady()) observer.disconnect();
        });
        observer.observe(document.body, { childList: true });
    }

    window.AuroraPhone = {
        tell: tell,
        receive: receive,
        calm: false,
        small: false,
        // Films played by Android, under the page (FilmPlayer.java; html-video-phone.ts).
        player: true,
        photograph: photograph,
    };
    // A page read again: what the one before it had asked of Android is void, its player gone.
    tell('player', false);
    tell('lock', false);
    tell('takesBack', false);
    tell('keepEdges');
    tell('media', null);
    tell('video', null);
    tell('engine', 'reset');
    window.AuroraPhone.film = film;
    window.AuroraPhone.filmTracks = filmTracks;
    window.AuroraPhone.filmLanguages = filmLanguages;
    window.AuroraPhone.filmLeft = filmLeft;
    window.AuroraPhone.filmSubtitles = filmSubtitles;
    // The page looks for that name (downloader.ts).
    window.AuroraPhone.downloads = films;
    if (document.body) init();
    else document.addEventListener('DOMContentLoaded', init);
})();
