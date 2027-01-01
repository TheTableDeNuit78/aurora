/** What the monthly session on Google's A55 touches on the app's screens, and how the page times it (measure-a55-session.mjs).
 * The finger is Android's (« input tap »): a time begins when the phone felt it, not when the page heard of it.
 */
const T = (id) => `[data-test-id="${id}"]`;
const CARDS = 'app-grid-list .grid-list__grid > mat-card';
const SIDE = 'app-workspace-shell-context-sidebar';
const BOX = 'app-category-management-dialog';
const PILL = T('catalog-category-pill');
const BACK = T('workspace-header-back');
const CHANNELS = 'app-grid-list#live-channel-tiles mat-card';
const FIELD = '#workspace-shell-search-input';

/** One round of the screens, each ready for the next. `seen`: one of these that was not there before; `gone`: none left;
 * `rests`: the panel that slides, and must have stopped; `types`: a word for each round, typed by Android, timed from its last letter.
 * Three letters, no more: Android may type slower than the app waits (300 ms), and a search made on the way would be taken for the word's own.
 * Two letters find only the titles that begin with them, and none does.
 * The same gestures as the PC's (telephone-ceilings-f8.json). */
export const ROUND = [
    { name: 'Films', touch: T('bottom-tab-movies'), seen: CARDS },
    {
        name: 'la boîte des catégories',
        touch: `${T('catalog-category-pills-all-list')}:enabled`,
        seen: `${BOX} .category-item`,
    },
    { name: 'la boîte, fermée', touch: `${BOX} button[mat-button]`, gone: BOX },
    {
        name: 'une pastille',
        touch: `${PILL}:not([data-category-id=""])`,
        seen: CARDS,
    },
    {
        name: 'la pastille « Tout »',
        touch: `${PILL}[data-category-id=""]`,
        seen: CARDS,
    },
    {
        name: 'une fiche',
        touch: CARDS,
        seen: '[data-testid="vod-primary-action"]',
    },
    { name: 'la fiche, quittée', touch: BACK, seen: CARDS },
    { name: 'le Direct', touch: T('bottom-tab-live'), seen: CHANNELS },
    {
        name: 'les catégories du Direct',
        touch: T('context-drawer-toggle'),
        seen: `${SIDE}.drawer-open .category-item`,
        rests: SIDE,
    },
    {
        name: 'les catégories, fermées',
        touch: T('context-category-page-back'),
        gone: `${SIDE}.drawer-open`,
        rests: SIDE,
    },
    { name: 'les Séries', touch: T('bottom-tab-series'), seen: CARDS },
    {
        name: 'la fiche d’une série',
        touch: CARDS,
        seen: 'app-content-hero .hero__content:not(.hero__content--skeleton) .details__title',
    },
    { name: 'la fiche d’une série, quittée', touch: BACK, seen: CARDS },
    { name: 'la recherche', touch: '.app-rail .search-loupe', seen: FIELD },
    {
        name: 'un mot cherché',
        touch: FIELD,
        types: ['fil', 'ser'],
        seen: '[data-search-titles] app-content-card',
    },
    { name: 'l’Accueil', touch: T('bottom-tab-home'), seen: '.rails-page' },
];
/** A channel opened: never in the round, for its small player then stays on every page. */
export const CHANNEL = {
    touch: CHANNELS,
    seen: 'app-live-stream-layout .video-player',
};

/** Films scrolled without one of its effects, to know what each costs the finger (APK-MOBILE.md, 4.75 and 3.21). */
export const WITHOUT = {
    'sans le fondu':
        'app-grid-list *, app-grid-list *::before, app-grid-list *::after { transition: none !important; animation: none !important }',
    'sans les ombres':
        '*, *::before, *::after { box-shadow: none !important; text-shadow: none !important }',
    'sans les flous':
        '*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; filter: none !important }',
};

/** The same for the channels: a red dot beats three times on each card that comes, beside its programme. */
export const WITHOUT_BEATS =
    '.channel-tile-live-dot { animation: none !important }';

/** As many titles and categories as the PC's measure has (aurora-telephone-gestes-vitesse.e2e.ts): an account like a real one. */
const KINDS = {
    vod: { categories: 142, from: 1001, first: 20001, title: 'Synthetic film' },
    live: {
        categories: 369,
        from: 2001,
        first: 110001,
        title: 'Synthetic channel',
    },
    series: {
        categories: 97,
        from: 3001,
        first: 210001,
        title: 'Synthetic series',
    },
};
const TITLES = 4000;
const ADDED = 1700000000;
/** A number, written in letters, as every provider says it: the app reads no other, and its categories would all be empty. */
const categoryOf = (kind, at) =>
    String(KINDS[kind].from + (at % KINDS[kind].categories));
const titleOf = (kind, at, site) => {
    const { first, title } = KINDS[kind];
    const picture = `${site}/poster/${at + 1}.jpg`;
    const all = {
        num: at + 1,
        name: `${title} ${at + 1}`,
        category_id: categoryOf(kind, at),
        rating: '7.5',
        rating_5based: 3.8,
    };
    if (kind === 'series')
        return {
            ...all,
            series_id: first + at,
            cover: picture,
            plot: '',
            genre: '',
            releaseDate: '2020-01-01',
            last_modified: String(ADDED - at * 60),
            backdrop_path: [],
        };
    const stream = {
        ...all,
        stream_id: first + at,
        stream_icon: picture,
        added: String(ADDED - at * 60),
        custom_sid: '',
        direct_source: '',
    };
    if (kind === 'vod')
        return { ...stream, stream_type: 'movie', container_extension: 'mp4' };
    return {
        ...stream,
        stream_type: 'live',
        epg_channel_id: '',
        tv_archive: 0,
        tv_archive_duration: 0,
    };
};
/** What is on that channel now. Xtream writes its texts in base64, its hours twice. */
const onAir = (stream, now = Math.floor(Date.now() / 1000)) => {
    const [start, stop] = [now - 600, now + 5400];
    const written = (time) =>
        new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ');
    return {
        id: `${stream}-1`,
        epg_id: '1',
        title: btoa('Synthetic programme'),
        lang: 'en',
        start: written(start),
        end: written(stop),
        description: btoa('A synthetic programme.'),
        channel_id: '',
        start_timestamp: String(start),
        stop_timestamp: String(stop),
    };
};
/** The sheet of a series: two seasons of ten episodes, each under its own number. */
const seriesOf = (at, site) => {
    const row = titleOf('series', at, site);
    const SEASONS = [1, 2];
    const episode = (season, number) => ({
        id: String(row.series_id * 1000 + season * 100 + number),
        episode_num: number,
        title: `Synthetic episode ${number}`,
        container_extension: 'mp4',
        custom_sid: '',
        added: row.last_modified,
        season,
        direct_source: '',
        info: {
            movie_image: row.cover,
            plot: 'A synthetic episode. '.repeat(8).trim(),
            duration_secs: 2700,
            duration: '00:45:00',
        },
    });
    return {
        seasons: SEASONS.map((season) => ({
            id: season,
            name: `Season ${season}`,
            season_number: season,
            episode_count: 10,
            overview: '',
            air_date: '2020-01-01',
            cover: row.cover,
            cover_big: row.cover,
        })),
        info: {
            ...row,
            plot: 'A synthetic series. '.repeat(30).trim(),
            cast: '',
            director: '',
            youtube_trailer: '',
            episode_run_time: '45',
        },
        episodes: Object.fromEntries(
            SEASONS.map((season) => [
                season,
                Array.from({ length: 10 }, (_, before) =>
                    episode(season, before + 1)
                ),
            ])
        ),
    };
};
/** What the synthetic provider says; `signedIn` for what is not a list. */
export function answerOf(query, site, signedIn) {
    const action = query.get('action') ?? '';
    const [, kind, what] =
        /^get_(vod|live|series)(?:_(categories|streams|info))?$/.exec(action) ??
        [];
    if (!kind) {
        if (!/epg|table/.test(action)) return signedIn();
        const stream = query.get('stream_id');
        return {
            epg_listings: action === 'get_short_epg' ? [onAir(stream)] : [],
        };
    }
    const { categories, title, first } = KINDS[kind];
    if (what === 'categories')
        return Array.from({ length: categories }, (_, at) => ({
            category_id: categoryOf(kind, at),
            category_name: `${title}s ${at + 1}`,
            parent_id: 0,
        }));
    if (what === 'info') {
        const at = Math.max(
            0,
            Number(query.get(`${kind}_id`) ?? first) - first
        );
        if (kind === 'series') return seriesOf(at, site);
        return {
            info: {
                movie_image: `${site}/poster/${at + 1}.jpg`,
                plot: 'A synthetic film. '.repeat(30).trim(),
                duration: '01:30:00',
                rating: '7.5',
            },
            movie_data: titleOf('vod', at, site),
        };
    }
    const wanted = query.get('category_id');
    return Array.from({ length: TITLES }, (_, at) =>
        titleOf(kind, at, site)
    ).filter((row) => !wanted || row.category_id === wanted);
}

// ------------------------------------------------------ what Android answers
/** When Android was asked to open the app, on the phone's own clock, in ms (« logcat -v epoch »); null when it does not say. */
export function askedOf(log) {
    const asked = /^\s*(\d+\.\d+)\s.*\bSTART u0 .*aurora\.app\//m.exec(log);
    return asked && Math.round(Number(asked[1]) * 1000);
}
/** Where the page begins on the screen, below Android's bar. */
export function cornerOf(xml) {
    const found =
        /class="android\.webkit\.WebView"[^>]*? bounds="\[(\d+),(\d+)\]/.exec(
            xml
        );
    return found && { x: Number(found[1]), y: Number(found[2]) };
}
/** The app's code as Android keeps it: « verify » (read as it goes), « speed-profile », « speed » (all prepared). */
export const preparedOf = (said) =>
    /\[status=([\w-]+)\]/.exec(said)?.[1] ?? 'pas dit';

// --------------------------------------------------------------- the figures
/** Two readings of the page's own counters (« Performance.getMetrics ») : the work between them, in ms. */
export function workOf(before, after) {
    const of = (metrics, name) =>
        metrics.find((metric) => metric.name === name)?.value ?? NaN;
    const spent = (name) =>
        Math.round((of(after, name) - of(before, name)) * 1000);
    return {
        code: spent('ScriptDuration'),
        style: spent('RecalcStyleDuration'),
        place: spent('LayoutDuration'),
        all: spent('TaskDuration'),
    };
}

// ------------------------------------------------- run in the page, each whole
/** Where to touch the first of these that the finger can reach, in the page's own pixels; brought to the middle when none is, and null. */
export function placeToTouch(selector) {
    const nodes = [...document.querySelectorAll(selector)];
    for (const node of nodes) {
        const { left, top, width, height } = node.getBoundingClientRect();
        const at = { x: left + width / 2, y: top + height / 2 };
        if (
            !width ||
            at.x < 0 ||
            at.x > innerWidth ||
            at.y < 0 ||
            at.y > innerHeight
        )
            continue;
        if (node.contains(document.elementFromPoint(at.x, at.y)))
            return { ...at, scale: devicePixelRatio };
    }
    nodes[0]?.scrollIntoView({
        block: 'center',
        inline: 'center',
        behavior: 'instant',
    });
    return null;
}
/** The field ready for Android's keys: in front of them, what it held taken, so that the word replaces it. */
export function readyToType(selector) {
    const field = document.querySelector(selector);
    field?.focus();
    field?.select();
    return !!field && !field.disabled && document.activeElement === field;
}
/** Before the finger: from the touch (or from the last key of the word it `types`) to the picture that shows what was asked, and what held the page meanwhile. */
export function watchTouch({ seen, gone, rests, types }) {
    const drew = (node) => node.getClientRects().length > 0;
    // There but hidden, it is not there yet.
    const before = new Map(
        seen
            ? [...document.querySelectorAll(seen)]
                  .filter(drew)
                  .map((node) => [node, node.textContent])
            : []
    );
    // A card of the word before this one, come back late, is not what was asked.
    const asked = (node) =>
        !types || node.textContent.toLowerCase().includes(types);
    const shows = (node) =>
        before.get(node) !== node.textContent && asked(node) && drew(node);
    const there = () =>
        gone
            ? !document.querySelector(gone)
            : [...document.querySelectorAll(seen)].some(shows);
    /** When the panel took the place it still has, once it has not moved for 60 ms. */
    let place;
    let took = 0;
    const stopped = () => {
        const now = performance.now();
        const left = document
            .querySelector(rests)
            ?.getBoundingClientRect().left;
        if (left !== place) took = now;
        place = left;
        return now - took >= 60 && Math.max(took, watch.effect);
    };
    const watch = (window.syntheticTouch = {
        asked: seen ?? gone,
        touched: 0,
        effect: 0,
        rest: 0,
        picture: 0,
        frames: [],
        watchers: [],
    });
    const observe = (type, more, does) => {
        const watcher = new PerformanceObserver((list) =>
            list.getEntries().forEach(does)
        );
        watcher.observe({ type, ...more });
        watch.watchers.push(watcher);
    };
    // The time from the finger to the next picture, as the engine itself counts it.
    observe(
        'event',
        { durationThreshold: 16 },
        ({ interactionId, duration }) => {
            if (interactionId)
                watch.picture = Math.max(watch.picture, duration);
        }
    );
    observe('long-animation-frame', {}, (frame) => watch.frames.push(frame));
    addEventListener(
        types ? 'keydown' : 'touchstart',
        ({ timeStamp }) => (watch.touched = timeStamp),
        { capture: true, once: !types, passive: true }
    );
    /** Said once the picture is drawn, not while it is prepared. */
    const drawn = (does) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => does(performance.now());
        channel.port2.postMessage(0);
    };
    const look = () => {
        if (watch.touched && !watch.effect && there())
            drawn((now) => (watch.effect ||= now));
        if (watch.effect && rests && !watch.rest) watch.rest = stopped() || 0;
        if (!watch.over) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
}
/** After the finger: waits for what was asked, then half a second more for what follows it. Times in ms since the touch. */
export async function readTouch(slides) {
    const watch = window.syntheticTouch;
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    for (
        const end = performance.now() + 15000;
        performance.now() < end && !(watch.effect && (watch.rest || !slides));
    )
        await wait(20);
    await wait(500);
    watch.over = true;
    for (const watcher of watch.watchers) watcher.disconnect();
    const since = (time) =>
        time && watch.touched ? Math.round(time - watch.touched) : null;
    const frames = watch.frames.filter(
        ({ startTime, duration }) => startTime + duration > watch.touched
    );
    const scripts = frames.flatMap((frame) => frame.scripts);
    const held = scripts.sort((a, b) => b.duration - a.duration).slice(0, 3);
    return {
        effect: since(watch.effect),
        // Nothing came: was the finger felt, and how many of what was asked are on the page?
        ...(watch.effect
            ? {}
            : {
                  felt: watch.touched > 0,
                  there: document.querySelectorAll(watch.asked).length,
              }),
        ...(slides ? { rest: since(watch.rest) } : {}),
        picture: Math.round(watch.picture),
        blocked: Math.round(
            frames.reduce((sum, frame) => sum + frame.blockingDuration, 0)
        ),
        longest: Math.round(
            Math.max(0, ...frames.map((frame) => frame.duration))
        ),
        held: held.map(
            ({
                invoker,
                sourceURL,
                sourceFunctionName,
                sourceCharPosition,
                duration,
                forcedStyleAndLayoutDuration,
            }) =>
                [
                    Math.round(duration),
                    Math.round(forcedStyleAndLayoutDuration),
                    invoker.split('/').pop(),
                    `${sourceURL.split('/').pop()}:${sourceCharPosition}`,
                    sourceFunctionName,
                ].join(' ')
        ),
    };
}
/** What the processor really gives: one loop, timed five times, in ms. The loop is the PC's own, letter for letter (« vitesse() » of
 * aurora-telephone-gestes-vitesse.e2e.ts), where a processor slowed down four times stands for a phone: the two are compared. */
export function readSpeed() {
    const times = [];
    for (let turn = 0; turn < 5; turn++) {
        const t = performance.now();
        let x = 1;
        for (let i = 0; i < 5_000_000; i++) x = (x * 31 + i) % 1_000_003;
        times.push(performance.now() - t + (x < 0 ? 1 : 0));
    }
    return times.map((time) => Math.round(time * 10) / 10);
}
/** Before the page begins: it gives its posters itself, as a phone gives those it has kept. Through the cable of a phone that is far away,
 * each would come late, and the list would scroll half empty. One file for each title: the engine decodes a poster once for each address. */
export function keepPosters(site, poster, decoding) {
    const COUNT = 600;
    const whole = new Blob([
        Uint8Array.from(atob(poster), (sign) => sign.charCodeAt(0)),
    ]);
    const files = Array.from({ length: COUNT }, (_, at) =>
        URL.createObjectURL(
            new Blob([whole, new Uint8Array([at >> 8, at & 255])], {
                type: 'image/jpeg',
            })
        )
    );
    const pictures = HTMLImageElement.prototype;
    const { get, set } = Object.getOwnPropertyDescriptor(pictures, 'src');
    const read = pictures.getAttribute;
    const bound = new WeakMap();
    const given = (window.syntheticPosters = { given: 0 });
    Object.defineProperty(pictures, 'src', {
        configurable: true,
        enumerable: true,
        get() {
            return bound.get(this) ?? get.call(this);
        },
        set(address) {
            const [, number] = String(address).split(`${site}/poster/`);
            bound.delete(this);
            if (!number) return set.call(this, address);
            bound.set(this, address);
            given.given++;
            this.decoding = decoding;
            set.call(this, files[parseInt(number, 10) % COUNT]);
        },
    });
    // The app reads the address as it wrote it.
    pictures.getAttribute = function (name) {
        return (name === 'src' && bound.get(this)) || read.call(this, name);
    };
}
/** One effect taken off every screen, or given back (''). */
export function dress(rules) {
    document.getElementById('synthetic-dress')?.remove();
    if (rules)
        document.head.append(
            Object.assign(document.createElement('style'), {
                id: 'synthetic-dress',
                textContent: rules,
            })
        );
}
/** An opening, seen from the inside once it is over: its steps in ms since the page began, and what held it. */
export async function readOpening() {
    const kept = (type) =>
        new Promise((done) => {
            const all = [];
            const watcher = new PerformanceObserver((list) =>
                all.push(...list.getEntries())
            );
            watcher.observe({ type, buffered: true });
            setTimeout(() => done(all, watcher.disconnect()), 400);
        });
    const [frames, largest] = await Promise.all([
        kept('long-animation-frame'),
        kept('largest-contentful-paint'),
    ]);
    const whole = Math.round;
    const [page] = performance.getEntriesByType('navigation');
    const painted = (name) =>
        whole(performance.getEntriesByName(name)[0]?.startTime ?? NaN);
    const files = performance.getEntriesByType('resource');
    const code = files.filter(({ name }) => /\.m?js(\?|$)/.test(name));
    return {
        began: whole(performance.timeOrigin),
        steps: {
            page: whole(page.responseEnd),
            read: whole(page.domInteractive),
            loaded: whole(page.domComplete),
            paint: painted('first-paint'),
            content: painted('first-contentful-paint'),
            largest: whole(largest.at(-1)?.startTime ?? NaN),
        },
        blocked: whole(
            frames.reduce((sum, frame) => sum + frame.blockingDuration, 0)
        ),
        code: {
            files: code.length,
            kilobytes: whole(
                code.reduce((sum, file) => sum + file.decodedBodySize, 0) / 1024
            ),
            last: whole(Math.max(0, ...code.map((file) => file.responseEnd))),
        },
        asked: files.length,
        frames: frames
            .sort((a, b) => b.duration - a.duration)
            .slice(0, 5)
            .map((frame) => ({
                at: whole(frame.startTime),
                ms: whole(frame.duration),
                style: frame.styleAndLayoutStart
                    ? whole(
                          frame.startTime +
                              frame.duration -
                              frame.styleAndLayoutStart
                      )
                    : 0,
                held: [...frame.scripts]
                    .sort((a, b) => b.duration - a.duration)
                    .slice(0, 2)
                    .map(
                        ({
                            invoker,
                            sourceURL,
                            sourceCharPosition,
                            duration,
                        }) =>
                            `${whole(duration)} ${invoker.split('/').pop()} ${sourceURL.split('/').pop()}:${sourceCharPosition}`
                    ),
            })),
    };
}
