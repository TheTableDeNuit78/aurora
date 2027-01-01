/** The monthly session on Google's A55 (APK-MOBILE.md, 3.34), in one command, in parts played in the order they are asked
 * (the one below when none is): the clock cuts the session short, so what matters most is asked first.
 * films: Films scrolled three times as it is, and once without each of its effects (4.75, 3.21);
 * inside: three openings as the page saw them; openings: ten from nothing, five back to an app still there;
 * compiled: the same once Android has prepared all the app's code (4.42);
 * decoding: the first scroll of five openings, the posters decoded beside the drawing or not;
 * screens: every screen opened by the finger, two rounds, and what held the page meanwhile (3.18);
 * live: the channels scrolled, with and without their red dots that beat (4.75), then one opened;
 * cards, chrome: the same cards in the app and in Chrome; options: where Android keeps its line about developers it does not know.
 * A measure, not a test: it says every figure as soon as it has it, and what could not be read.
 * Rehearsed whole on a test emulator, the app just installed and never opened with an account of ours:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tools/measure-a55-session.mjs emulator-5554 [openings] [films,live,…]
 * One part missed is played again alone. SHOTS=/some/folder : the screen of each part that fails is kept there.
 * WITH_ACCOUNT=1 : no opening on an app left empty, when those are known already.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
    alikeOf,
    androidPicturesOf,
    attach,
    buildCards,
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
    dress,
    keepPosters,
    placeToTouch,
    preparedOf,
    readOpening,
    readSpeed,
    readTouch,
    readyToType,
    ROUND,
    watchTouch,
    WITHOUT,
    WITHOUT_BEATS,
    workOf,
} from './a55-gestures.mjs';

const serial = process.argv[2];
const openings = Number(process.argv[3] ?? 10);
const PARTS = [
    'films',
    'inside',
    'openings',
    'compiled',
    'decoding',
    'screens',
    'live',
    'cards',
    'options',
    'chrome',
];
const asked = process.argv[4]?.split(',') ?? PARTS;
assert.ok(
    asked.every((name) => PARTS.includes(name)),
    `The parts: ${PARTS}`
);
assert.ok(
    serial && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass a serial.'
);
const ADB = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const adb = (...args) =>
    execFileSync(ADB, ['-s', serial, ...args], {
        encoding: 'utf8',
        timeout: 90000,
        maxBuffer: 1 << 26,
    }).trim();
// Never the phone of someone, plugged in here: a test emulator, or the A55 lent by Google, at the end of its tunnel.
const model = adb('shell', 'getprop', 'ro.product.model');
const simulated = serial.startsWith('emulator-');
assert.ok(
    simulated ||
        (/^(localhost|127\.0\.0\.1):\d+$/.test(serial) && model === 'SM-A5560'),
    `Not a phone for tests: ${model}`
);

const APP = 'aurora.app';
const CHROME = 'com.android.chrome';
const SITE = 'http://synthetic.invalid';
const ACCOUNT = 'synthetic-session';
const CARDS = 300;
const FLICKS = 14;
const ROUNDS = 2;
const HELD = 300;
const begun = Date.now();
/** Google takes its phone back after 15 min: nothing goes on after 12 (or MINUTES), and no part begins in the last one and a half.
 * A part cut short keeps its figures: each is said as soon as it is read. */
const LAST = Number(process.env.MINUTES ?? 12);
assert.ok(
    LAST > 3 && LAST <= 12,
    `MINUTES: from 4 to 12, not ${process.env.MINUTES}`
);
const late = (minutes) => !simulated && Date.now() - begun > minutes * 60000;
setInterval(() => {
    if (!late(LAST)) return;
    say('la séance', `ARRÊTÉE à ${LAST} min`);
    process.exit(1);
}, 1000).unref();
const say = (what, value) =>
    console.log(
        `SEEN ${what} : ${typeof value === 'string' ? value : JSON.stringify(value)}`
    );
/** What is in front, and its picture: a finger that moves nothing is explained by one of the two. */
function shown(name) {
    const line = (what, word) =>
        adb('shell', 'dumpsys', ...what)
            .split('\n')
            .find((said) => said.includes(word))
            ?.trim() ?? '?';
    say(
        `${name}, devant`,
        `${line(['window'], 'mCurrentFocus')} ; ${line(['activity', 'activities'], 'topResumedActivity')}`
    );
    say(`${name}, lu à l’écran`, texts().join(' | ').slice(0, 500));
    photo(name);
}
/** Its picture alone. Android reads a whole screen only once it is still, and each reading waits for it. */
function photo(name) {
    if (!process.env.SHOTS) return;
    const picture = execFileSync(
        ADB,
        ['-s', serial, 'exec-out', 'screencap', '-p'],
        { timeout: 30000, maxBuffer: 1 << 26 }
    );
    writeFileSync(
        join(
            process.env.SHOTS,
            `96 ${name.replace(/[^\p{L}\p{N} ]/gu, ' ')}.png`
        ),
        picture
    );
}
/** One part that fails must not hide the others: on that phone, each minute counts. */
async function part(name, does) {
    const from = Date.now();
    if (late(LAST - 1.5)) {
        process.exitCode = 1;
        return say(name, 'PAS JOUÉE, plus le temps');
    }
    try {
        await does();
        say(`${name}, durée`, `${Math.round((Date.now() - from) / 1000)} s`);
    } catch (error) {
        process.exitCode = 1;
        say(
            name,
            `RATÉ, ${String(error.stderr || error.message)
                .trim()
                .replace(/\s*\n\s*/g, ' | ')
                .slice(0, 600)}`
        );
        try {
            shown(name);
        } catch {
            // The phone answers no more: the next part says it.
        }
    }
}
async function until(read, message, seconds = 30) {
    for (
        const end = Date.now() + seconds * 1000;
        Date.now() < end;
        await delay(300)
    ) {
        const value = await read();
        if (value) return value;
    }
    return assert.fail(message);
}
const start = () =>
    adb(
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        `${APP}/fr.aurora.telephone.ui.MainActivity`
    );
const drawn = () =>
    until(
        () => drawnOf(adb('logcat', '-d', '-s', 'ActivityTaskManager:I')),
        'The page never said it was ready.',
        60
    );
const home = () => adb('shell', 'input', 'keyevent', '3');
const [wide, high] = /(\d+)x(\d+)/
    .exec(adb('shell', 'wm', 'size').split('\n').pop())
    .slice(1)
    .map(Number);

// ------------------------------------------------------- the debugging door
const forwarded = [];
const socketOf = (name) => doorOf(adb('shell', 'cat', '/proc/net/unix'), name);
async function door(name, wanted) {
    const socket = await until(
        () => socketOf(name),
        `No door « ${name} » is open.`,
        20
    );
    const port = adb('forward', 'tcp:0', `localabstract:${socket}`);
    forwarded.push(port);
    return attach(port, wanted);
}
/** The A55 lent by Google says it has a mouse, and Aurora then draws its PC screens there (1 Jan 2027). Asked by the door, the page
 * takes itself for a phone as long as the door is held, its next pages too; the finger stays Android's. */
let told = false;
async function asPhone(page) {
    const is = () =>
        page.run(
            () => matchMedia('(hover: none) and (pointer: coarse)').matches
        );
    if (await is()) return page;
    await page.send('Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: 5,
    });
    await until(is, 'The page does not take itself for a phone.', 5);
    if (!told)
        say(
            'la mise en forme du téléphone',
            'demandée à la page : ce téléphone se dit avec une souris'
        );
    told = true;
    return page;
}
/** The app's own page, drawn as on a phone. */
const appDoor = async () => asPhone(await door(ownDoor()));
const words = ['en', 'fr'].map((language) =>
    JSON.parse(
        readFileSync(
            new URL(
                `../../apps/web/src/assets/i18n/${language}.json`,
                import.meta.url
            ),
            'utf8'
        )
    )
);
const labels = (path) =>
    words.map((said) => path.split('.').reduce((at, key) => at[key], said));
const XML = '/data/local/tmp/a55-session.xml';
const screen = () =>
    adb(
        'shell',
        `rm -f ${XML}; uiautomator dump ${XML} >/dev/null 2>&1; cat ${XML} 2>/dev/null; true`
    );
const texts = () => [
    ...new Set(
        [...screen().matchAll(/(?:text|content-desc)="([^"]+)"/g)].map(
            ([, text]) => text
        )
    ),
];
const keyboardSaid = () =>
    keyboardOf(
        adb(
            'shell',
            'dumpsys window InputMethod | grep isVisible=; dumpsys input_method | grep mInputShown=; true'
        )
    );
/** Which of Android's two words tell: one that says « shown » before anything is opened tells nothing. */
let telling = [];
const keyboardUp = () => {
    const said = keyboardSaid();
    return telling.some((word) => said[word]);
};
/** Over the page, the keyboard takes the finger: eight sixes were written in the search of Settings (1 Jan 2027). Android's « Back » closes it, and does nothing else. */
async function lowerKeyboard() {
    if (!keyboardUp()) return;
    adb('shell', 'input', 'keyevent', '4');
    await until(() => !keyboardUp(), 'encore là après « Retour »', 3).catch(
        ({ message }) => say('le clavier', message)
    );
    await delay(500);
}
/** Found as a user would, scrolled to if it must be. */
async function find(path, look = placeOf) {
    let xml = '';
    for (let attempt = 0; attempt < 12; attempt++) {
        await lowerKeyboard();
        xml = screen();
        const place = look(xml, labels(path));
        // Behind the bar at the bottom, the bar would be touched.
        if (place && place.y < high * 0.88) return place;
        if (xml && attempt > 2)
            adb(
                'shell',
                'input',
                'swipe',
                // Above where a keyboard begins (57 % down on the A55).
                ...[wide / 2, high * 0.5, wide / 2, high * 0.2, 400].map((at) =>
                    String(Math.round(at))
                )
            );
        await delay(700);
    }
    say(
        'les nœuds qui lui ressemblent',
        alikeOf(xml, labels(path)).join(' | ').slice(0, 1200) ||
            `aucun, sur ${xml.length} signes lus`
    );
    return assert.fail(`« ${labels(path).join(' / ')} » is not on the screen.`);
}
async function touch(path, look) {
    const { x, y } = await find(path, look);
    adb('shell', 'input', 'tap', String(x), String(y));
}
/** The app's own door, never another app's. */
const ownDoor = () => `webview_devtools_remote_${adb('shell', 'pidof', APP)}`;
/** An Android for developers, as the emulators': the engine keeps every app's door open, whatever the app asks. Only the switch tells there. */
const alwaysOpen = adb('shell', 'getprop', 'ro.debuggable') === '1';
/** What the page says of its own switch, 'true' or 'false': Android was seen calling it off while the screen showed it on. */
const switchSaid = (page) =>
    page.run(() =>
        document
            .querySelector('[data-test-id="phone-web-debug"] button')
            ?.getAttribute('aria-checked')
    );
/** The app opened from nothing, its switch « Debugging from a PC » turned on by the finger: that phone is not rooted.
 * Already on, it is left on at the end too. */
async function openDoor() {
    adb('shell', 'am', 'force-stop', APP);
    adb('logcat', '-c');
    start();
    await drawn();
    await delay(2000);
    let page;
    let already = socketOf(ownDoor()) !== null;
    if (!already || alwaysOpen) {
        await touch('WORKSPACE.SHELL.OPEN_SETTINGS');
        await touch('SETTINGS.NAV_PHONE_APP', (xml, names) =>
            placeOf(xml, names, 'class="android.widget.Button"', true)
        );
        const toggle = [
            'SETTINGS.PHONE_APP.WEB_DEBUG',
            (xml, names) => switchOf(xml, names, high * 0.05),
        ];
        await find(...toggle);
        if (alwaysOpen) {
            page = await appDoor();
            already = (await switchSaid(page)) === 'true';
        }
        if (!already) {
            await touch(...toggle);
            // The switch on opens the door; where the door is always open, the page says it.
            const on = async () =>
                alwaysOpen
                    ? (await switchSaid(page)) === 'true'
                    : socketOf(ownDoor()) !== null;
            await until(on, 'The finger did not turn the switch on.', 15);
        }
        if (alwaysOpen)
            say(
                'l’interrupteur allumé, vu par Android',
                alikeOf(screen(), labels(toggle[0])).join(' | ').slice(0, 900)
            );
    }
    return { page: page ?? (await appDoor()), already };
}
/** Turned off again: a door open costs the page something. */
async function closeDoor(page) {
    await go(page, '/workspace/settings/phone-app');
    const is = async (state) => (await switchSaid(page)) === state;
    await until(() => is('true'), 'The switch is not there, or not on.');
    await page.run(
        () =>
            void setTimeout(
                () =>
                    document
                        .querySelector(
                            '[data-test-id="phone-web-debug"] button'
                        )
                        .click(),
                200
            )
    );
    // Its door closed, the page answers no more.
    if (alwaysOpen) await until(() => is('false'), 'The switch is still on.');
    await delay(1500);
    page.close();
    assert.equal(
        alwaysOpen || socketOf(ownDoor()) === null,
        true,
        'The door is still open.'
    );
}
const go = (page, path) =>
    page.run((to) => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, path);

// ------------------------------------------------- the provider, by that door
const now = () => Math.floor(Date.now() / 1000);
const signedIn = () => ({
    user_info: {
        username: 'synthetic',
        password: 'synthetic',
        message: '',
        auth: 1,
        status: 'Active',
        exp_date: String(now() + 86400 * 365),
        is_trial: '0',
        active_cons: '0',
        created_at: String(now() - 86400 * 365),
        max_connections: '1',
        allowed_output_formats: ['m3u8', 'ts'],
    },
    server_info: {
        url: 'synthetic.invalid',
        port: '80',
        https_port: '',
        server_protocol: 'http',
        rtmp_port: '',
        timezone: 'UTC',
        timestamp_now: now(),
        time_now: '2026-01-01 00:00:00',
    },
});
/** What the page asks of the provider is answered here: no server in the phone, nothing on the network. */
async function provide(page, decoding = 'auto') {
    // As big as a real one (342 by 513), and as heavy: flat colours would cost nothing to decode.
    const poster = await page.run(() => {
        const canvas = Object.assign(document.createElement('canvas'), {
            width: 342,
            height: 513,
        });
        const pen = canvas.getContext('2d');
        let written = '';
        for (const grain of [12, 9, 7, 5, 4, 3]) {
            for (let y = 0; y < 513; y += grain)
                for (let x = 0; x < 342; x += grain) {
                    pen.fillStyle = `hsl(${(x + y) % 360} 50% ${25 + ((x * 73 + y * 151) % 31)}%)`;
                    pen.fillRect(x, y, grain, grain);
                }
            written = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
            if (written.length > 48000) break;
        }
        return written;
    });
    say('une affiche d’essai, en Ko', Math.round((poster.length * 3) / 4096));
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(${keepPosters})(...${JSON.stringify([SITE, poster, decoding])})`,
    });
    const asked = { catalogue: 0, posters: 0 };
    page.on('Fetch.requestPaused', ({ requestId, request }) => {
        const { pathname, searchParams } = new URL(request.url);
        const image = pathname.startsWith('/poster/');
        asked[image ? 'posters' : 'catalogue']++;
        const action = searchParams.get('action');
        const body = pathname.endsWith('/provider-targets')
            ? { targetId: 'synthetic' }
            : { action, payload: answerOf(searchParams, SITE, signedIn) };
        const headers = {
            'Content-Type': image ? 'image/jpeg' : 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': image ? 'max-age=31536000' : 'no-store',
        };
        page.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: Object.entries(headers).map(([name, value]) => ({
                name,
                value,
            })),
            body: image
                ? poster
                : Buffer.from(JSON.stringify(body)).toString('base64'),
        }).catch(() => {
            // The page left meanwhile.
        });
    });
    await page.send('Fetch.enable', {
        patterns: ['*/api/provider-targets*', '*/api/xtream*', `${SITE}/*`].map(
            (urlPattern) => ({ urlPattern })
        ),
    });
    return asked;
}
/** As the app's own form keeps an account. */
const keepAccount = (page) =>
    page.run(
        (account) =>
            new Promise((done, failed) => {
                const open = indexedDB.open('iptvnator', 1);
                open.onerror = () => failed(open.error);
                open.onsuccess = () => {
                    const write = open.result.transaction(
                        'playlists',
                        'readwrite'
                    );
                    write.objectStore('playlists').put(account);
                    write.oncomplete = () => done(open.result.close());
                    write.onabort = () => failed(write.error);
                };
            }),
        {
            _id: ACCOUNT,
            title: 'Synthetic account',
            serverUrl: SITE,
            username: 'synthetic',
            password: 'synthetic',
            xtreamContentTypes: ['live', 'movie', 'series'],
            importDate: new Date().toISOString(),
        }
    );
/** Taken back, and what was read with it. */
const forgetAccount = (page) =>
    page.run(async (account) => {
        const change = (name, store, how) =>
            new Promise((done, failed) => {
                const open = indexedDB.open(name);
                open.onerror = () => failed(open.error);
                open.onsuccess = () => {
                    const base = open.result;
                    if (!base.objectStoreNames.contains(store))
                        return done(base.close());
                    const write = base.transaction(store, 'readwrite');
                    how(write.objectStore(store));
                    write.oncomplete = () => done(base.close());
                    write.onabort = () => failed(write.error);
                };
            });
        await change('iptvnator', 'playlists', (store) =>
            store.delete(account)
        );
        await change('aurora-catalog', 'catalogs', (store) => store.clear());
    }, ACCOUNT);

// --------------------------------------------------------------- the scrolls
/** The page's own counters: how long its code, its styles and its layout have worked until now. */
async function counters(page) {
    await page.send('Performance.enable');
    return (await page.send('Performance.getMetrics')).metrics;
}
async function scroll(name, page, pkg, list, hold) {
    await page.run(watchPictures, list, hold);
    await delay(800);
    adb('shell', 'dumpsys', 'gfxinfo', pkg, 'reset');
    const before = await counters(page);
    adb('shell', flicksOf(wide, high, hold ? 3 : FLICKS));
    await delay(1200);
    const work = workOf(before, await counters(page));
    const { gaps, top, title, touches } = await page.run(readPictures);
    const pictures = picturesOf(gaps);
    // Chrome draws outside what Android counts: « 0 drawn, the slowest 4950 ms » said nothing of it.
    const android =
        pkg === CHROME
            ? undefined
            : androidPicturesOf(adb('shell', 'dumpsys', 'gfxinfo', pkg));
    say(name, {
        ...pictures,
        descendu: top,
        titre: title,
        touchers: touches,
        android,
        travail: work,
    });
    // Chromium dates a picture by the screen's beat, ahead of the clock: 300 ms held back were read 250 and 267.
    if (hold)
        assert.ok(
            pictures.longest >= hold / 2,
            `A picture held back ${hold} ms was not seen: ${pictures.longest}`
        );
    else assert.ok(top > 2000, `The finger did not move the list: ${top}`);
}
async function cards(where, page, pkg) {
    assert.equal(await page.run(buildCards, CARDS), CARDS);
    for (let pass = 1; pass <= 3; pass++)
        await scroll(`${where}, les ${CARDS} cartes, ${pass}`, page, pkg);
    await scroll(
        `${where}, une image retenue ${HELD} ms exprès`,
        page,
        pkg,
        undefined,
        HELD
    );
}
/** The app and the processes of its page: `named` is theirs alone, the others are Android's or Chrome's. */
function memory(name, main, named) {
    const held = { total: 0, chip: 0, processes: 0 };
    for (const line of adb('shell', 'ps', '-A', '-o', 'PID,ARGS').split('\n')) {
        const [pid, process_ = ''] = line.trim().split(/\s+/);
        if (process_ !== main && !process_.startsWith(named)) continue;
        const { total, chip } = memoryOf(
            adb('shell', 'dumpsys', 'meminfo', pid)
        );
        held.total += total ?? 0;
        held.chip = chip === null ? held.chip : held.chip + chip;
        held.processes++;
    }
    assert.ok(held.total, `${main} is not running.`);
    say(`${name}, la mémoire en Mo`, held);
}

/** What could slow a phone down without the app: its heat, and what its owner's settings add. */
function stateOf(name) {
    const read = (...what) => adb('shell', ...what).replace(/\s*\n\s*/g, ' | ');
    const heat = adb('shell', 'dumpsys', 'thermalservice');
    say(`${name}, la chaleur`, {
        etat: /Thermal Status: (\d)/.exec(heat)?.[1] ?? 'pas dit',
        peau: /mValue=([\d.]+), mType=3\b/.exec(heat)?.[1] ?? 'pas dite',
        prevue: read('cmd thermalservice headroom 10 2>&1; true').slice(0, 120),
    });
    const settings = {
        secure: [
            'enabled_accessibility_services',
            'high_text_contrast_enabled',
        ],
        global: [
            'animator_duration_scale',
            'transition_animation_scale',
            'low_power',
        ],
        system: ['font_scale', 'peak_refresh_rate', 'min_refresh_rate'],
    };
    say(
        `${name}, les réglages`,
        Object.fromEntries(
            Object.entries(settings).flatMap(([where, names]) =>
                names.map((key) => [key, read('settings', 'get', where, key)])
            )
        )
    );
}

// --------------------------------------------------------------- the session
let page;
/** What the door was before us, and how many times in a row it was refused. */
let already;
let refused = 0;
/** The account is in the app, and the page the provider answers: a page attached anew asks nobody. */
let kept = false;
let served;
/** What a part starts from, whatever was played before it: the app's page behind its door, opened again if it was closed or left,
 * and if the part needs them, the account in the app or the provider answering that page. */
async function prepare({ account = false, provider = false } = {}) {
    const answers = page && (await page.run(() => true).catch(() => false));
    if (!answers) {
        // Refused twice, it is refused for good: the parts that do without it keep their time.
        assert.ok(refused < 2, 'The door was refused twice.');
        refused++;
        const opened = await openDoor();
        page = opened.page;
        already ??= opened.already;
        refused = 0;
    }
    if (provider ? served !== page : account && !kept) await enter();
}
/** The app as its owner has it: an account, and no door. Without any door to put one in, an opening on nothing is still worth its figure. */
async function shut() {
    if (page || (!kept && refused < 2)) {
        await prepare({ account: true });
        await closeDoor(page);
        page = undefined;
    }
    say('les ouvertures, avec le compte d’essai', kept);
    assert.ok(
        kept || !process.env.WITH_ACCOUNT,
        'No account in the app, and WITH_ACCOUNT asks for one.'
    );
}
/** The synthetic account in the app, and Films ready in front. */
async function enter(decoding) {
    const requests = await provide(page, decoding);
    served = page;
    kept = true;
    await keepAccount(page);
    const origin = await page.run(() => location.origin);
    await page.send('Page.navigate', {
        url: `${origin}/workspace/xtreams/${ACCOUNT}/vod`,
    });
    const ready = () =>
        page
            .run(
                () =>
                    !document.querySelector(
                        '.aurora-loading, .aurora-loading-placeholder'
                    ) &&
                    document.querySelectorAll(
                        'app-grid-list .grid-list__grid > mat-card'
                    ).length
            )
            .catch(() => 0);
    // The loading screen of a new account comes over its first cards: they must have stayed.
    let since = 0;
    const stays = async () => {
        since = (await ready()) ? since || Date.now() : 0;
        return since > 0 && Date.now() - since >= 2500;
    };
    await until(stays, 'Films never kept its cards.', 90);
    return requests;
}
/** The app's page from its beginning: nothing that was open there is left. */
async function readAnew() {
    const origin = await page.run(() => location.origin);
    await page.send('Page.navigate', { url: `${origin}/` });
    await until(
        () =>
            page
                .run(
                    () =>
                        !!window.AuroraPhone &&
                        !document.getElementById('initial-splash')
                )
                .catch(() => false),
        'Aurora does not come back.',
        60
    );
}
/** The phone's own speed, beside the PC's slowed down: cold, then once the screens have warmed it up. */
async function speed(when) {
    const each = await page.run(readSpeed);
    say(`la vitesse du processeur, ${when}, en ms`, {
        best: Math.min(...each),
        chacune: each,
    });
}
/** One thing touched by Android's own finger, or one word put in the field whole, as a keyboard's suggestion is (that phone's own writes
 * Chinese), timed by the page from the moment it felt it. */
async function touched(corner, { touch: what, types, ...effect }, round = 1) {
    const found = await until(
        () => page.run(types ? readyToType : placeToTouch, what),
        `Nothing to touch: ${what}`,
        12
    );
    const word = types?.[(round - 1) % types.length];
    await page.run(watchTouch, { ...effect, types: word });
    const before = await counters(page);
    const { x, y, scale } = found;
    if (word) await page.send('Input.insertText', { text: word });
    else
        adb(
            'shell',
            'input',
            'tap',
            ...[corner.x + x * scale, corner.y + y * scale].map((at) =>
                String(Math.round(at))
            )
        );
    const read = await page.run(readTouch, !!effect.rests);
    const work = workOf(before, await counters(page));
    assert.ok(
        read.effect !== null,
        `The finger brought nothing: ${JSON.stringify(read)}`
    );
    return { ...read, work };
}
/** Closed by Android, then opened from nothing; the time until the page says it is ready. */
async function openFromNothing() {
    adb('shell', 'am', 'force-stop', APP);
    adb('logcat', '-c');
    await delay(1000);
    const launched = launchOf(start());
    return { ...launched, ready: await drawn() };
}
/** The same, its page taken back behind the door: nothing of what was played before is left in it. */
async function openAgain() {
    page.close();
    await openFromNothing();
    await delay(1500);
    page = await appDoor();
}
const clock = () => adb('shell', "date '+%m-%d %H:%M:%S.000'");
/** Left for the home screen, and stopped. Android tells no time for an app called back before its windows are gone. */
async function leave(atLeast) {
    const since = clock();
    home();
    const stopped = () =>
        stoppedIn(
            adb('logcat', '-d', '-b', 'events', '-v', 'time', '-T', since)
        );
    const [seen] = await Promise.all([
        until(stopped, 'The app is not stopped.', 5).catch(() => false),
        delay(atLeast),
    ]);
    if (!seen) say('l’app quittée', 'pas dite arrêtée après 5 s');
}
async function openMany(name, times) {
    const seen = { first: [], ready: [] };
    // Android did something else than asked: said beside the figures, never a reason to lose them.
    const other = [];
    // One more, not counted: the first after a change of page prepares its code.
    for (let opening = 0; opening <= times; opening++) {
        const { state, first, ready } = await openFromNothing();
        if (state !== 'COLD') other.push(`ouverture ${opening} : ${state}`);
        if (opening) {
            seen.first.push(first);
            seen.ready.push(ready);
        }
        await delay(2500);
        await leave(1000);
    }
    for (const [what, goal, values] of [
        ['la 1re image', 500, seen.first],
        ['l’Accueil prêt', 2500, seen.ready],
    ])
        say(
            `${what}${name}, en ms (but : ${goal})`,
            toldOf(values, Math.min(3, times))
        );
    if (other.length) say(`pas comme demandé${name}`, other);
}
try {
    adb('shell', 'input', 'keyevent', '224');
    adb('shell', 'wm', 'dismiss-keyguard');
    const version = (pkg) =>
        /versionName=(\S+)/.exec(
            adb('shell', 'dumpsys', 'package', pkg)
        )?.[1] ?? 'absent';
    say('le téléphone', {
        model,
        android: adb('shell', 'getprop', 'ro.build.version.release'),
        oneui: adb('shell', 'getprop', 'ro.build.version.oneui'),
        fabricant: adb('shell', 'getprop', 'ro.vendor.api_level'),
        app: version(APP),
        moteur: version('com.google.android.webview'),
        chrome: version(CHROME),
        ecran: `${wide}x${high}`,
    });

    stateOf('au début');
    say('ce qui le touche', inputsOf(adb('shell', 'dumpsys', 'input')));
    const closed = keyboardSaid();
    telling = Object.keys(closed).filter((word) => !closed[word]);
    say('le clavier, rien d’ouvert', closed);
    if (asked.some((name) => !['chrome', 'options'].includes(name)))
        await part('la prise de débogage', async () => {
            await prepare();
            say('la prise de débogage, déjà ouverte', already);
            await delay(1000);
            await speed('au début');
        });
    const plays = {};
    plays.films = () =>
        part('Films dans l’app', async () => {
            await prepare();
            // Played after another part, it starts from a new opening too: what the chip has prepared is lost, and the provider answers once.
            if (served) await openAgain();
            const requests = await enter();
            const list = 'app-grid-list';
            const asItIs = (pass) =>
                scroll(`Films dans l’app, ${pass}`, page, APP, list);
            // An app's page keeps nothing of what the graphics chip prepared at the last opening: the first scroll is never counted with the others.
            await asItIs('le premier après une ouverture');
            // As it is, then without one of its effects, and again: the phone that warms up weighs on both.
            for (const [pass, [without, rules]] of Object.entries(
                WITHOUT
            ).entries()) {
                await asItIs(pass + 1);
                await page.run(dress, rules);
                await delay(500);
                await scroll(`Films dans l’app, ${without}`, page, APP, list);
                await page.run(dress, '');
                await delay(500);
            }
            await asItIs(Object.keys(WITHOUT).length + 1);
            requests.given = await page.run(
                () => window.syntheticPosters.given
            );
            assert.ok(
                requests.given > 60,
                `The page gave only ${requests.given} posters`
            );
            say('demandé au faux fournisseur', requests);
            memory(
                'l’app après Films',
                APP,
                'com.google.android.webview:sandboxed_process'
            );
        });
    plays.live = () =>
        part('le Direct dans l’app', async () => {
            await prepare({ provider: true });
            const corner = await until(
                () => cornerOf(screen()),
                'Android does not say where the page is.'
            );
            await page.run(() =>
                document
                    .querySelector('[data-test-id="bottom-tab-live"]')
                    .click()
            );
            const beats = () =>
                page.run(
                    () =>
                        document
                            .getAnimations()
                            .filter(
                                ({ animationName, playState }) =>
                                    playState === 'running' &&
                                    animationName?.includes(
                                        'channel-tile-pulse'
                                    )
                            ).length
                );
            await until(beats, 'No red dot beats beside a programme.', 20);
            const pass = async (name) => {
                await scroll(
                    `Le Direct dans l’app, ${name}`,
                    page,
                    APP,
                    'app-grid-list#live-channel-tiles'
                );
                // The cards that have just come still beat.
                return beats();
            };
            await pass('le premier après une ouverture');
            const dots = [await pass(1)];
            await page.run(dress, WITHOUT_BEATS);
            await delay(500);
            dots.push(await pass('sans les points qui battent'));
            await page.run(dress, '');
            await delay(500);
            dots.push(await pass(2));
            say('les points qui battent, à chaque passage', dots);
            // Once, and last: its first time prepares the player, whose small window then stays on every page, until the app is read anew.
            try {
                say('une chaîne, 1', await touched(corner, CHANNEL));
            } finally {
                if (simulated) photo('vu une chaîne');
                await readAnew();
            }
            assert.ok(
                dots[0] && !dots[1] && dots[2],
                `The dots did not beat as asked: ${dots}`
            );
        });
    plays.screens = () =>
        part('les écrans', async () => {
            await prepare({ provider: true });
            const corner = await until(
                () => cornerOf(screen()),
                'Android does not say where the page is.'
            );
            await page.run(() =>
                document
                    .querySelector('[data-test-id="bottom-tab-home"]')
                    .click()
            );
            await delay(2000);
            const times = {};
            const missed = [];
            for (let round = 1; round <= ROUNDS; round++)
                for (const gesture of ROUND) {
                    try {
                        const read = await touched(corner, gesture, round);
                        (times[gesture.name] ??= []).push(
                            read.rest ?? read.effect
                        );
                        say(`${gesture.name}, ${round}`, read);
                        // Rehearsed, each screen is looked at once: the finger may have opened another.
                        if (simulated && round === 1)
                            photo(
                                `vu ${ROUND.indexOf(gesture) + 1} ${gesture.name}`
                            );
                    } catch (error) {
                        missed.push(
                            `${gesture.name}, ${round} : ${error.message}`
                        );
                        if (/the page is gone/.test(error.message)) throw error;
                        shown(`${gesture.name} ${round}`);
                    }
                    // The search opens the keyboard, which would hide the bar at the bottom.
                    await page.run(() => document.activeElement?.blur());
                    await delay(400);
                    await until(() => !keyboardUp(), '', 3).catch(
                        lowerKeyboard
                    );
                }
            say('du doigt à l’image, en ms, chaque tour', times);
            await speed('après les écrans');
            // Held back on purpose: a slow touch that these times would not see makes them all worthless.
            await page.run((hold) => {
                const wait = () => {
                    for (
                        const end = performance.now() + hold;
                        performance.now() < end;
                    );
                };
                addEventListener('click', wait, { capture: true, once: true });
            }, HELD);
            const slow = await touched(corner, ROUND[0]);
            say(`Films, un toucher retenu ${HELD} ms exprès`, slow);
            assert.ok(
                Math.min(slow.effect, slow.picture, slow.longest) >= HELD,
                `A touch held back ${HELD} ms was not seen: ${JSON.stringify(slow)}`
            );
            assert.equal(missed.length, 0, missed.join(' | '));
        });
    plays.inside = () =>
        part('l’ouverture vue de l’intérieur', async () => {
            await prepare({ account: true });
            for (let opening = 0; opening <= 3; opening++) {
                page.close();
                const { ready } = await openFromNothing();
                const tapped = askedOf(
                    adb(
                        'logcat',
                        '-d',
                        '-v',
                        'epoch',
                        '-s',
                        'ActivityTaskManager:I'
                    )
                );
                await delay(1500);
                page = await door(ownDoor());
                const { began, ...read } = await page.run(readOpening);
                // Only once read: that opening was the one of the screens it was drawn with.
                await asPhone(page);
                if (opening)
                    say(`l’ouverture vue de l’intérieur, ${opening}`, {
                        avant: tapped && began - tapped,
                        pret: ready,
                        ...read,
                    });
            }
        });
    plays.decoding = () =>
        part('les affiches décodées à part', async () => {
            await prepare();
            // A poster is decoded once by opening: only the first scroll says it. The first opening warms the phone up and is not counted.
            for (const [at, decoding] of [
                'auto',
                'async',
                'auto',
                'async',
                'auto',
            ].entries()) {
                await openAgain();
                await enter(decoding);
                await scroll(
                    `Films au 1er défilement, ${at + 1}, ${decoding === 'async' ? 'décodées à part' : 'telles quelles'}`,
                    page,
                    APP,
                    'app-grid-list'
                );
                const said = await page.run(() =>
                    [
                        ...document.querySelectorAll(
                            'app-grid-list img.stream-icon'
                        ),
                    ].map((image) => image.decoding)
                );
                assert.ok(
                    said.length && said.every((how) => how === decoding),
                    `The posters are not decoded as asked (${decoding}): ${[...new Set(said)]}`
                );
            }
        });
    plays.cards = () =>
        part('les cartes dans l’app', async () => {
            await prepare();
            served = undefined;
            await page.send('Fetch.disable');
            await delay(300);
            // A file of the app instead of its page: nothing of Aurora runs any more behind the cards.
            const origin = await page.run(() => location.origin);
            await page.send('Page.navigate', {
                url: `${origin}/assets/i18n/fr.json`,
            });
            let said = '';
            const left = async () => {
                said = await page
                    .run(() => `${document.readyState} ${location.pathname}`)
                    .catch((error) => error.message);
                return said.startsWith('complete ') && said.endsWith('.json');
            };
            await until(left, 'The app does not leave its page.').catch(
                (error) => assert.fail(`${error.message} ${said}`)
            );
            await cards('l’app', page, APP);
            memory(
                'l’app avec les cartes',
                APP,
                'com.google.android.webview:sandboxed_process'
            );
            await readAnew();
        });
    plays.openings = () =>
        part('les ouvertures', async () => {
            await shut();
            home();
            await delay(2000);
            await openMany('', openings);
            const back = [];
            const other = [];
            // Five told. One without its time is asked again, three times at the most.
            for (
                let again = 1;
                again <= 8 && back.filter(Number.isFinite).length < 5;
                again++
            ) {
                const since = clock();
                const { state, first } = launchOf(start());
                if (state !== 'HOT') other.push(`retour ${again} : ${state}`);
                back.push(first);
                // Without a time, or far past the goal: who held it, in the words of Android, of the page's engine and of the app.
                if (!(first <= 1000))
                    say(
                        `retour ${again}, ce qui s’est écrit pendant ses ${Number.isFinite(first) ? first : '?'} ms`,
                        adb('logcat', '-d', '-v', 'time', '-T', since)
                            .split('\n')
                            .filter((line) =>
                                / [VDIWEF]\/(ActivityTaskManager|ActivityManager|WindowManager\w*|ShellTransitions|Transition\w*|BLASTSyncEngine|Choreographer|OpenGLRenderer|HWUI|Looper|TvShell|chromium|cr_\w+)\s*\(/.test(
                                    line
                                )
                            )
                            .slice(0, 18)
                            .map((line) => line.slice(6, 176).trim())
                            .join(' | ')
                    );
                await delay(1000);
                await leave(1500);
            }
            say('le retour, en ms (but : 150)', toldOf(back, 3));
            if (other.length) say('pas comme demandé', other);
        });
    plays.compiled = () =>
        part('le code préparé d’avance', async () => {
            await shut();
            const prepared = () =>
                preparedOf(
                    adb(
                        'shell',
                        `dumpsys package dexopt | grep -A 4 '\\[${APP}\\]'; true`
                    )
                );
            const before = prepared();
            const from = Date.now();
            const said = adb(
                'shell',
                'cmd',
                'package',
                'compile',
                '-m',
                'speed',
                '-f',
                APP
            );
            say('le code de l’app', {
                avant: before,
                apres: prepared(),
                dit: said.replace(/\s*\n\s*/g, ' | ').slice(0, 200),
                secondes: Math.round((Date.now() - from) / 1000),
            });
            await openMany(', code préparé', Math.min(openings, 6));
            adb(
                'shell',
                `cmd package compile --reset ${APP} >/dev/null 2>&1; true`
            );
        });
    plays.chrome = () =>
        part('les cartes dans Chrome', async () => {
            // Its question about notifications is answered before it is asked: a window of its own would take the finger.
            adb(
                'shell',
                'pm',
                'grant',
                CHROME,
                'android.permission.POST_NOTIFICATIONS'
            );
            // Chrome reads this file once it is named « the app being debugged »: none of its welcome screens.
            adb(
                'shell',
                `echo '_ --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line`
            );
            adb('shell', 'am', 'set-debug-app', '--persistent', CHROME);
            adb('shell', 'am', 'force-stop', APP);
            adb('shell', 'am', 'force-stop', CHROME);
            adb(
                'shell',
                'am',
                'start',
                '-W',
                '-a',
                'android.intent.action.VIEW',
                '-d',
                'about:blank',
                CHROME
            );
            await delay(4000);
            const browser = await door(
                'chrome_devtools_remote',
                ({ url }) => url === 'about:blank'
            );
            try {
                await cards('Chrome', browser, CHROME);
                memory('Chrome avec les cartes', CHROME, `${CHROME}:`);
            } finally {
                browser.close();
            }
        });
    plays.options = () =>
        part('la ligne des développeurs pas connus', async () => {
            // Looked for and photographed, never turned on.
            const allowed = (...what) =>
                adb(
                    'shell',
                    'settings',
                    what[0],
                    'global',
                    'development_settings_enabled',
                    ...what.slice(1)
                );
            const before = allowed('get');
            // Not allowed, that screen leaves as soon as it is asked, and ours would be read in its place.
            if (before !== '1') allowed('put', '1');
            const said = adb(
                'shell',
                'am start -W -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS 2>&1; true'
            ).replace(/\s*\n\s*/g, ' | ');
            const front = () =>
                /mCurrentFocus=.*com\.android\.settings/.test(
                    adb('shell', 'dumpsys', 'window')
                );
            await until(
                front,
                `The developers' options (${before}) did not open: ${said}`,
                10
            );
            await delay(1500);
            const named =
                /unverified|non v[ée]rifi|non valid|未(?:经|經)?(?:验|驗)(?:证|證)/i;
            const read = [];
            let found;
            for (const end = Date.now() + 40000; Date.now() < end && !found;) {
                const fresh = texts().filter((text) => !read.includes(text));
                found = fresh.find((text) => named.test(text));
                read.push(...fresh);
                if (found) shown('la ligne des développeurs pas connus');
                else if (!fresh.length) break;
                else
                    adb(
                        'shell',
                        'input',
                        'swipe',
                        ...[
                            wide / 2,
                            high * 0.8,
                            wide / 2,
                            high * 0.25,
                            350,
                        ].map((at) => String(Math.round(at)))
                    );
            }
            say('la ligne des développeurs pas connus', found ?? 'absente');
            say(
                'les options de développement, lues',
                `${read.length} textes : ${read.join(' | ').slice(0, 3500)}`
            );
            // Left on. Turned off while that screen is open, adb goes with it (GitHub, 1 Jan 2027: every simulated phone was
            // lost there), and nothing else holds the A55. Google wipes its phone.
            home();
            // The app in front again: the next part may touch it.
            if (page) start();
        });
    await playAll(asked, plays);
    stateOf('à la fin');
    say(
        'la séance entière',
        `${((Date.now() - begun) / 60000).toFixed(1)} min`
    );
    // Google wipes its phone; a test emulator is used again.
    if (kept && simulated)
        await part('le compte d’essai retiré', async () => {
            ({ page } = await openDoor());
            await forgetAccount(page);
            if (!already) await closeDoor(page);
            // Hidden before it is closed: Android then writes what the page keeps.
            home();
            await delay(3000);
        });
} finally {
    // The phone as it was: Chrome no longer « debugged », no door, no file.
    page?.close();
    for (const port of forwarded)
        try {
            adb('forward', '--remove', `tcp:${port}`);
        } catch {
            /* gone with the phone */
        }
    for (const left of [
        'rm -f /data/local/tmp/chrome-command-line',
        `rm -f ${XML}`,
        'am clear-debug-app',
        `am force-stop ${CHROME}`,
        `am force-stop ${APP}`,
    ])
        try {
            adb('shell', left);
        } catch {
            /* the same */
        }
}
