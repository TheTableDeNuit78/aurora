/**
 * The screens the desktop app serves to a phone (`hosted-pwa/` in the package)
 * are the desktop's own screens (`web/`): `web:build:production` and
 * `web:build:pwa` compile the same sources with the same options, and only
 * their `<base href>` differs. The desktop loads its page from a file, so its
 * base is `./`; the phone gets it from the PC's server, under `/`.
 *
 * The exe used to compile everything a second time for that one line (48 s of
 * the 117 s of an exe, 21 Dec 2026). This copies the production build and
 * writes the other base. `electron-package-identity.test.mjs` fails the day
 * the two configurations stop being the same.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP_BASE = '<base href="./"';
const PHONE_BASE = '<base href="/"';
const LICENSES = '3rdpartylicenses.txt';

/**
 * Lays `<hostedDir>/browser` as `web:build:pwa` lays it: the page and its
 * files under `browser`, the licenses beside it. Files of an earlier build are
 * removed first: their names carry a hash, so they would pile up.
 */
export function buildHostedPwaFromWeb(webDir, hostedDir) {
    const indexPath = path.join(webDir, 'index.html');
    const index = fs.readFileSync(indexPath, 'utf8');
    // The phone's build, an e2e build or a page without a base: not the
    // desktop's production build, so nothing is written.
    if (index.split(DESKTOP_BASE).length !== 2) {
        throw new Error(
            `${indexPath} is not the desktop build (one ${DESKTOP_BASE}> expected): run nx run web:build first.`
        );
    }
    const files = fs.readdirSync(webDir);
    if (!files.some((file) => /^main-[\w-]+\.js$/.test(file))) {
        throw new Error(
            `${webDir} carries no hashed main bundle: this is not a production build.`
        );
    }

    const browserDir = path.join(hostedDir, 'browser');
    fs.rmSync(hostedDir, { recursive: true, force: true });
    fs.mkdirSync(browserDir, { recursive: true });
    for (const file of files) {
        fs.cpSync(
            path.join(webDir, file),
            path.join(file === LICENSES ? hostedDir : browserDir, file),
            { recursive: true }
        );
    }
    fs.writeFileSync(
        path.join(browserDir, 'index.html'),
        index.replace(DESKTOP_BASE, PHONE_BASE)
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const apps = path.join(process.cwd(), 'dist', 'apps');
    const hostedDir = path.join(apps, 'hosted-pwa');
    buildHostedPwaFromWeb(path.join(apps, 'web'), hostedDir);
    console.log(`The phone's screens are laid in ${hostedDir}.`);
}
