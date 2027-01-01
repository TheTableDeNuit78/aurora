/** The player's code, prepared as it arrives: `node mobile-shell/scripts/ready-player-code.mjs <www>`.
 *
 * Chrome prepares a function the first time it runs. The first channel opened runs the player's and Live's
 * all at once: 123 ms of a tap on a slow phone, 26 for the next channel. This mark at the top of a file asks
 * for all of it while the file loads, at rest, long before the tap. bundle-pwa.sh runs this, for the phone
 * alone.
 *
 * Never on a file the home page waits for: opening the app would pay for it.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MARK = '//# allFunctionsCalledOnLoad\n';
/** What names the files to mark, in the page built: the player, its HLS engine, Live's channels. */
const PLAYER = [
    'live-player-phone-back',
    'hlsManifestParsed',
    'live-channel-tiles',
];
/** What the router shows first: the frame, then the home page. */
const HOME = ['WorkspaceShellComponent', 'WorkspaceDashboardRailsComponent'];

const IMPORTED = /(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g;
const ASKED =
    /import\(\s*["'`]\.\/([\w.-]+\.js)["'`]\s*\)((?:\.then\([^()]*\))*)/g;

/** The files the home page waits for. `files`: each script's text, by its name. */
export function homeFiles(files, index) {
    const first = [...index.matchAll(/["'/]([\w.-]+\.js)["']/g)]
        .map(([, name]) => name)
        .filter((name) => files.has(name));
    assert.ok(first.length, 'index.html names no script');
    const home = new Set();
    const follow = (name) => {
        if (home.has(name) || !files.has(name)) return;
        home.add(name);
        for (const [, next] of files.get(name).matchAll(IMPORTED)) follow(next);
    };
    first.forEach(follow);
    const asked = [...home].flatMap((name) => [
        ...files.get(name).matchAll(ASKED),
    ]);
    for (const page of HOME) {
        const found = asked.filter(([, , then]) => then.includes(`.${page})`));
        assert.ok(found.length, `no script opens ${page}: renamed?`);
        for (const [, name] of found) follow(name);
    }
    return home;
}

/** The names to mark. Refuses when part of the player is nowhere, or only where the home page waits. */
export function playerFiles(files, index) {
    const home = homeFiles(files, index);
    const marked = new Set();
    for (const sign of PLAYER) {
        const held = [...files].filter(([, text]) => text.includes(sign));
        assert.ok(held.length, `no script holds ${sign}: renamed?`);
        const later = held.filter(([name]) => !home.has(name));
        assert.ok(
            later.length,
            `the home page now waits for ${sign} (${held[0][0]})`
        );
        for (const [name] of later) marked.add(name);
    }
    return [...marked].sort();
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    const www = process.argv[2];
    assert.ok(www, 'usage: ready-player-code.mjs <www>');
    const files = new Map(
        readdirSync(www)
            .filter((name) => name.endsWith('.js'))
            .map((name) => [name, readFileSync(join(www, name), 'utf8')])
    );
    const names = playerFiles(
        files,
        readFileSync(join(www, 'index.html'), 'utf8')
    );
    for (const name of names) {
        const text = files.get(name);
        if (!text.startsWith(MARK)) writeFileSync(join(www, name), MARK + text);
    }
    console.log(
        `player's code prepared as it arrives: ${names
            .map((n) => `${n} (${Math.round(files.get(n).length / 1024)} KB)`)
            .join(', ')}`
    );
}
