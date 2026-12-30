/** The app's own server answers its page, nobody else. Requires a debug APK on a test emulator.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-page-key.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(serial?.startsWith('emulator-') && process.env.ANDROID_HOME, 'Set ANDROID_HOME and pass an emulator serial.');
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }).trim();

const TARGET = '{"url":"http://provider.example/"}';
const ROUTES = [
    ['GET', '/'],
    ['GET', '/index.html'],
    ['GET', '/assets/app-config.js'],
    ['GET', '/tvshell/phone.js'],
    ['GET', '/api/health'],
    ['GET', '/api/config.js'],
    ['GET', '/api/xtream?targetId=synthetic'],
    ['POST', '/api/provider-targets', TARGET],
    ['OPTIONS', '/api/provider-targets'],
];
const WRONG_COOKIES = [undefined, 'theme=dark', 'aurora-page=', `aurora-page=${'0'.repeat(64)}`];

let forwarded;
/** Through adb, a request reaches the phone's 127.0.0.1 as another app's would. */
function askAsAnotherApp(method, path, cookie, body) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    return new Promise((resolve, reject) => {
        const asked = request({ host: '127.0.0.1', port: forwarded, method, path, headers, agent: false, timeout: 20000 }, (answer) => {
            let text = '';
            answer.setEncoding('utf8');
            answer.on('data', (chunk) => { text += chunk; });
            answer.on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, text }));
        });
        asked.on('timeout', () => asked.destroy(new Error(`no answer: ${method} ${path}`)));
        asked.on('error', reject);
        asked.end(body);
    });
}

const device = (await _android.devices({ omitDriverInstall: true })).find((value) => value.serial() === serial);
assert.ok(device, 'Emulator was not found.');
try {
    adb('shell', 'am', 'start', '-W', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    const opened = () => page.waitForFunction(() => window.AuroraPhone && !document.getElementById('initial-splash'));
    await opened();
    forwarded = adb('forward', 'tcp:0', `tcp:${new URL(page.url()).port}`);

    for (const [method, path, body] of ROUTES) {
        for (const cookie of WRONG_COOKIES) {
            const answer = await askAsAnotherApp(method, path, cookie, body);
            const what = `${method} ${path} with ${cookie ?? 'no cookie'}`;
            assert.equal(answer.status, 403, what);
            assert.equal(answer.text, "Only the app's own page is served", what);
            assert.equal(answer.headers['access-control-allow-origin'], undefined, what);
        }
    }
    console.log('PASS another app of the phone gets nothing from the server');

    // The same server, at the same moment, answers its page: the refusals above are the key's.
    const seen = () => page.evaluate(async (target) => {
        const status = async (path, options) => (await fetch(path, options)).status;
        return {
            cookie: document.cookie,
            file: await status('/assets/app-config.js', { cache: 'no-store' }),
            health: await status('/api/health'),
            target: await status('/api/provider-targets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: target }),
        };
    }, TARGET);
    const letIn = { cookie: '', file: 200, health: 200, target: 200 };
    assert.deepEqual(await seen(), letIn);
    await page.reload();
    await opened();
    assert.deepEqual(await seen(), letIn, 'after a reload');
    console.log('PASS the page is served, and cannot read the key itself');

    assert.ok(!adb('logcat', '-d').includes('aurora-page='), 'The key must never be logged.');
    console.log('PASS the key is not in the phone log');
} finally {
    if (forwarded) adb('forward', '--remove', `tcp:${forwarded}`);
    await device.close();
}
