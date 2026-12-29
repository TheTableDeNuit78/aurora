/**
 * A release is never signed with the public debug key without saying so.
 * JDK 17 and the Android SDK: `node mobile-shell/tests/release-key.mjs`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ANDROID = fileURLToPath(new URL('../android/', import.meta.url));
const DEBUG_KEY = `${ANDROID}app/debug.keystore`;
const KEY = {
    TVSHELL_KEYSTORE_PATH: DEBUG_KEY,
    TVSHELL_KEYSTORE_PASSWORD: 'x',
    TVSHELL_KEY_ALIAS: 'x',
    TVSHELL_KEY_PASSWORD: 'x',
};

/** The first task of a release build: the refusal comes before any compiling. */
function prepareRelease(key, ...options) {
    const env = { ...process.env, ...key };
    for (const name of Object.keys(KEY)) {
        if (!(name in key)) delete env[name];
    }
    const args = [':app:preReleaseBuild', '--console=plain', ...options];
    const run =
        process.platform === 'win32'
            ? spawnSync('cmd.exe', ['/c', 'gradlew.bat', ...args], {
                  cwd: ANDROID,
                  encoding: 'utf8',
                  env,
                  windowsHide: true,
              })
            : spawnSync('bash', ['gradlew', ...args], {
                  cwd: ANDROID,
                  encoding: 'utf8',
                  env,
              });
    assert.equal(run.error, undefined);
    return { status: run.status, output: run.stdout + run.stderr };
}

function refused(what, run, message) {
    assert.notEqual(run.status, 0, `${what}: the build went on`);
    assert.match(run.output, message, `${what}:\n${run.output.slice(-2000)}`);
    console.log(`ok - ${what}`);
}

refused(
    'no key: refused, the four variables named',
    prepareRelease({}),
    /il manque TVSHELL_KEYSTORE_PATH, TVSHELL_KEYSTORE_PASSWORD, TVSHELL_KEY_ALIAS, TVSHELL_KEY_PASSWORD/
);
const noAlias = { ...KEY };
delete noAlias.TVSHELL_KEY_ALIAS;
refused(
    'one variable forgotten: refused, that one named',
    prepareRelease(noAlias),
    /il manque TVSHELL_KEY_ALIAS\./
);
refused(
    'a path that leads nowhere: refused',
    prepareRelease({ ...KEY, TVSHELL_KEYSTORE_PATH: `${DEBUG_KEY}.absent` }),
    /TVSHELL_KEYSTORE_PATH ne m/
);
refused(
    'the test key and a real one at once: refused',
    prepareRelease(KEY, '-PtestKey'),
    /-PtestKey .* et TVSHELL_KEYSTORE_PATH/
);
const test = prepareRelease({}, '-PtestKey');
assert.equal(test.status, 0, test.output.slice(-2000));
console.log('ok - the test key, asked for: goes on');
const real = prepareRelease(KEY);
assert.equal(real.status, 0, real.output.slice(-2000));
console.log('ok - the four variables: goes on');
