// The page an exe serves to the phone, taken out of its archive, and Aurora started again (window 4, 23 Dec 2026,
// 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4), for phone-page-speed.mts. No dependency: a few lines read an archive of Electron's.
// Test: node --test tools/aurora-speed/phone-page.test.mjs
import fs from 'node:fs';
import path from 'node:path';

/** The folder of the archive the PC serves to the phone (electron-builder.json, « hosted-pwa »). */
export const PAGE_FOLDER = 'hosted-pwa';

/**
 * What the phone's browser runs before the page: `window.firstScreen`, the time of the first image that shows Aurora, its splash gone.
 * Text, never a function: tsx wraps a named function in a helper of its own (`__name`) that a browser does not have, the script died
 * without a word and the page was waited for 30 s (24 Dec 2026).
 */
export const FIRST_SCREEN = `new MutationObserver(() => {
    if (
        window.firstScreen ||
        !document.querySelector('app-root *') ||
        document.getElementById('initial-splash')
    )
        return;
    requestAnimationFrame(() => {
        window.firstScreen ??= performance.now();
    });
}).observe(document, { childList: true, subtree: true });`;

/**
 * Writes the phone's page of an exe into `to`, and says how many files it has.
 * An archive starts with four numbers: the 2nd is the size of what comes before the files (8 bytes aside), the 4th the length of
 * its table, in JSON; each file of the table has its size and its place after that.
 */
export function unpackPage(archive, to, folder = PAGE_FOLDER) {
    const fd = fs.openSync(archive, 'r');
    try {
        const head = Buffer.alloc(16);
        fs.readSync(fd, head, 0, 16, 0);
        const table = Buffer.alloc(head.readUInt32LE(12));
        fs.readSync(fd, table, 0, table.length, 16);
        const start = 8 + head.readUInt32LE(4);
        const page = JSON.parse(table.toString('utf8')).files[folder];
        if (!page?.files) throw new Error(`${archive} has no ${folder}`);
        let count = 0;
        const write = (node, dir) => {
            fs.mkdirSync(dir, { recursive: true });
            for (const [name, entry] of Object.entries(node.files)) {
                const file = path.join(dir, name);
                if (entry.files) {
                    write(entry, file);
                    continue;
                }
                if (entry.offset === undefined)
                    throw new Error(`${folder}/${name} is not in the archive`);
                const body = Buffer.alloc(entry.size);
                fs.readSync(fd, body, 0, body.length, start + +entry.offset);
                fs.writeFileSync(file, body);
                count += 1;
            }
        };
        write(page, to);
        return count;
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * Aurora starts: Electron gives every file of its archive the time its process started (asar-fs-wrapper.ts, `fakeTime`). A tag made
 * of a file's date so changes at each start, and the phone downloads everything again: the cause this lock watches.
 */
export function auroraStarts(page, at) {
    const when = new Date(at);
    for (const f of fs.readdirSync(page, {
        recursive: true,
        withFileTypes: true,
    }))
        if (f.isFile())
            fs.utimesSync(path.join(f.parentPath, f.name), when, when);
}
