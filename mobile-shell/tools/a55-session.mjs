/** What the monthly session on Google's A55 counts with (measure-a55-session.mjs): Android's answers read,
 * a page reached by its debugging door, one test page built the same in the app and in Chrome.
 * Nothing here needs root, « adb reverse » nor Playwright: that phone has none of them.
 */
import assert from 'node:assert/strict';

// ------------------------------------------------------ what Android answers
/** « am start -W »: how the app was started, and its first picture, in ms. */
export const launchOf = (said) => ({
    state: /LaunchState: (\w+)/.exec(said)?.[1] ?? 'UNKNOWN',
    first: Number(/TotalTime: (\d+)/.exec(said)?.[1] ?? NaN),
});
/** The app, left for the home screen, was stopped by Android: its own line among « logcat -b events ». */
export const stoppedIn = (events) =>
    /\bwm_stop_activity\b[^[\n]*\[\d+,\d+,aurora\.app\//.test(events);
/** The page said it was ready (reportFullyDrawn), in ms since the tap; null while it has not. */
export function drawnOf(log) {
    const drawn = /Fully drawn aurora\.app\/\S+ \+(?:(\d+)s)?(\d+)ms/.exec(log);
    return drawn && Number(drawn[1] ?? 0) * 1000 + Number(drawn[2]);
}
/** « dumpsys gfxinfo »: the pictures Android saw drawn, those it calls late, and what draws them (OpenGL or Vulkan; null when it does not say). */
export const androidPicturesOf = (said) => ({
    drawn: Number(/Total frames rendered: (\d+)/.exec(said)?.[1] ?? NaN),
    late: Number(/Janky frames: (\d+)/.exec(said)?.[1] ?? NaN),
    slowest: Number(/99th percentile: (\d+)ms/.exec(said)?.[1] ?? NaN),
    pipeline: /^\s*Pipeline=(.+?)\s*$/m.exec(said)?.[1] ?? null,
});
/** « dumpsys meminfo », in MB. The graphics chip's part is null where the phone does not tell it. */
export function memoryOf(said) {
    const kilobytes = (line) => {
        const found = line.exec(said)?.[1];
        return found ? Math.round(Number(found) / 1024) : null;
    };
    return {
        total: kilobytes(/TOTAL PSS:\s+(\d+)/),
        chip:
            kilobytes(/^\s*Graphics:\s+(\d+)/m) ??
            kilobytes(/^\s*GL mtrack\s+(\d+)/m),
    };
}
/** Whether the keyboard covers the screen, in Android's two words: its window (« dumpsys window InputMethod »), its service (« dumpsys input_method »). */
export const keyboardOf = (said) => ({
    window: /\bisVisible=true\b/.test(said),
    service: /\bmInputShown=true\b/.test(said),
});
/** « dumpsys input »: what touches the phone. A mouse there, even one that is not (CURSOR), and the app takes itself for a PC's. */
export const inputsOf = (said) =>
    [...said.matchAll(/^\s+-?\d+: (.+?)\s*\n\s+Classes: (.+?)\s*$/gm)].map(
        ([, name, classes]) => `${name} (${classes})`
    );
/** The middle of a node; null when nothing of it shows. */
function middleOf(node) {
    const [left, top, right, bottom] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/
        .exec(node)
        .slice(1)
        .map(Number);
    if (right > left && bottom > top)
        return {
            x: Math.round((left + right) / 2),
            y: Math.round((top + bottom) / 2),
        };
    return null;
}
const nodesOf = (xml) =>
    [...xml.matchAll(/<node\b[^>]*>/g)].map(([node]) => node);
const switches = (node) =>
    /checkable="true"|class="android\.widget\.(?:Switch|ToggleButton|CheckBox)"/.test(
        node
    );
/** Where to touch what bears one of these labels, as uiautomator describes the screen; null when it is not there. */
/** `begins`: a line that also says its count bears its label first (« The app 9 settings »). */
export function placeOf(xml, labels, and = '', begins = false) {
    const bears = (node, label) =>
        ['text', 'content-desc'].some(
            (name) =>
                node.includes(`${name}="${label}"`) ||
                (begins && node.includes(`${name}="${label} `))
        );
    for (const node of nodesOf(xml)) {
        if (!node.includes(and) || !labels.some((label) => bears(node, label)))
            continue;
        const place = middleOf(node);
        if (place) return place;
    }
    return null;
}
/** The switch on the line of its label, `reach` away at most: the phone may give the switch another name than the one read beside it. */
export function switchOf(xml, labels, reach) {
    const label = placeOf(xml, labels);
    if (!label) return null;
    const away = (place) => Math.abs(place.y - label.y);
    const near = nodesOf(xml)
        .filter(switches)
        .map(middleOf)
        .filter((place) => place && away(place) <= reach);
    return near.sort((a, b) => away(a) - away(b))[0] ?? null;
}
/** What the screen has that could have been the one looked for: the nodes with a piece of its name, and every switch. */
export const alikeOf = (xml, labels) =>
    nodesOf(xml)
        .filter(
            (node) =>
                switches(node) || labels.some((label) => node.includes(label))
        )
        .map((node) =>
            ['class', 'text', 'content-desc', 'checkable', 'checked', 'bounds']
                .map(
                    (name) =>
                        new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '?'
                )
                .join(' ; ')
        );

// --------------------------------------------------------------- the figures
export function spread(values) {
    assert.ok(
        values.length && values.every(Number.isFinite),
        `Not every value was read: ${JSON.stringify(values)}`
    );
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length / 2;
    const median =
        (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
    return { median, from: sorted[0], to: sorted.at(-1) };
}
/** The times Android told. It may end a launch without one (ActivityTaskSupervisor.stopWaitingForActivityVisible): left out and
 * counted beside the others, never made up. Under `least` told, the figures would say nothing. */
export function toldOf(values, least) {
    const told = values.filter(Number.isFinite);
    assert.ok(
        told.length >= least,
        `Android told ${told.length} times, ${least} are needed: ${JSON.stringify(values)}`
    );
    return {
        ...spread(told),
        chacune: values,
        sansTemps: values.length - told.length,
    };
}
/** The time between two pictures, as the page counts it. The phone's own rhythm is the median: 8.3 ms at 120 Hz, 16.7 at 60.
 * Late: half a picture too long. Missed: how many should have come in between. */
export function picturesOf(gaps) {
    const { median: rhythm, to: longest } = spread(gaps);
    const late = gaps.filter((gap) => gap > rhythm * 1.5);
    const missed = late.reduce(
        (sum, gap) => sum + Math.round(gap / rhythm) - 1,
        0
    );
    return { drawn: gaps.length, rhythm, late: late.length, missed, longest };
}
/** The same thumb each time, played inside the phone: the way there and back counts for nothing. */
export function flicksOf(wide, high, times) {
    const at = [wide / 2, high * 0.72, wide / 2, high * 0.27]
        .map(Math.round)
        .join(' ');
    return `n=0; while [ $n -lt ${times} ]; do input swipe ${at} 250; sleep 0.3; n=$((n+1)); done`;
}

/** The parts in the order they are asked, one after the other: written in another order, the clock would cut the ones that matter most. */
export async function playAll(asked, plays) {
    for (const name of asked) await plays[name]();
}

// ------------------------------------------------------- the debugging door
/** The door's name among the phone's sockets; null while it is closed. */
export const doorOf = (sockets, name) =>
    new RegExp(`@(${name})\\s*$`, 'm').exec(sockets)?.[1] ?? null;

/** One page, spoken to in Chrome's own protocol. `port` leads to its door (« adb forward »). */
export async function attach(port, wanted = () => true) {
    const pages = await (
        await fetch(`http://127.0.0.1:${port}/json/list`, {
            signal: AbortSignal.timeout(15000),
        })
    ).json();
    const target = pages.find((page) => page.type === 'page' && wanted(page));
    assert.ok(
        target,
        `No such page behind the door: ${JSON.stringify(pages.map(({ type, url }) => [type, url]))}`
    );
    const socket = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/page/${target.id}`
    );
    await new Promise((opened, failed) => {
        socket.onopen = opened;
        socket.onerror = () =>
            failed(new Error('The debugging door does not open.'));
    });
    let last = 0;
    const waiting = new Map();
    const heard = new Map();
    socket.onmessage = ({ data }) => {
        const said = JSON.parse(data);
        if (!said.id) return heard.get(said.method)?.(said.params);
        const { done, failed, method } = waiting.get(said.id);
        waiting.delete(said.id);
        if (said.error) failed(new Error(`${method}: ${said.error.message}`));
        else done(said.result);
    };
    socket.onclose = () => {
        for (const { failed, method } of waiting.values())
            failed(new Error(`${method}: the page is gone.`));
        waiting.clear();
    };
    const send = (method, params = {}) =>
        new Promise((done, failed) => {
            if (socket.readyState !== WebSocket.OPEN)
                return failed(new Error(`${method}: the page is gone.`));
            waiting.set(++last, { done, failed, method });
            socket.send(JSON.stringify({ id: last, method, params }));
        });
    return {
        send,
        /** One of the functions below, run in the page. */
        async run(does, ...args) {
            const expression = `(${does})(...${JSON.stringify(args)})`;
            const { result, exceptionDetails } = await send(
                'Runtime.evaluate',
                { expression, awaitPromise: true, returnByValue: true }
            );
            if (exceptionDetails)
                throw new Error(
                    `In the page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`
                );
            return result.value;
        },
        on: (event, does) => heard.set(event, does),
        close: () => socket.close(),
    };
}

// ------------------------------------------------- run in the page, each whole
/** `count` cards with a poster each, on whatever page is there: the same in the app and in Chrome. */
export async function buildCards(count) {
    document.documentElement.innerHTML = `<head><meta name="viewport" content="width=device-width"><title>Synthetic cards</title><style>
        body{margin:0;background:#101018;color:#fff;font:14px sans-serif}
        main{display:grid;grid-template-columns:repeat(3,1fr);gap:12px 8px;padding:8px}
        div{border-radius:12px;overflow:hidden;box-shadow:0 4px 12px #000;background:#1c1c28}
        img{display:block;width:100%;aspect-ratio:2/3}b{display:block;padding:8px;height:34px}
    </style></head><body><main></main></body>`;
    const canvas = Object.assign(document.createElement('canvas'), {
        width: 300,
        height: 450,
    });
    const pen = canvas.getContext('2d');
    const loaded = [];
    for (let at = 0; at < count; at++) {
        const colours = pen.createLinearGradient(0, 0, 300, 450);
        colours.addColorStop(0, `hsl(${(at * 37) % 360} 60% 45%)`);
        colours.addColorStop(1, `hsl(${(at * 53) % 360} 70% 15%)`);
        pen.fillStyle = colours;
        pen.fillRect(0, 0, 300, 450);
        pen.fillStyle = '#fff';
        for (let line = 0; line < 12; line++)
            pen.fillText(
                `Synthetic film ${at + 1}, line ${line}`,
                20 + line * 9,
                40 + line * 33
            );
        const poster = await new Promise((done) =>
            canvas.toBlob(done, 'image/jpeg', 0.8)
        );
        const card = document.createElement('div');
        const image = new Image();
        loaded.push(
            new Promise((done, failed) =>
                Object.assign(image, { onload: done, onerror: failed })
            )
        );
        image.src = URL.createObjectURL(poster);
        card.append(
            image,
            Object.assign(document.createElement('b'), {
                textContent: `Synthetic film ${at + 1}`,
            })
        );
        document.querySelector('main').append(card);
    }
    await Promise.all(loaded);
    return document.querySelectorAll('div > img').length;
}
/** Back to the top of `list` (the page itself without one), then every picture's time is kept. With `hold`, the page
 * stops for that long once under the finger: what counts late pictures must see it. */
export function watchPictures(list, hold) {
    const box = list ? document.querySelector(list) : document.scrollingElement;
    box.scrollTo({ top: 0, behavior: 'instant' });
    const seen = (window.syntheticPictures = {
        gaps: [],
        on: true,
        box,
        touches: 0,
    });
    // Busy, a phone hears a flick as a touch, which opens a card and takes the list away: kept from the page, and counted.
    const end = performance.now() + 120000;
    const keep = (event) => {
        if (!seen.on || performance.now() > end)
            return removeEventListener('click', keep, true);
        seen.touches++;
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    addEventListener('click', keep, true);
    let last = 0;
    const look = (now) => {
        if (!seen.on) return;
        if (last) seen.gaps.push(now - last);
        last = now;
        requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    if (!hold) return;
    const wait = () => {
        if (box.scrollTop < 500) return;
        removeEventListener('scroll', wait, true);
        for (const end = performance.now() + hold; performance.now() < end;);
    };
    addEventListener('scroll', wait, true);
}
export function readPictures() {
    const { gaps, box, touches } = window.syntheticPictures;
    window.syntheticPictures.on = false;
    const shown = [
        ...document.querySelectorAll(
            'b, app-grid-list .grid-list__grid > mat-card'
        ),
    ].filter((card) => {
        const { top, bottom } = card.getBoundingClientRect();
        return bottom > 0 && top < innerHeight;
    });
    const title = Math.max(
        0,
        ...shown.map((card) =>
            Number(/Synthetic film (\d+)/.exec(card.textContent)?.[1] ?? 0)
        )
    );
    return {
        gaps: gaps.map((gap) => Math.round(gap * 10) / 10),
        top: Math.round(box.scrollTop),
        title,
        touches,
    };
}
