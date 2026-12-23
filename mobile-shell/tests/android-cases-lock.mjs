/** The lock's own windows and the way through Android's settings, in pictures (never committed; 3.58). */
import {
    BACK, adb, assert, check, closeApp, delay, front, go, inFront, key, nodes, openApp, phone, shell, shot, tapNode, until,
} from './cases-kit.mjs';

const SERVICES = 'enabled_accessibility_services';
const tell = (...order) => phone.page.evaluate((all) => window.AuroraPhone.tell(...all), order);
const button = async (id) => {
    const found = await until(() => nodes().find((node) => node.includes(`"${id}"`)) ?? null, Boolean, `${id} must show.`, 40);
    tapNode(found);
    await delay(1500);
};
const said = () =>
    nodes()
        .map((node) => /(?: text|content-desc)="([^"]+)"/.exec(node)?.[1])
        .filter(Boolean)
        .join(' | ');
const line = () =>
    phone.page.evaluate(() => document.querySelector('[data-test-id="phone-whole-lock"]')?.innerText.replace(/\s+/g, ' ') ?? 'no line');
const settings = async () => {
    await go('/workspace/dashboard');
    await delay(1500);
    await go('/workspace/settings/phone-app');
    await phone.page.locator('[data-test-id="phone-whole-lock"]').waitFor({ timeout: 20000 });
    await phone.page.locator('[data-test-id="phone-whole-lock"]').scrollIntoViewIfNeeded();
    await delay(1000);
};
const enabled = () => shell('settings', 'get', 'secure', SERVICES);
const backHome = async () => {
    for (let press = 0; press < 5 && !inFront(); press++) {
        key(BACK);
        await delay(1200);
    }
};

shell('settings', 'put', 'secure', 'immersive_mode_confirmations', 'confirmed');
shell('settings', 'delete', 'secure', SERVICES);
await closeApp();
// android-back.mjs, just before, has already seen our explanation, which comes once only: a new app again.
assert.match(shell('pm', 'clear', 'aurora.app'), /Success/);
shell('cmd', 'locale', 'set-app-locales', 'aurora.app', '--user', '0', '--locales', 'fr-FR');
try {
    await openApp();
    await delay(4000);
    await check('L1', '« L’app », the lock off', async () => {
        await settings();
        await shot('L1 page éteint');
        return line();
    });
    await check('L2', 'the explanation, at the first lock', async () => {
        await tell('lock', true);
        await delay(2000);
        await shot('L2 explication');
        return said();
    });
    await check('L3', 'the way to our line in Android’s settings', async () => {
        await button('android:id/button1');
        await delay(2500);
        await shot('L3 réglages');
        return `${front().trim()} ; ${said()}`;
    });
    await check('L4', 'our service, switched on by hand', async () => {
        const ours = await until(() => nodes().find((node) => /text="(?:Aurora.s lock|Cadenas d.Aurora)"/.test(node)) ?? null, Boolean, `Our line: ${said()}`, 20);
        tapNode(ours);
        await delay(2500);
        await shot('L4 service');
        const about = said();
        const toggle = nodes().find((node) => /class="android.widget.Switch"/.test(node)) ?? nodes().find((node) => /main_switch|switch_widget/.test(node));
        assert.ok(toggle, `No switch: ${about}`);
        tapNode(toggle);
        await delay(2000);
        await shot('L4 question');
        const asked = said();
        const allow = nodes().find((node) => /permission_enable_allow_button|text="(?:Allow|Autoriser)"/.test(node));
        assert.ok(allow, `No « Allow »: ${asked}`);
        tapNode(allow);
        await delay(1500);
        return `${about} ;; ${asked} ;; ${enabled()}`;
    });
    await check('L5', 'back in Aurora: the lock holds, nothing asked', async () => {
        await backHome();
        await shot('L5 retour');
        await delay(1500);
        const windows = shell('dumpsys', 'window', 'windows');
        assert.ok(!windows.includes('ScreenPinningConfirmation'), 'Android must ask nothing.');
        await tell('lock', false);
        return `${enabled()} ; ${front().trim()}`;
    });
    await check('L6', '« L’app », the lock on', async () => {
        await settings();
        await shot('L6 page allumé');
        return line();
    });
    await check('L7', 'come back without switching it on', async () => {
        shell('settings', 'delete', 'secure', SERVICES);
        await delay(1500);
        await tell('lockSettings');
        await button('android:id/button1');
        await delay(1500);
        await backHome();
        await delay(1000);
        await shot('L7 refusé');
        const words = said();
        await button('android:id/button1');
        await delay(1500);
        const info = front().trim();
        await shot('L8 infos');
        await backHome();
        await delay(1000);
        const again = said();
        await button('android:id/button2');
        return `${words} ;; ${info} ;; ${again}`;
    });
} finally {
    shell('settings', 'delete', 'secure', SERVICES);
    await closeApp();
    shell('cmd', 'locale', 'set-app-locales', 'aurora.app', '--user', '0', '--locales', '');
    adb('shell', 'true');
}
