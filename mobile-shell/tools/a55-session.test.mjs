/** `node --test mobile-shell/tools/*.test.mjs`. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    alikeOf,
    androidPicturesOf,
    doorOf,
    drawnOf,
    flicksOf,
    inputsOf,
    keyboardOf,
    launchOf,
    memoryOf,
    picturesOf,
    placeOf,
    playAll,
    readPictures,
    spread,
    stoppedIn,
    switchOf,
    toldOf,
    watchPictures,
} from './a55-session.mjs';
import {
    answerOf,
    askedOf,
    CHANNEL,
    cornerOf,
    keepPosters,
    preparedOf,
    readSpeed,
    ROUND,
    WITHOUT,
    WITHOUT_BEATS,
    workOf,
} from './a55-gestures.mjs';

test('an opening: how the app was started, and its first picture', () => {
    const said =
        'Starting: Intent { cmp=aurora.app/fr.aurora.telephone.ui.MainActivity }\nStatus: ok\nLaunchState: COLD\nTotalTime: 1362\nWaitTime: 1363\nComplete';
    assert.deepEqual(launchOf(said), { state: 'COLD', first: 1362 });
    // Already in front: Android gives no time, and none is made up.
    assert.deepEqual(
        launchOf('Warning: Activity not started, intent has been delivered'),
        { state: 'UNKNOWN', first: NaN }
    );
});

test('the app is left once Android says it stopped it, and no other', () => {
    const line = (what, app) =>
        `01-01 06:15:37.289 I/${what}(  625): [0,189254687,${app}]\n`;
    const ours = 'aurora.app/fr.aurora.telephone.ui.MainActivity';
    assert.equal(
        stoppedIn(
            line('wm_pause_activity', ours) + line('wm_stop_activity', ours)
        ),
        true
    );
    assert.equal(
        stoppedIn(
            line('wm_pause_activity', ours) +
                line('wm_stop_activity', 'com.android.chrome/.Main')
        ),
        false
    );
});

test('the page is ready when Android says so, never before', () => {
    const line = (time) =>
        `12-23 20:55:01.123  1500  1530 I ActivityTaskManager: Fully drawn aurora.app/fr.aurora.telephone.ui.MainActivity: ${time}`;
    assert.equal(drawnOf(line('+853ms')), 853);
    assert.equal(drawnOf(line('+1s53ms')), 1053);
    assert.equal(
        drawnOf(
            'I ActivityTaskManager: Displayed aurora.app/fr.aurora.telephone.ui.MainActivity: +441ms'
        ),
        null
    );
    assert.equal(
        drawnOf(
            'I ActivityTaskManager: Fully drawn com.android.chrome/.Main: +300ms'
        ),
        null
    );
});

test('the pictures and the memory, as Android tells them', () => {
    const pictures =
        'Total frames rendered: 412\nJanky frames: 9 (2.18%)\nJanky frames (legacy): 31 (7.52%)\n90th percentile: 12ms\n99th percentile: 48ms\n';
    assert.deepEqual(
        androidPicturesOf(
            `${pictures}\nPipeline=Skia (Vulkan)\n\nMemory policy:\n`
        ),
        { drawn: 412, late: 9, slowest: 48, pipeline: 'Skia (Vulkan)' }
    );
    // A phone that does not tell what draws: « not told », never a guess.
    assert.equal(androidPicturesOf(pictures).pipeline, null);
    const memory = (chip) =>
        `         Java Heap:     9216                          21000\n${chip}\n           TOTAL PSS:   100218            TOTAL RSS:   304656      TOTAL SWAP (KB):        0`;
    assert.deepEqual(
        memoryOf(
            memory(
                '          Graphics:    20480                          20480'
            )
        ),
        { total: 98, chip: 20 }
    );
    assert.deepEqual(
        memoryOf(
            memory('        GL mtrack    10240    10240        0        0')
        ),
        { total: 98, chip: 10 }
    );
    // A phone that does not tell the chip's part: « not told », which is not zero.
    assert.deepEqual(memoryOf(memory('')), { total: 98, chip: null });
});

test('the keyboard, and what touches the phone, as Android tells them', () => {
    // Either word is enough, and « not shown » is never read as « shown ».
    const said = (window, service) =>
        `    isOnScreen=true isVisible=${window}\n  mInputShown=${service} mImeHiddenByDisplayPolicy=false\n`;
    assert.deepEqual(keyboardOf(said(true, false)), {
        window: true,
        service: false,
    });
    assert.deepEqual(keyboardOf(said(false, true)), {
        window: false,
        service: true,
    });
    assert.deepEqual(keyboardOf(''), { window: false, service: false });
    assert.deepEqual(
        inputsOf(
            'Event Hub State:\n  BuiltInKeyboardId: -1\n  Devices:\n    -1: Virtual\n      Classes: KEYBOARD | VIRTUAL\n      Path: <virtual>\n    7: a mouse that is not\n      Classes: CURSOR | EXTERNAL (0x00000088)\n      Path: /dev/input/event9\n'
        ),
        [
            'Virtual (KEYBOARD | VIRTUAL)',
            'a mouse that is not (CURSOR | EXTERNAL (0x00000088))',
        ]
    );
});

test('a label is touched in its middle, in one language or the other, never a hidden one', () => {
    const node = (text, bounds, more = '') =>
        `<node index="0" text="${text}" class="android.view.View" content-desc="" ${more} bounds="${bounds}" />`;
    const xml = `<hierarchy>${node('Débogage depuis un PC', '[0,0][0,0]')}${node('Débogage depuis un PC', '[40,900][700,960]')}${node('Débogage depuis un PC', '[900,900][1040,980]', 'checkable="true" checked="false"')}</hierarchy>`;
    const labels = ['Debugging from a PC', 'Débogage depuis un PC'];
    assert.deepEqual(placeOf(xml, labels), { x: 370, y: 930 });
    assert.deepEqual(placeOf(xml, labels, 'checkable="true"'), {
        x: 970,
        y: 940,
    });
    assert.equal(placeOf(xml, ['Débogage']), null);
    // A line of Settings says its count after its name.
    assert.deepEqual(placeOf(xml, ['Débogage'], '', true), { x: 370, y: 930 });
    assert.equal(placeOf(xml, ['Débog'], '', true), null);
});

test('a switch is found by the line of its label, whatever its own name is', () => {
    const node = (text, bounds, more) =>
        `<node index="0" text="${text}" class="android.view.View" content-desc="" ${more} bounds="${bounds}" />`;
    const line = (top, name, on) =>
        node(
            name,
            `[40,${top}][700,${top + 60}]`,
            'checkable="false" checked="false"'
        ) +
        node(
            '',
            `[900,${top + 30}][1040,${top + 110}]`,
            `checkable="true" checked="${on}"`
        );
    const labels = ['Debugging from a PC', 'Débogage depuis un PC'];
    const xml = `<hierarchy>${line(700, 'Wi-Fi', true)}${line(900, 'Débogage depuis un PC', false)}${line(1100, 'Autre', true)}</hierarchy>`;
    assert.deepEqual(switchOf(xml, labels, 120), { x: 970, y: 970 });
    assert.deepEqual(switchOf(xml, ['Wi-Fi'], 120), { x: 970, y: 770 });
    // Too far for its line, or a label that is not there: nothing to touch.
    assert.equal(switchOf(xml, labels, 30), null);
    assert.equal(switchOf(xml, ['Absent'], 120), null);
    // Two in reach: its own, not the first one written.
    assert.equal(switchOf(xml, labels, 300).y, 970);
    // The engine that does not say « checkable » says it by the class.
    const byClass = xml
        .replaceAll('checkable="true"', 'checkable="false"')
        .replace(
            /class="android.view.View"(?= content-desc="" checkable="false" checked="false" bounds="\[900,930\])/,
            'class="android.widget.Switch"'
        );
    assert.deepEqual(switchOf(byClass, labels, 120), { x: 970, y: 970 });
    assert.equal(
        switchOf(
            xml.replaceAll('checkable="true"', 'checkable="false"'),
            labels,
            120
        ),
        null
    );
    assert.deepEqual(
        alikeOf(
            line(900, 'Débogage depuis un PC, éteint', false) +
                node('Autre', '[0,0][9,9]', 'checkable="false"'),
            labels
        ),
        [
            'android.view.View ; Débogage depuis un PC, éteint ;  ; false ; false ; [40,900][700,960]',
            'android.view.View ;  ;  ; true ; false ; [900,930][1040,1010]',
        ]
    );
});

test('the middle, the smallest, the greatest; nothing out of a value not read', () => {
    assert.deepEqual(spread([900, 700, 800]), {
        median: 800,
        from: 700,
        to: 900,
    });
    assert.deepEqual(spread([10, 40, 20, 30]), {
        median: 25,
        from: 10,
        to: 40,
    });
    assert.throws(() => spread([700, NaN]), /Not every value was read/);
    assert.throws(() => spread([]), /Not every value was read/);
    // Two returns Android gave no time for (Android 17, 1 Jan 2027): the three others are kept, and the two are counted.
    const back = [NaN, NaN, 668, 250, 488];
    assert.deepEqual(toldOf(back, 3), {
        median: 488,
        from: 250,
        to: 668,
        chacune: back,
        sansTemps: 2,
    });
    assert.throws(
        () => toldOf(back, 4),
        /told 3 times, 4 are needed: \[null,null,668,250,488\]/
    );
});

test('a late picture is counted at the phone’s own rhythm', () => {
    const at = (rhythm, ...late) => [...Array(20).fill(rhythm), ...late];
    assert.deepEqual(picturesOf(at(16.7)), {
        drawn: 20,
        rhythm: 16.7,
        late: 0,
        missed: 0,
        longest: 16.7,
    });
    assert.deepEqual(picturesOf(at(16.7, 33.4, 300)), {
        drawn: 22,
        rhythm: 16.7,
        late: 2,
        missed: 18,
        longest: 300,
    });
    // 16.7 ms is late on a screen of 120 pictures a second.
    assert.deepEqual(picturesOf(at(8.3, 16.7)), {
        drawn: 21,
        rhythm: 8.3,
        late: 1,
        missed: 1,
        longest: 16.7,
    });
});

test('the thumb goes up the middle of the screen, as many times as asked', () => {
    assert.equal(
        flicksOf(1080, 2340, 14),
        'n=0; while [ $n -lt 14 ]; do input swipe 540 1685 540 632 250; sleep 0.3; n=$((n+1)); done'
    );
});

test('a flick heard as a touch opens nothing while the pictures are timed, and is counted', (t) => {
    const page = new EventTarget();
    const box = { scrollTop: 2400, scrollTo: () => undefined };
    const stands = {
        window: {},
        document: { querySelector: () => box, querySelectorAll: () => [] },
        requestAnimationFrame: () => 0,
        addEventListener: page.addEventListener.bind(page),
        removeEventListener: page.removeEventListener.bind(page),
    };
    Object.assign(globalThis, stands);
    t.after(() =>
        Object.keys(stands).forEach((name) => delete globalThis[name])
    );
    let opened = 0;
    const touch = () =>
        page.dispatchEvent(new Event('click', { cancelable: true }));
    watchPictures('app-grid-list');
    page.addEventListener('click', () => opened++);
    assert.equal(touch(), false);
    assert.equal(opened, 0);
    assert.deepEqual(readPictures(), {
        gaps: [],
        top: 2400,
        title: 0,
        touches: 1,
    });
    // Timed no more, a touch is the app's again.
    assert.equal(touch(), true);
    assert.equal(opened, 1);
});

test('the parts are played in the order they are asked, each once the one before is over', async () => {
    const played = [];
    const play = (name) => async () => {
        played.push(`${name} begins`);
        await new Promise((done) => setTimeout(done, 5));
        played.push(`${name} ends`);
    };
    const plays = {
        films: play('films'),
        openings: play('openings'),
        chrome: play('chrome'),
    };
    await playAll(['openings', 'films'], plays);
    assert.deepEqual(played, [
        'openings begins',
        'openings ends',
        'films begins',
        'films ends',
    ]);
});

test('a door is found by its whole name, and only when it is open', () => {
    const line = (name) =>
        `0000000000000000: 00000002 00000000 00010000 0001 01 21534 @${name}\n`;
    const sockets =
        line('chrome_devtools_remote') +
        line('webview_devtools_remote_5186') +
        line('jdwp-control');
    assert.equal(
        doorOf(sockets, 'webview_devtools_remote_\\d+'),
        'webview_devtools_remote_5186'
    );
    assert.equal(
        doorOf(sockets, 'chrome_devtools_remote'),
        'chrome_devtools_remote'
    );
    for (const other of [
        'another_chrome_devtools_remote',
        'chrome_devtools_remote_2',
    ])
        assert.equal(doorOf(line(other), 'chrome_devtools_remote'), null);
});

test('when Android was asked, where its page begins, how its code is kept', () => {
    const line = (time, what) =>
        `         ${time}  1500  1530 I ActivityTaskManager: ${what}\n`;
    const started =
        'START u0 {flg=0x10000000 cmp=aurora.app/fr.aurora.telephone.ui.MainActivity} with LAUNCH_MULTIPLE';
    assert.equal(
        askedOf(
            line(
                '1798775000.100',
                started.replace('aurora.app', 'com.android.chrome')
            ) + line('1798775001.250', started)
        ),
        1798775001250
    );
    assert.equal(
        askedOf(
            line(
                '1798775001.250',
                'Displayed aurora.app/fr.aurora.telephone.ui.MainActivity: +441ms'
            )
        ),
        null
    );
    const xml =
        '<node class="android.widget.FrameLayout" bounds="[0,0][1080,2340]"><node class="android.webkit.WebView" text="Aurora" bounds="[0,96][1080,2340]">';
    assert.deepEqual(cornerOf(xml), { x: 0, y: 96 });
    assert.equal(cornerOf(xml.replace('webkit.WebView', 'view.View')), null);
    assert.equal(
        preparedOf(
            '  [aurora.app]\n    path: /data/app/base.apk\n      arm64: [status=speed-profile] [reason=install-dm]'
        ),
        'speed-profile'
    );
    assert.equal(preparedOf(''), 'pas dit');
});

test('the work between two readings of the page’s counters, in ms', () => {
    const read = (...values) =>
        [
            'ScriptDuration',
            'RecalcStyleDuration',
            'LayoutDuration',
            'TaskDuration',
        ].map((name, at) => ({ name, value: values[at] }));
    assert.deepEqual(workOf(read(1, 2, 3, 4), read(1.25, 2.1, 3.05, 4.5)), {
        code: 250,
        style: 100,
        place: 50,
        all: 500,
    });
    // A counter that is not there is not zero.
    assert.ok(Number.isNaN(workOf(read(1, 2, 3, 4), []).code));
});

test('the speed of the processor is the same loop timed five times', () => {
    const each = readSpeed();
    assert.equal(each.length, 5);
    assert.ok(
        each.every((time) => time > 1 && time < 5000),
        String(each)
    );
});

test('the page gives its posters itself, each title its own, the app none the wiser', (t) => {
    const shown = new WeakMap();
    class Picture {
        decoding = 'auto';
        get src() {
            return shown.get(this) ?? '';
        }
        set src(address) {
            shown.set(this, address);
        }
        getAttribute(name) {
            return name === 'src' ? shown.get(this) : name;
        }
    }
    Object.assign(globalThis, {
        HTMLImageElement: Picture,
        window: globalThis,
    });
    t.after(() =>
        ['HTMLImageElement', 'window', 'syntheticPosters'].forEach(
            (name) => delete globalThis[name]
        )
    );
    keepPosters('http://synthetic.invalid', btoa('a picture'), 'async');
    const [first, second, other] = [
        'http://synthetic.invalid/poster/1.jpg',
        'http://synthetic.invalid/poster/2.jpg',
        '/assets/logo.svg',
    ].map((src) => Object.assign(new Picture(), { src }));
    assert.match(shown.get(first), /^blob:/);
    assert.notEqual(shown.get(first), shown.get(second));
    assert.deepEqual(
        [first.src, first.getAttribute('src'), first.getAttribute('alt')],
        [
            'http://synthetic.invalid/poster/1.jpg',
            'http://synthetic.invalid/poster/1.jpg',
            'alt',
        ]
    );
    assert.deepEqual(
        [shown.get(other), other.src, other.getAttribute('src')],
        ['/assets/logo.svg', '/assets/logo.svg', '/assets/logo.svg']
    );
    assert.deepEqual(
        [first.decoding, other.decoding, window.syntheticPosters.given],
        ['async', 'auto', 2]
    );
    // A card used again for something else forgets its poster.
    first.src = '/assets/logo.svg';
    assert.equal(first.src, '/assets/logo.svg');
});

test('the synthetic provider has as many titles as a real one, each in its category', () => {
    const ask = (said) =>
        answerOf(
            new URLSearchParams(said),
            'http://synthetic.invalid',
            () => 'signed in'
        );
    assert.equal(ask('action=get_account_info'), 'signed in');
    assert.deepEqual(ask('action=get_simple_data_table&stream_id=1'), {
        epg_listings: [],
    });
    // A programme on air, without which no red dot beats; its two hours say the same.
    const [programme] = ask('action=get_short_epg&stream_id=7').epg_listings;
    const now = Date.now() / 1000;
    assert.ok(
        Number(programme.start_timestamp) < now &&
            now < Number(programme.stop_timestamp)
    );
    assert.equal(
        Date.parse(`${programme.end.replace(' ', 'T')}Z`) / 1000,
        Number(programme.stop_timestamp)
    );
    assert.equal(atob(programme.title), 'Synthetic programme');
    for (const [kind, list, count, id] of [
        ['vod', 'get_vod_streams', 142, 'stream_id'],
        ['live', 'get_live_streams', 369, 'stream_id'],
        ['series', 'get_series', 97, 'series_id'],
    ]) {
        const categories = ask(`action=get_${kind}_categories`).map(
            ({ category_id }) => category_id
        );
        const titles = ask(`action=${list}`);
        assert.deepEqual(
            [
                new Set(categories).size,
                new Set(titles.map((title) => title[id])).size,
            ],
            [count, 4000]
        );
        assert.ok(
            titles.every(({ category_id }) => categories.includes(category_id))
        );
        // The app reads a category by its number, as a real provider's.
        assert.ok(
            categories.every(
                (category) => String(Number(category)) === category
            ),
            categories[0]
        );
        const one = ask(`action=${list}&category_id=${categories[1]}`);
        assert.ok(
            one.length > 1 &&
                one.length < 60 &&
                one.every(({ category_id }) => category_id === categories[1])
        );
    }
    const film = ask('action=get_vod_streams')[7];
    assert.deepEqual(
        ask(`action=get_vod_info&vod_id=${film.stream_id}`).movie_data,
        film
    );
    // The sheet of the series that was asked, its seasons full, no episode under the number of another.
    const series = ask('action=get_series')[7];
    const { info, seasons, episodes } = ask(
        `action=get_series_info&series_id=${series.series_id}`
    );
    assert.equal(info.name, series.name);
    assert.deepEqual(
        seasons.map(({ season_number, episode_count }) => [
            String(season_number),
            episode_count,
        ]),
        Object.entries(episodes).map(([season, all]) => [season, all.length])
    );
    assert.equal(
        new Set(
            Object.values(episodes).flatMap((all) => all.map(({ id }) => id))
        ).size,
        20
    );
});

test('each gesture of the round says what to touch and what must come of it', () => {
    assert.equal(new Set(ROUND.map(({ name }) => name)).size, ROUND.length);
    for (const { name, touch, seen, gone } of [...ROUND, CHANNEL])
        assert.ok(touch && !seen !== !gone, name);
    // The same word twice would bring nothing new the second time.
    for (const { types = [] } of ROUND)
        assert.equal(new Set(types).size, types.length);
    // Before its last letter a word finds nothing: two letters find only the titles that begin with them. Whole, it finds some.
    const titles = [
        'get_vod_streams',
        'get_live_streams',
        'get_series',
    ].flatMap((list) =>
        answerOf(new URLSearchParams(`action=${list}`), '').map(({ name }) =>
            name.toLowerCase()
        )
    );
    for (const word of ROUND.flatMap(({ types = [] }) => types)) {
        assert.equal(word.length, 3, word);
        assert.ok(
            !titles.some((title) => title.startsWith(word.slice(0, 2))) &&
                titles.some((title) => title.includes(` ${word}`)),
            word
        );
    }
    // Each effect is taken off by rules the page's own cannot win over.
    for (const rules of [...Object.values(WITHOUT), WITHOUT_BEATS])
        assert.ok(rules.split(';').every((rule) => /!important/.test(rule)));
});
