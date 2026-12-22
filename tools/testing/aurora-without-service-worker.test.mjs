// Aurora's web app has no service worker (Hugo, 19 Dec 2026 at 11:51: "Pour le 2, supprime-le."). The phone reaches the PC
// over plain http, where a browser gives none: it only ever ran on the PC's own 127.0.0.1. The PC serves index.html with
// « no-cache », so each opening asks for the current version (`hosted-web-app.ts`).
// One an older version left in a browser asks the server for ngsw.json at its next opening: at a 404 it empties its
// caches and leaves (Angular's `fetchLatestManifest`); `hosted-web-app.spec.ts` holds that 404.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');

test('no build of the web app makes one', () => {
    const { build } = JSON.parse(read('apps/web/project.json')).targets;
    assert.ok(build.configurations.pwa, 'the phone’s build stays');
    for (const [name, options] of Object.entries({
        options: build.options,
        ...build.configurations,
    })) {
        assert.equal(options.serviceWorker, undefined, name);
    }
    assert.equal(existsSync(path.join(root, 'ngsw-config.json')), false);
});

test('the app registers none', () => {
    for (const file of [
        'apps/web/src/main.ts',
        'apps/web/src/app/app.config.ts',
        'apps/web/src/app/services/runtime-config.ts',
    ]) {
        assert.doesNotMatch(read(file), /service-?worker|ngsw/i, file);
    }
});

test('its package and the patch on it left', () => {
    assert.doesNotMatch(read('package.json'), /service-worker/);
    const lock = read('pnpm-lock.yaml');
    assert.match(lock, /'@angular\/core@/);
    // @angular/build names it as an optional peer: never installed.
    assert.doesNotMatch(lock, /@angular\/service-worker@|patch_hash=b06b1a23/);
});
