/**
 * Reads a built phone app and refuses what must never ship in it: a right or a
 * service nobody chose, IPTVnator's name or logo (TRADEMARK.md), a licence
 * left out, a way for the accounts to leave the phone, a library the next
 * phones could not open.
 *
 *   node mobile-shell/tools/check-apk.mjs <app.apk> [--aapt2 <path>]
 *
 * Exit 0: nothing to refuse. 1: refused, one line per reason. 2: unreadable.
 * What is allowed, each with its reason: apk-rights.json. IPTVnator's
 * pictures, as fingerprints: iptvnator-art.json (tv-shell/ is not always here).
 * The manifest is read by Google's own aapt2, found in ANDROID_HOME.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import sharp from 'sharp';

/**
 * Play Protect blocks an app that may ask for one of these and does not come from the Play Store:
 * https://developers.google.com/android/play-protect/warning-dev-guidance
 * The SMS are asked for as a right; the other two are what a service says Android alone may call it by.
 */
const BLOCKED =
    'Google bloque l’app dès la pose, hors du Play Store (celle du 29 déc. 2026)';
/** Refused even when apk-rights.json allows them. */
const NEVER = {
    'android.permission.RECEIVE_SMS': BLOCKED,
    'android.permission.READ_SMS': BLOCKED,
    'android.permission.BIND_ACCESSIBILITY_SERVICE': BLOCKED,
    'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE': BLOCKED,
    'android.permission.REQUEST_INSTALL_PACKAGES':
        'Google bloque une app qui peut en installer d’autres',
    'android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION':
        'Google bloque une app qui peut en installer d’autres',
    'android.permission.WAKE_LOCK':
        'elle tiendrait le téléphone éveillé ; un film n’en a pas besoin',
};
const NOTICES = 'assets/tvshell/THIRD-PARTY-NOTICES.txt';
const APACHE = 'assets/tvshell/APACHE-2.0.txt';
const WEB_NOTICES = 'assets/www/3rdpartylicenses.txt';

/**
 * Every file of the app, by its path. An APK is a zip. `weights` takes what
 * each one weighs in it, compressed.
 */
export function readZip(buffer, weights = new Map()) {
    const end = buffer.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    if (end < 0) throw new Error('ce fichier n’est pas une app Android');
    const files = new Map();
    let at = buffer.readUInt32LE(end + 16);
    for (let left = buffer.readUInt16LE(end + 10); left > 0; left--) {
        if (buffer.readUInt32LE(at) !== 0x02014b50) {
            throw new Error('la liste des fichiers de l’app est abîmée');
        }
        const method = buffer.readUInt16LE(at + 10);
        const packedSize = buffer.readUInt32LE(at + 20);
        const size = buffer.readUInt32LE(at + 24);
        const nameEnd = at + 46 + buffer.readUInt16LE(at + 28);
        const name = buffer.toString('utf8', at + 46, nameEnd);
        const local = buffer.readUInt32LE(at + 42);
        const start =
            local +
            30 +
            buffer.readUInt16LE(local + 26) +
            buffer.readUInt16LE(local + 28);
        const packed = buffer.subarray(start, start + packedSize);
        const data =
            method === 8
                ? inflateRawSync(packed)
                : method === 0
                  ? packed
                  : null;
        if (data?.length !== size) throw new Error(`${name} ne se lit pas`);
        if (!name.endsWith('/')) {
            files.set(name, data);
            weights.set(name, packedSize);
        }
        at =
            nameEnd +
            buffer.readUInt16LE(at + 30) +
            buffer.readUInt16LE(at + 32);
    }
    return files;
}

/** The tree `aapt2 dump xmltree` prints: `E:` a tag, `A:` its attributes. */
export function readManifest(text) {
    const root = { tag: '', attributes: {}, children: [] };
    const open = [{ indent: -1, node: root }];
    for (const line of text.split(/\r?\n/)) {
        const [, spaces, kind, rest] = /^( *)([EA]): (.*)$/.exec(line) ?? [];
        if (kind === 'A') {
            const [, name, value] =
                /^(?:[^\s="]*:)?([\w-]+)(?:\(0x[\da-f]+\))?=(.*)$/i.exec(
                    rest
                ) ?? [];
            if (!name) throw new Error(`le manifeste dit « ${rest} »`);
            open.at(-1).node.attributes[name] = value
                .replace(/ \(Raw: ".*"\)$/, '')
                .replace(/^"(.*)"$/, '$1');
        } else if (kind === 'E') {
            while (open.at(-1).indent >= spaces.length) open.pop();
            const tag = rest.replace(/ \(line=\d+\)$/, '');
            const node = { tag, attributes: {}, children: [] };
            open.at(-1).node.children.push(node);
            open.push({ indent: spaces.length, node });
        }
    }
    const manifest = root.children.find(({ tag }) => tag === 'manifest');
    if (!manifest?.attributes.package) {
        throw new Error('le manifeste de l’app ne se lit pas');
    }
    return manifest;
}

function judgeManifest(manifest, rights) {
    const refusals = [];
    const id = manifest.attributes.package;
    const named = (nodes) =>
        nodes.map(({ attributes }) => attributes.name ?? '?');
    const application = manifest.children.find(
        ({ tag }) => tag === 'application'
    ) ?? { attributes: {}, children: [] };

    if (/iptv/i.test(id)) {
        refusals.push(`l’identifiant ${id} dit ce qu’est l’app à chaque site`);
    }
    const asked = named(
        manifest.children.filter(({ tag }) => tag.startsWith('uses-permission'))
    );
    for (const name of asked) {
        if (NEVER[name]) refusals.push(`permission ${name} : ${NEVER[name]}`);
        else if (!rights.permissions[name]) {
            refusals.push(`permission ${name} : pas dans apk-rights.json`);
        }
    }
    if (!asked.includes('android.permission.INTERNET')) {
        refusals.push('pas de permission INTERNET : l’app ne lirait rien');
    }
    for (const [tag, allowed] of [
        ['service', rights.services],
        ['receiver', rights.receivers],
        ['provider', rights.providers],
    ]) {
        for (const name of named(
            application.children.filter((node) => node.tag === tag)
        )) {
            if (!allowed[name]) {
                refusals.push(`${tag} ${name} : pas dans apk-rights.json`);
            }
        }
    }
    for (const { attributes, children } of application.children) {
        const open =
            attributes.exported === 'true' ||
            (attributes.exported === undefined &&
                children.some(({ tag }) => tag === 'intent-filter'));
        if (open && !rights.exported[attributes.name]) {
            refusals.push(
                `${attributes.name} est ouvert aux autres apps du téléphone`
            );
        }
        if (NEVER[attributes.permission]) {
            refusals.push(
                `${attributes.name} : ${attributes.permission}, ${NEVER[attributes.permission]}`
            );
        }
        const guard = rights.guards[attributes.name];
        if (guard && attributes.permission !== guard) {
            refusals.push(`${attributes.name} n’est plus réservé par ${guard}`);
        }
    }
    const { attributes } = application;
    if (attributes.debuggable === 'true') {
        refusals.push(
            'l’app est « debuggable » : ses données se liraient par USB'
        );
    }
    if (attributes.allowBackup !== 'false') {
        refusals.push('allowBackup : les comptes partiraient chez Google');
    }
    for (const rule of ['dataExtractionRules', 'fullBackupContent']) {
        if (!attributes[rule]?.startsWith('@')) {
            refusals.push(`${rule} manque : une copie sortirait du téléphone`);
        }
    }
    if (attributes.hasFragileUserData !== 'true') {
        refusals.push(
            'hasFragileUserData manque : Android effacerait sans demander'
        );
    }
    const space = attributes.manageSpaceActivity?.replace(/^\./, `${id}.`);
    if (space && !named(application.children).includes(space)) {
        refusals.push(
            `« Gérer l’espace » ouvre ${space}, que l’app n’a pas : Android grise le bouton`
        );
    }
    const unused = Object.keys(rights.permissions).filter(
        (name) => !asked.includes(name)
    );
    return {
        refusals,
        facts: [
            `${id} ${manifest.attributes.versionName ?? '?'}, numéro ${manifest.attributes.versionCode ?? '?'}`,
            `permissions : ${asked.join(', ') || 'aucune'}`,
            ...(unused.length
                ? [`permise mais pas demandée : ${unused.join(', ')}`]
                : []),
        ],
    };
}

/** Where it looks for a newer one: an address of build.gradle, GitHub's or the simulated phone's. */
function judgeUpdate(manifest, gradle) {
    const address = manifest.children
        .find(({ tag }) => tag === 'application')
        ?.children.find(
            ({ tag, attributes }) =>
                tag === 'meta-data' && attributes.name === 'aurora.update'
        )?.attributes.value;
    const known = [...gradle.matchAll(/^def \w+Address = '(.+)'$/gm)].map(
        ([, one]) => one
    );
    return {
        trial:
            address !== undefined &&
            address === /^def trialAddress = '(.+)'$/m.exec(gradle)?.[1],
        facts: [`cherche une version plus neuve : ${address ?? 'nulle part'}`],
        refusals: known.includes(address)
            ? []
            : [
                  `elle cherche une version plus neuve ailleurs : ${address ?? 'nulle part'}`,
              ],
    };
}

/**
 * The name, in the code and the resources whatever its case, in the page as it
 * shows: the page keeps its data under « iptvnator » keys, and renaming those
 * would empty it. The licences must say it.
 */
function judgeName(files) {
    const refusals = [];
    for (const [path, data] of files) {
        if (path === NOTICES || path === WEB_NOTICES) continue;
        const inPage = path.startsWith('assets/');
        const name = inPage ? /IPTV[- ]?[Nn]ator/ : /iptv[- ]?nator/i;
        // Without its zero bytes, a UTF-16 text reads like the others.
        const text = data
            .toString('latin1')
            .replaceAll('\0', '')
            .replaceAll(
                inPage ? 'X-IPTVnator-Instance-Id' : '__IPTVNATOR_CONFIG__',
                ''
            );
        const found = name.exec(text);
        if (name.test(path)) refusals.push(`le fichier ${path} porte ce nom`);
        else if (found) {
            const around = text
                .slice(Math.max(0, found.index - 30), found.index + 40)
                .replace(/[^\x20-\x7e]+/g, ' ');
            refusals.push(`${path} dit « ${around.trim()} »`);
        }
    }
    return refusals;
}

/** The libraries of a build.gradle that ship in the app. */
export function readLibraries(gradle) {
    return [
        ...gradle.matchAll(/^\s*(?:implementation|api|runtimeOnly)\b(.*)$/gm),
    ]
        .map(([, rest]) => rest.trim())
        .filter((rest) => !/^\(?\s*project\b/.test(rest))
        .map((rest) => {
            const [, library, version] =
                /['"]([^:'"]+:[^:'"]+):([^:'"@]+)['"]/.exec(rest) ?? [];
            return { library: library ?? rest, version: version ?? '?' };
        });
}

function judgeNotices(files, licence, gradle) {
    const refusals = [];
    const plain = (text) => text.replace(/\s+/g, ' ').trim();
    const notices = plain(files.get(NOTICES)?.toString('utf8') ?? '');
    if (!plain(licence) || !notices.includes(plain(licence))) {
        refusals.push(
            'la licence d’IPTVnator (LICENSE.md) n’est pas dans l’app'
        );
    }
    for (const { library, version } of readLibraries(gradle)) {
        if (!notices.includes(`${version} (${library})`)) {
            refusals.push(`la notice ne dit pas « ${version} (${library}) »`);
        }
    }
    for (const path of [APACHE, WEB_NOTICES]) {
        if (!files.get(path)?.length) refusals.push(`${path} manque`);
    }
    return refusals;
}

/** A native library (ELF, 64 bits): what it asks Android to map, header by header. */
function readParts(library) {
    if (library.toString('latin1', 0, 5) !== '\x7fELF\x02') return [];
    const number = (at) => Number(library.readBigUInt64LE(at));
    return Array.from({ length: library.readUInt16LE(56) }, (_, i) => {
        const at = number(32) + i * library.readUInt16LE(54);
        const start = number(at + 16);
        return {
            type: library.readUInt32LE(at),
            start,
            end: start + number(at + 40),
            align: number(at + 48),
        };
    });
}

/**
 * A phone may hand its memory out by 16 KB, where a library made for 4 KB does
 * not open. Google's rules: https://developer.android.com/guide/practices/page-sizes
 */
function judgePages(files, apk) {
    const PAGE = 16 * 1024;
    const MAPPED = 1;
    const LOCKED = 0x6474e552; // GNU_RELRO: read-only once the library is linked
    const libraries = [...files].filter(([path]) => /^lib\/.+\.so$/.test(path));
    const refusals = libraries.flatMap(([path, data]) => {
        const parts = readParts(data);
        const mapped = parts.filter(({ type }) => type === MAPPED);
        if (!mapped.length) return [`${path} n’est pas fait pour 64 bits`];
        const said = [];
        if (mapped.some(({ align }) => align < PAGE)) {
            said.push(`${path} est fait pour des pages de 4 Ko, pas de 16`);
        }
        const shared = parts.some(
            ({ type, start, end }) =>
                type === LOCKED &&
                end % PAGE !== 0 &&
                !mapped.some((part) => part.start <= start && part.end === end)
        );
        if (shared) {
            said.push(`${path} écrit dans une page de 16 Ko verrouillée`);
        }
        // Not compressed, it is read in the app itself, by whole pages.
        if (
            data.buffer === apk.buffer &&
            (data.byteOffset - apk.byteOffset) % PAGE !== 0
        ) {
            said.push(`${path} est rangé de travers pour des pages de 16 Ko`);
        }
        return said;
    });
    return {
        refusals,
        facts: [
            `morceaux natifs lus, pour des pages de 16 Ko : ${libraries.length}`,
        ],
    };
}

/**
 * Of each @font-face, the page opens the first font alone: the others are for
 * older engines, and bundle-pwa.sh leaves them out. That one missing, the text
 * would show in another font, and nothing would say it.
 */
function judgeFonts(files) {
    const refusals = [];
    let asked = 0;
    for (const [path, data] of files) {
        if (!/^assets\/www\/.+\.(?:css|html)$/.test(path)) continue;
        const faces = data.toString('utf8').match(/@font-face\s*\{[^}]*\}/g);
        for (const face of faces ?? []) {
            const [, first] = /url\(["']?([^"')?#]+)/.exec(face) ?? [];
            if (!first || /^(?:data|https?):/.test(first)) continue;
            const font = posix.join(posix.dirname(path), first);
            asked++;
            if (!files.has(font)) {
                refusals.push(`la police ${font} manque : ${path} la demande`);
            }
        }
    }
    return { refusals, facts: [`polices que la page demande : ${asked}`] };
}

/** bundle-pwa.sh leaves out the icons the page names nowhere, and only those. */
function judgeIcons(files) {
    const asked = new Set();
    for (const [path, data] of files) {
        if (!/^assets\/www\/.+\.(?:js|css|html|webmanifest)$/.test(path)) {
            continue;
        }
        const named = data.toString('latin1').match(/assets\/icons\/[\w.-]+/g);
        for (const icon of named ?? []) asked.add(`assets/www/${icon}`);
    }
    return {
        refusals: [...asked]
            .filter((icon) => !files.has(icon))
            .map((icon) => `l’icône ${icon} manque : la page la demande`),
        facts: [`icônes que la page demande : ${asked.size}`],
    };
}

const isPicture = (data) =>
    /^(\x89PNG|\xff\xd8\xff|GIF8|RIFF[^]{4}WEBP)/.test(
        data.toString('latin1', 0, 12)
    );

/** A picture without its empty edges, on grey, tiny: resizing or recompressing
 *  it changes nothing here. */
export async function fingerprint(picture, size) {
    const { data, info } = await sharp(picture)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    let [left, top, right, bottom] = [info.width, info.height, -1, -1];
    for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
            if (data[(y * info.width + x) * 4 + 3] <= 16) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
    }
    if (right < 0) return null;
    return sharp(data, {
        raw: { width: info.width, height: info.height, channels: 4 },
    })
        .extract({
            left,
            top,
            width: right - left + 1,
            height: bottom - top + 1,
        })
        .resize(size, size, { fit: 'fill' })
        .flatten({ background: '#808080' })
        .removeAlpha()
        .raw()
        .toBuffer();
}

async function judgePictures(files, art) {
    const refusals = [];
    const theirs = Object.entries(art.pictures).map(([name, base64]) => [
        name,
        Buffer.from(base64, 'base64'),
    ]);
    const pictures = [...files].filter(([, data]) => isPicture(data));
    for (const [path, data] of pictures) {
        const ours = await fingerprint(data, art.size).catch(() => undefined);
        if (ours === undefined) refusals.push(`l’image ${path} ne se lit pas`);
        if (!ours) continue;
        const near = theirs.find(
            ([, their]) =>
                their.reduce((sum, v, i) => sum + Math.abs(v - ours[i]), 0) /
                    their.length <
                art.refusedUnder
        );
        if (near) refusals.push(`${path} est le logo d’IPTVnator (${near[0]})`);
    }
    return {
        refusals,
        facts: [
            `images comparées au logo d’IPTVnator : ${pictures.length} (un dessin en XML ne se compare pas)`,
        ],
    };
}

/** What tells which part grew, the day the app is over its ceiling. */
const PARTS = [
    ['la page', /^assets\/www\//],
    ['les morceaux natifs', /^lib\//],
    ['le code', /^[^/]+\.dex$/],
];

/**
 * Compressed, as the phone downloads them. The rest: its pictures, its texts,
 * its signature, the empty bytes between; all four add up to the app.
 */
function weigh(weights, total) {
    const parts = PARTS.map(([part, where]) => {
        const inside = [...weights].filter(([path]) => where.test(path));
        return [part, inside.reduce((sum, [, bytes]) => sum + bytes, 0)];
    });
    const rest = parts.reduce((left, [, bytes]) => left - bytes, total);
    const said = [...parts, ['le reste', rest]].map(
        ([part, bytes]) => `${part} ${bytes}`
    );
    return `dedans, compressé, en octets : ${said.join(', ')}`;
}

/** All of it: what the app holds, and why it is refused (empty: it is not). */
export async function check({ apk, manifest, rights, art, licence, gradle }) {
    const weights = new Map();
    const files = readZip(apk, weights);
    const read = readManifest(manifest);
    const update = judgeUpdate(read, gradle);
    const declared = judgeManifest(read, {
        ...rights,
        permissions: {
            ...rights.permissions,
            ...(update.trial && rights.trialPermissions),
        },
        exported: {
            ...rights.exported,
            ...(update.trial && rights.trialExported),
        },
    });
    const pages = judgePages(files, apk);
    const fonts = judgeFonts(files);
    const icons = judgeIcons(files);
    const pictures = await judgePictures(files, art);
    const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} Mo`;
    const { maxBytes } = rights;
    return {
        facts: [
            ...declared.facts,
            ...update.facts,
            `${megabytes(apk.length)} (${apk.length} octets), ${files.size} fichiers, ${maxBytes ? `${megabytes(maxBytes)} au plus` : 'plafond pas encore posé'}`,
            weigh(weights, apk.length),
            ...pages.facts,
            ...fonts.facts,
            ...icons.facts,
            ...pictures.facts,
        ],
        refusals: [
            ...declared.refusals,
            ...update.refusals,
            ...judgeName(files),
            ...judgeNotices(files, licence, gradle),
            ...pages.refusals,
            ...fonts.refusals,
            ...icons.refusals,
            ...pictures.refusals,
            // The ceiling is the signed app's, built on the PC: the trial one,
            // built on GitHub, weighs up to 8 KB more or less, same code.
            ...(maxBytes && !update.trial && apk.length > maxBytes
                ? [
                      `${megabytes(apk.length)}, au-dessus de ${megabytes(maxBytes)}`,
                  ]
                : []),
        ],
    };
}

/** What the check compares an app with, read in the repository. */
export function readReferences() {
    const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
    return {
        rights: JSON.parse(read('apk-rights.json')),
        art: JSON.parse(read('iptvnator-art.json')),
        licence: read('../../LICENSE.md'),
        gradle: `${read('../android/app/build.gradle')}\n${read('../android/backend/build.gradle')}`,
    };
}

/** The newest aapt2 of the Android tools. */
export function findAapt2() {
    const home = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
    const folder = join(home ?? '', 'build-tools');
    if (!home || !existsSync(folder)) return undefined;
    const tool = process.platform === 'win32' ? 'aapt2.exe' : 'aapt2';
    return readdirSync(folder)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .map((version) => join(folder, version, tool))
        .findLast((path) => existsSync(path));
}

async function main(args) {
    const at = args.indexOf('--aapt2');
    const [, given] = at < 0 ? [] : args.splice(at, 2);
    const aapt2 = given ?? findAapt2();
    if (args.length !== 1) {
        throw new Error('usage : check-apk.mjs <app.apk> [--aapt2 <chemin>]');
    }
    if (!aapt2) throw new Error('aapt2 introuvable : ANDROID_HOME, ou --aapt2');
    const apk = readFileSync(args[0]);
    const manifest = execFileSync(
        aapt2,
        ['dump', 'xmltree', '--file', 'AndroidManifest.xml', args[0]],
        { encoding: 'utf8', windowsHide: true }
    );
    const verdict = await check({ apk, manifest, ...readReferences() });
    for (const fact of verdict.facts) console.log(fact);
    for (const refusal of verdict.refusals) console.log(`REFUS : ${refusal}`);
    const count = verdict.refusals.length;
    console.log(count ? `App REFUSÉE (${count})` : 'App juste');
    return count ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main(process.argv.slice(2)).then(
        (code) => (process.exitCode = code),
        (error) => {
            console.error(`App pas lue : ${error.message}`);
            process.exitCode = 2;
        }
    );
}
