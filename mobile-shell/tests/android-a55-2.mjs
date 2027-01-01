/** The rehearsal of the A55's session (3.34), window 8, 1 Jan 2027: never committed to master. Takes up to 600 s. */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const serial = process.argv[2];
if (!serial?.startsWith('emulator-') || !process.env.ANDROID_HOME) throw new Error('Set ANDROID_HOME and pass an emulator serial.');
const which = /-(\d)\.mjs$/.exec(process.argv[1])?.[1];
const parts = {"1":"screens","2":"live"}[which];
const openings = {}[which] ?? '2';
if (!parts) throw new Error(`Which part? ${process.argv[1]}`);
const bin = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const adb = (...args) => execFileSync(bin, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 1 << 26 }).trim();
const PREFS = '/data/data/aurora.app/shared_prefs/tvshell.xml';
// The machine of GitHub turned the switch on, as root: off again, or the three touches of the A55 would not be rehearsed.
const before = adb('shell', 'cat', PREFS);
const write = (text) => {
    const file = join(mkdtempSync(join(tmpdir(), 'aurora-a55-')), 'tvshell.xml');
    writeFileSync(file, text);
    adb('push', file, '/data/local/tmp/a55-prefs.xml');
    // « cat > » keeps the file's owner and its label.
    adb('shell', `cat /data/local/tmp/a55-prefs.xml > ${PREFS}; rm /data/local/tmp/a55-prefs.xml`);
};
if (!/name="webDebug" value="true"/.test(before)) throw new Error(`The switch was not on: ${before.slice(0, 300)}`);
write(before.replace('name="webDebug" value="true"', 'name="webDebug" value="false"'));
// The machine of GitHub cut Android's animations, and the page cuts its own with them (the red dots, the fades): a real phone has them.
const SCALES = ['animator_duration_scale', 'transition_animation_scale', 'window_animation_scale'];
const scales = SCALES.map((name) => adb('shell', 'settings', 'get', 'global', name));
const animate = (values) => SCALES.forEach((name, at) => adb('shell', 'settings', ...(values[at] === 'null' ? ['delete', 'global', name] : ['put', 'global', name, values[at]])));
animate(SCALES.map(() => '1'));

const MOUSE = { id: 1, command: 'register', name: 'Synthetic mouse', vid: 6353, pid: 11328, bus: 'usb', descriptor: [5, 1, 9, 2, 161, 1, 9, 1, 161, 0, 5, 9, 25, 1, 41, 3, 21, 0, 37, 1, 149, 3, 117, 1, 129, 2, 149, 1, 117, 5, 129, 3, 5, 1, 9, 48, 9, 49, 21, 129, 37, 127, 117, 8, 149, 2, 129, 6, 192, 192] };
const mouse = spawn(bin, ['-s', serial, 'shell', `(echo '${JSON.stringify(MOUSE)}'; sleep 900) | hid - 2>&1`], { stdio: ['ignore', 'pipe', 'pipe'] });
mouse.stdout.on('data', (data) => console.log(`SEEN hid : ${String(data).trim().slice(0, 300)}`));
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1');
await new Promise((done) => setTimeout(done, 6000));
console.log(`SEEN la fausse souris branchée : ${/Synthetic mouse/.test(adb('shell', 'dumpsys', 'input'))}`);
try {
    const session = fileURLToPath(new URL('../tools/measure-a55-session.mjs', import.meta.url));
    const played = spawnSync(process.execPath, [session, serial, openings, parts], { encoding: 'utf8', timeout: 560000, maxBuffer: 1 << 26 });
    // GitHub keeps 3800 characters of it: whole, it goes by pieces (paquets.cjs).
    appendFileSync(join(tmpdir(), 'aurora-a55-entier.txt'), `=== android-a55-${which} (${parts}), ${played.status ?? played.signal}\n${played.stdout}\n${played.stderr}\n`);
    console.log(played.stdout);
    if (played.stderr) console.log(`SEEN stderr : ${played.stderr.trim().replace(/\s*\n\s*/g, ' | ').slice(0, 900)}`);
    const failed = played.stdout.split('\n').filter((line) => /RATÉ|ARRÊTÉE|PAS JOUÉE/.test(line)).join('\n');
    if (played.status !== 0) throw new Error(`The session ends with ${played.status ?? played.signal}\n${failed.slice(0, 2400)}`);
} finally {
    // The next step of GitHub reads the page by that door.
    adb('shell', 'am', 'force-stop', 'aurora.app');
    animate(scales);
    write(before);
    // Its input closed, the mouse is unplugged; the keyboard hides again beside a real one.
    mouse.kill();
    adb('shell', 'settings', 'delete', 'secure', 'show_ime_with_hard_keyboard');
}
