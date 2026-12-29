// node --test tools/aurora-speed/load-app-ts.test.cjs (window 2, 21 Dec 2026, 3R-VERROU-SON-ALIAS-NON-RESOLU-F2)
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { mapAlias, readAliases } = require('./load-app-ts.cjs');

const ROOT = path.resolve(__dirname, '../..');
const ts = require(path.join(ROOT, 'node_modules', 'typescript'));

test('maps an exact alias of tsconfig.base.json to its file (the one the sound lock stopped on)', () => {
    const aliases = readAliases(ROOT, ts);
    assert.equal(
        mapAlias('@iptvnator/shared/interfaces', aliases),
        path.join(ROOT, 'libs/shared/interfaces/src/index.ts')
    );
});

test('leaves a relative path, a node module and an unknown scope to Node', () => {
    const aliases = readAliases(ROOT, ts);
    assert.equal(mapAlias('./audio-relay-subtitles', aliases), null);
    assert.equal(mapAlias('node:https', aliases), null);
    assert.equal(mapAlias('@angular/core', aliases), null);
});

test('a wildcard alias keeps the middle, and the longest prefix wins', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-app-ts-'));
    try {
        fs.writeFileSync(
            path.join(dir, 'tsconfig.base.json'),
            // comments and a trailing comma, as tsconfig allows: read by TypeScript, not JSON.parse
            `{ "compilerOptions": { "baseUrl": "src", // the base
                "paths": { "@a/*": ["libs/a/*.ts"], "@a/deep/*": ["deep/*/index.ts"], "@b": ["b.ts"], }, }, }`
        );
        const aliases = readAliases(dir, ts);
        assert.equal(
            mapAlias('@a/one', aliases),
            path.join(dir, 'src/libs/a/one.ts')
        );
        assert.equal(
            mapAlias('@a/deep/two', aliases),
            path.join(dir, 'src/deep/two/index.ts')
        );
        assert.equal(mapAlias('@b', aliases), path.join(dir, 'src/b.ts'));
        assert.equal(mapAlias('@b/c', aliases), null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// The real chain, in a child Node (the loader changes require() for the whole process): audio-relay-args.ts →
// ../../util/secure-https → @iptvnator/shared/interfaces. Before load-app-ts.cjs: « Cannot find module '@iptvnator/shared/interfaces' ».
// And what serves the player, which audio-relay-start.cjs runs (5-REPRISE-RELAYEE-IMAGE-CLE-F3).
test("loads the app's own audio-relay-args.ts, its aliases resolved, and builds the relay's ffmpeg arguments; what serves the player too", () => {
    const { spawnSync } = require('node:child_process');
    const script = `
        const { loadAppTs } = require(${JSON.stringify(path.join(__dirname, 'load-app-ts.cjs'))});
        const m = loadAppTs(${JSON.stringify(ROOT)}, 'apps/electron-backend/src/app/services/audio-relay/audio-relay-args.ts');
        const { serveRelayElement } = loadAppTs(${JSON.stringify(ROOT)}, 'apps/electron-backend/src/app/services/audio-relay/audio-relay-element.ts');
        const { AudioRelayServer } = loadAppTs(${JSON.stringify(ROOT)}, 'apps/electron-backend/src/app/services/audio-relay/audio-relay.server.ts');
        const { RelaySources } = loadAppTs(${JSON.stringify(ROOT)}, 'apps/electron-backend/src/app/services/audio-relay/audio-relay-source.ts');
        const server = new AudioRelayServer({ binary: () => null, sources: new RelaySources() });
        const args = m.buildAudioRelayArgs({ url: 'http://x/film.mkv' }, 60);
        process.stdout.write(JSON.stringify({ relay: typeof m.buildAudioRelayArgs, probe: typeof m.buildAudioRelayProbeArgs, serve: typeof serveRelayElement, open: server.openSessions, args }));
    `;
    const run = spawnSync(process.execPath, ['-e', script], {
        encoding: 'utf8',
        windowsHide: true,
    });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    assert.equal(out.relay, 'function');
    assert.equal(out.probe, 'function');
    assert.equal(out.serve, 'function');
    assert.equal(out.open, 0);
    assert.ok(
        Array.isArray(out.args) && out.args.includes('http://x/film.mkv'),
        run.stdout
    );
});
