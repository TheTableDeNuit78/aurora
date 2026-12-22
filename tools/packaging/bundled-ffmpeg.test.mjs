import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

// 3R-FFMPEG-6-1-1-AUTRE-SOURCE-F5: the ffmpeg of the sound relay, 9.1, which
// patches/ffmpeg-static@5.3.0.patch takes from gyan.dev's releases and checks.
// A package without it plays films in AC-3 or DTS without a sound, and an
// unchecked download runs whatever the other end sent.
const require = createRequire(import.meta.url);
const INSTALLER = require.resolve('ffmpeg-static/install.js');
const PATCH = path.join(path.dirname(INSTALLER), 'win32-x64.js');
const { RELEASE, install } = require(PATCH);
const request = createRequire(INSTALLER)('@derhuerst/http-basic');
const onWindows = process.platform === 'win32' && process.arch === 'x64';

/** An empty folder and a server for one test; both gone at its end. */
async function bench(t, answer) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-ffmpeg-'));
    const server = http.createServer(answer);
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    t.after(() => {
        server.closeAllConnections();
        server.close();
        fs.rmSync(folder, { recursive: true, force: true });
    });
    return {
        folder,
        binaryPath: path.join(folder, 'ffmpeg.exe'),
        url: `http://127.0.0.1:${server.address().port}/ffmpeg.zip`,
    };
}

/** A small archive with gyan.dev's layout, and what the patch knows of it. */
function smallArchive(t) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-ffmpeg-zip-'));
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    const folder = 'ffmpeg-9.1-essentials_build';
    fs.mkdirSync(path.join(work, folder, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(work, folder, 'LICENSE'), 'the licence');
    fs.writeFileSync(path.join(work, folder, 'README.txt'), 'the readme');
    fs.writeFileSync(path.join(work, folder, 'bin', 'ffmpeg.exe'), 'ffmpeg');
    fs.writeFileSync(path.join(work, folder, 'bin', 'ffplay.exe'), 'ffplay');
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
    execFileSync(tar, ['-a', '-cf', 'small.zip', folder], {
        cwd: work,
        windowsHide: true,
    });
    const bytes = fs.readFileSync(path.join(work, 'small.zip'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return { bytes, release: { ...RELEASE, bytes: bytes.length, sha256 } };
}

test('ffmpeg 9.1 comes from the releases of gyan.dev, by its published sum', () => {
    assert.deepEqual(RELEASE, {
        version: '9.1',
        url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
        bytes: 119467219,
        sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
        folder: 'ffmpeg-9.1-essentials_build',
    });
});

test(
    'the installed ffmpeg is that one, with its licence beside it',
    { skip: !onWindows },
    () => {
        const said = execFileSync(require('ffmpeg-static'), ['-version'], {
            encoding: 'utf8',
            windowsHide: true,
        });
        assert.match(
            said,
            /^ffmpeg version 9\.1-essentials_build-www\.gyan\.dev /
        );
        const licence = `${require('ffmpeg-static')}.LICENSE`;
        assert.match(
            fs.readFileSync(licence, 'utf8'),
            /GNU GENERAL PUBLIC LICENSE\s+Version 3/
        );
    }
);

test(
    'the package install goes through the checked download',
    { skip: !onWindows },
    (t) => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-ffmpeg-'));
        t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
        const binaryPath = path.join(folder, 'ffmpeg.exe');
        // The real install.js, its download replaced by one that fails.
        const stub = path.join(folder, 'stub.cjs');
        fs.writeFileSync(
            stub,
            `require(${JSON.stringify(PATCH)}).install = async (options) => {
                console.log('asked for ' + options.binaryPath);
                throw new Error('refused for the test');
            };`
        );
        const run = spawnSync(
            process.execPath,
            [`--import=${pathToFileURL(stub)}`, INSTALLER],
            {
                encoding: 'utf8',
                env: { ...process.env, FFMPEG_BIN: binaryPath },
                timeout: 30000,
                windowsHide: true,
            }
        );
        assert.equal(run.stdout.trim(), `asked for ${binaryPath}`);
        assert.match(run.stderr, /refused for the test/);
        // A failed download fails the install, instead of passing in silence.
        assert.equal(run.status, 1);
    }
);

test(
    'the archive it knows gives ffmpeg, its licence and its readme, nothing else',
    { skip: !onWindows },
    async (t) => {
        const { bytes, release } = smallArchive(t);
        const { folder, binaryPath, url } = await bench(t, (_, response) =>
            response.end(bytes)
        );
        await install({
            request,
            agent: false,
            binaryPath,
            release: { ...release, url },
        });
        assert.deepEqual(fs.readdirSync(folder).sort(), [
            'ffmpeg.exe',
            'ffmpeg.exe.LICENSE',
            'ffmpeg.exe.README',
        ]);
        assert.equal(fs.readFileSync(binaryPath, 'utf8'), 'ffmpeg');
        assert.equal(
            fs.readFileSync(`${binaryPath}.LICENSE`, 'utf8'),
            'the licence'
        );
    }
);

test(
    'an archive with one other byte is refused, and nothing of it stays',
    { skip: !onWindows },
    async (t) => {
        const { bytes, release } = smallArchive(t);
        const other = Buffer.concat([bytes, Buffer.from('\n')]);
        const { folder, binaryPath, url } = await bench(t, (_, response) =>
            response.end(other)
        );
        await assert.rejects(
            install({
                request,
                agent: false,
                binaryPath,
                release: { ...release, url },
            }),
            /ffmpeg 9\.1 refused: .* gave \d+ bytes, SHA-256 [0-9a-f]{64}; expected/
        );
        assert.deepEqual(fs.readdirSync(folder), []);
    }
);

test('a server without the archive, or one that cuts, fails the install', async (t) => {
    const answers = {
        missing: (_, response) => {
            response.statusCode = 404;
            response.end('no such release');
        },
        cut: (_, response) => {
            response.writeHead(200, { 'Content-Length': 1000 });
            response.write('half');
            setTimeout(() => response.destroy(), 50);
        },
    };
    for (const [name, answer] of Object.entries(answers)) {
        const { folder, binaryPath, url } = await bench(t, answer);
        await assert.rejects(
            install({
                request,
                agent: false,
                binaryPath,
                release: { ...RELEASE, url },
            }),
            name === 'missing' ? /HTTP 404/ : /aborted|Premature close/,
            name
        );
        assert.deepEqual(fs.readdirSync(folder), [], name);
    }
});
