/** Is the page's second copy worth its 10 MB? ShellSite lets the WebView keep the page's files, which are
 * already in the app: they take a place the posters could have, but Android only prepares the code of a
 * script it keeps. Measured here: the app opened from nothing, with that copy and without it.
 * A measure, not a test: it prints, and refuses nothing. On a test emulator, the app installed:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tools/measure-page-copy.mjs emulator-5554 [openings]
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const serial = process.argv[2];
const openings = Number(process.argv[3] ?? 7);
assert.ok(serial?.startsWith('emulator-') && process.env.ANDROID_HOME, 'Set ANDROID_HOME and pass an emulator serial.');
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 }).trim();

/** From the tap to the first screen of the page (reportFullyDrawn), as Android counts it, in ms. */
async function open({ copy }) {
    adb('shell', 'am', 'force-stop', 'aurora.app');
    // The kept files and their prepared code; the accounts and the settings stay.
    if (!copy) adb('shell', 'pm', 'clear', '--cache-only', 'aurora.app');
    adb('logcat', '-c');
    await delay(1000);
    adb('shell', 'am', 'start', '-W', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');
    for (let attempt = 0; attempt < 120; attempt++) {
        const drawn = /Fully drawn aurora\.app\/\S+ \+(?:(\d+)s)?(\d+)ms/.exec(adb('logcat', '-d', '-s', 'ActivityTaskManager:I'));
        if (drawn) {
            // Left as a user leaves it, once the prepared code is written.
            await delay(3000);
            adb('shell', 'input', 'keyevent', '3');
            await delay(1500);
            return Number(drawn[1] ?? 0) * 1000 + Number(drawn[2]);
        }
        await delay(250);
    }
    return assert.fail('The page never said it was drawn.');
}
async function series(name, count, options) {
    const times = [];
    for (let done = 0; done < count; done++) times.push(await open(options));
    const sorted = [...times].sort((a, b) => a - b);
    console.log(`${name}: median ${sorted[Math.floor(count / 2)]} ms, from ${sorted[0]} to ${sorted[count - 1]} (${times.join(', ')})`);
}

await series('to warm up, not counted', 2, { copy: false });
await series('without the copy', openings, { copy: false });
// A script's code is only prepared after it was opened a few times.
await series('to prepare the code, not counted', 4, { copy: true });
await series('with the copy', openings, { copy: true });
// The same as the first series: what the phone's own drift is worth.
await series('without the copy, again', openings, { copy: false });
