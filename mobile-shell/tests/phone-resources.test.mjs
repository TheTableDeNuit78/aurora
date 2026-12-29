/** What Android draws and says before and around the page: `node --test mobile-shell/tests/phone-resources.test.mjs`. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(
    new URL('../android/app/src/main/', import.meta.url)
);
const RES = `${MAIN}res/`;
const read = (path) =>
    readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
            `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')
        );
const resources = files(RES);
const xml = resources.filter((file) => file.endsWith('.xml'));
const styles = read(`${RES}values/styles.xml`);
const colors = read(`${RES}values/colors.xml`);
const mainLayout = read(`${RES}layout/activity_main.xml`);

/** `type/name` of everything `res/` declares: a file, a value, an id. */
function declared() {
    const names = new Set();
    for (const file of resources) {
        const [folder, name] = file.split('/').slice(-2);
        const type = folder.replace(/-.*/, '');
        if (type !== 'values') {
            names.add(`${type}/${name.replace(/\..*/, '')}`);
        }
    }
    for (const file of xml) {
        const source = read(file);
        for (const [, id] of source.matchAll(/"@\+id\/(\w+)"/g)) {
            names.add(`id/${id}`);
        }
        if (!/\/values[^/]*\//.test(file)) continue;
        for (const [, type, name] of source.matchAll(
            /<(string|color|style)\s+name="([\w.]+)"/g
        )) {
            names.add(`${type}/${name}`);
        }
    }
    return names;
}

test('every resource named exists, and every one is named', () => {
    const known = declared();
    const used = new Set();
    for (const file of [...xml, `${MAIN}AndroidManifest.xml`]) {
        for (const [, name] of read(file).matchAll(/[">]@(\w+\/[\w.]+)/g)) {
            used.add(name);
            assert.ok(known.has(name), `${file} names @${name}`);
        }
    }
    for (const file of files(`${MAIN}java`)) {
        for (const [, type, name] of read(file).matchAll(
            /(?<!android\.)\bR\.(\w+)\.(\w+)/g
        )) {
            used.add(`${type}/${name}`);
            assert.ok(
                known.has(`${type}/${name}`),
                `${file} names R.${type}.${name}`
            );
        }
    }
    assert.ok(known.size > 50, `${known.size} declared`);
    assert.deepEqual(
        [...known].filter((name) => !used.has(name)),
        [],
        'left behind by what was taken away'
    );
});

test('says « tu », and the same things in both languages', () => {
    const strings = (folder) =>
        new Map(
            [
                ...read(`${RES}${folder}/strings.xml`).matchAll(
                    /<string name="(\w+)">([^<]*)<\/string>/g
                ),
            ].map(([, name, text]) => [name, text])
        );
    const filledIn = (text) =>
        [...new Set(text.match(/%\d\$[sd]/g) ?? [])].sort().join(' ');
    const french = strings('values-fr');
    const english = strings('values');
    assert.ok(french.size > 30, `${french.size} texts`);
    assert.deepEqual([...french.keys()].sort(), [...english.keys()].sort());
    for (const [name, text] of french) {
        assert.equal(filledIn(text), filledIn(english.get(name)), name);
        // An apostrophe Android reads as a quote ends the text there.
        assert.doesNotMatch(text + english.get(name), /(?<!\\)['"]/, name);
        // The same rule as the page's own texts: apps/web/src/app/french-tu.spec.ts.
        const formal = text
            .toLowerCase()
            .split(/[^\p{L}]+/u)
            .filter(
                (word) =>
                    /^(vous|votre|vos|vôtres?)$/.test(word) ||
                    (/.ez$/.test(word) &&
                        !['assez', 'chez', 'nez', 'rez'].includes(word))
            );
        assert.deepEqual(formal, [], `${name}: ${text}`);
    }
});

test('one waiting picture: the start screen, then the same one in the app', () => {
    const themed = (item) =>
        new RegExp(`name="android:${item}">([^<]+)<`).exec(styles)?.[1];
    const page = themed('windowSplashScreenBackground');
    const logo = themed('windowSplashScreenAnimatedIcon');
    assert.equal(themed('windowBackground'), page);
    assert.equal(themed('windowSplashScreenBehavior'), 'icon_preferred');

    const splash =
        /<FrameLayout\s[^>]*@\+id\/splash[\s\S]*?<\/FrameLayout>/.exec(
            mainLayout
        )?.[0];
    assert.ok(splash, 'the waiting view is there');
    assert.ok(splash.includes(`android:background="${page}"`));
    assert.ok(splash.includes(`android:src="${logo}"`));
    // The size Android gives an icon without a background of its own.
    assert.equal(splash.match(/="288dp"/g)?.length, 2);
    assert.doesNotMatch(splash, /<(TextView|ProgressBar)/);
    assert.doesNotMatch(splash, /padding|fitsSystemWindows/);

    const activity = read(
        files(`${MAIN}java`).find((file) => file.endsWith('/MainActivity.java'))
    );
    assert.match(
        activity,
        /setOnExitAnimationListener\(SplashScreenView::remove\)/
    );

    for (const icon of ['ic_launcher', 'ic_launcher_round']) {
        const source = read(`${RES}mipmap-anydpi-v26/${icon}.xml`);
        assert.ok(
            source.includes(`<foreground android:drawable="${logo}" />`),
            icon
        );
    }
});

test('the page takes over on its own colour', () => {
    const page = /name="aurora_page">(#\w{6})</.exec(colors)?.[1];
    const palettes = readFileSync(
        new URL('../../apps/web/src/_theme-palettes.scss', import.meta.url),
        'utf8'
    );
    assert.ok(palettes.includes(`--app-shell-bg: ${page};`), String(page));
});

test('dark, never darkened by force, and the time in sight', () => {
    const [, parent, body] =
        /<style name="Theme\.TvShell" parent="([^"]+)">([\s\S]*?)<\/style>/.exec(
            styles
        );
    // Not « .Fullscreen »: that one takes the time away from every screen.
    assert.equal(parent, 'android:Theme.Material.NoActionBar');
    const items = Object.fromEntries(
        [...body.matchAll(/<item name="android:(\w+)">([^<]+)<\/item>/g)].map(
            ([, name, value]) => [name, value]
        )
    );
    const clear = '@android:color/transparent';
    for (const [name, value] of Object.entries({
        isLightTheme: 'false',
        forceDarkAllowed: 'false',
        windowLightStatusBar: 'false',
        windowLightNavigationBar: 'false',
        statusBarColor: clear,
        navigationBarColor: clear,
        enforceNavigationBarContrast: 'false',
        windowLayoutInDisplayCutoutMode: 'always',
    })) {
        assert.equal(items[name], value, name);
    }
});

test('the room around the page is told to it, and no turn loads it again', () => {
    const source = (name) =>
        read(
            files(`${MAIN}java`).find((file) => file.endsWith(`/${name}.java`))
        ).replaceAll('\r', '');
    const screen = source('PhoneScreen');
    // Swallowed, the page would never hear of the keyboard.
    assert.match(screen, /new WindowInsets\.Builder\(insets\)/);
    assert.doesNotMatch(screen, /CONSUMED|consumeSystemWindowInsets/);
    const turned = /void onConfigurationChanged[\s\S]*?\n {4}\}/.exec(
        source('MainActivity')
    )[0];
    for (const code of [screen, turned]) {
        assert.doesNotMatch(code, /\b(load|loadUrl|reload|recreate)\(/);
    }
});
