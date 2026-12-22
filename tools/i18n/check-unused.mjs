#!/usr/bin/env node
/**
 * Fails when en.json holds a text that no production code can show: the
 * reverse of check-usage.mjs. Such texts pile up unseen, each one translated,
 * shipped and reviewed for nothing (3R-TRADUCTIONS-MORTES-F4: some 300).
 *
 * The production `.ts` and `.html` files are read with comments removed, a
 * component and its template as one. A key is used when they write it whole,
 * or in pieces that fit together:
 *
 * - a start, then a hole: `'A.B.' + x`, `` `A.B_${x}` ``, `'A.B.'` alone. What
 *   fills the hole must be a word the code writes somewhere, case included
 *   (`expired`, `no-device`), or in any case when the start's file calls
 *   `toUpperCase()`. The file may add a middle of its own
 *   (`` this.text(`ROWS.${row}`) ``), or cut the word from the end of another
 *   key (`lastIndexOf('.')`);
 * - a literal, then tails: `'A.B' + '.TITLE'`, `` `${keys}_ONE` ``. The tails
 *   count wherever they are written, since a group is often handed to another
 *   file. A tail that is a mere hole (`` `${keys}.${name}` ``) says nothing
 *   about its group, so it counts only beside it: in the file that writes the
 *   group, or that uses its constant. So does any tail for a one-word literal,
 *   as `'HOME'` or `'EPG'` most often name something else than texts;
 * - a property the main process reads: `NATIVE.ALL_FILES` is `.allFiles` there
 *   (native-strings.ts), and `TRAY.OPEN` is `.TRAY.OPEN`.
 *
 * In doubt, a key is used. The check cannot follow a key whose pieces are all
 * built at run time: write its start, or name it in KEPT_KEYS with the reason.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectLeaves } from './check-drift.mjs';
import {
    EN_PATH,
    listSourceFiles,
    REPO_ROOT,
    stripComments,
} from './check-usage.mjs';

/** Every project whose code reads apps/web/src/assets/i18n. */
export const SOURCE_ROOTS = [
    'apps/web/src',
    'apps/electron-backend/src',
    'libs',
];

/**
 * Texts no code shows and that stay all the same, with the reason. One that is
 * shown again, or that left en.json, must leave this list too: the check says
 * so.
 */
export const KEPT_KEYS = new Map([
    ['CAST.SEARCHING', 'casting to the TV is on hold: its texts wait with it'],
]);

/** Blocks the main process reads by property, and how it names a text. */
const PROPERTY_NAMESPACES = new Map([
    ['NATIVE', camelCase],
    ['APP_MENU', camelCase],
    ['TRAY', (name) => `TRAY.${name}`],
]);

const KEY = '[A-Z][A-Z0-9_]*(?:\\.[A-Za-z0-9_-]+)*';
const LITERAL = new RegExp(`(['"\`])(${KEY}\\.?)\\1`, 'g');
/** `A.B.${x}`, and `A.B.${x}.TITLE` whose end is written too. */
const TEMPLATE = new RegExp(
    `\`(${KEY}\\.?)\\$\\{(?:[^\`{}]*\\}([^\`$]*)\`)?`,
    'g'
);
const QUOTED_TAIL = /(['"`])([._][A-Za-z0-9_.-]*)\1/g;
const TEMPLATE_TAIL = /\}([._][A-Za-z0-9_.-]*)(?=`|\$\{)/g;
/** A word, unless it ends a key or a property path. */
const WORD = /(?<![\w$-])(?<!(?<!\.\.)\.)[\w-]+/g;
const PROPERTY = /\.\s*((?:TRAY\??\.)?[A-Za-z]\w*)/g;
const CONSTANT = new RegExp(
    `(\\w+)\\s*(?::[^=\\n]+)?=\\s*(['"\`])(${KEY})\\2`,
    'g'
);
const SEPARATOR = /[._]/;
const ENDS_OPEN = /[._]$/;
/** A tail that anything can follow, after nothing of its own. */
const isHole = (tail) => tail === '.' || tail === '_';

function camelCase(name) {
    return name
        .toLowerCase()
        .replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
}

const upperWord = (word) => word.toUpperCase().replaceAll('-', '_');

/** Everything a template or a TypeScript source writes that can make a key. */
export function readPieces(source, kind) {
    const code = stripComments(source, kind);
    const pieces = {
        literals: new Set(),
        starts: [],
        tails: new Set(),
        words: new Set(code.match(WORD)),
        properties: new Set(),
        constants: new Map(),
        upper: code.includes('.toUpperCase()'),
        cuts: code.includes(`lastIndexOf('.')`),
    };
    for (const [, , text] of code.matchAll(LITERAL)) {
        if (ENDS_OPEN.test(text)) pieces.starts.push({ start: text });
        else pieces.literals.add(text);
    }
    // An end written after a start is that start's own, no tail for others.
    const rest = code.replace(TEMPLATE, (template, start, end) => {
        if (start.includes('.')) pieces.starts.push({ start, end });
        return end === undefined ? template : '';
    });
    for (const [, , tail] of code.matchAll(QUOTED_TAIL)) {
        pieces.tails.add(tail);
    }
    for (const [, tail] of rest.matchAll(TEMPLATE_TAIL)) {
        pieces.tails.add(tail);
    }
    for (const [, name] of code.matchAll(PROPERTY)) {
        pieces.properties.add(name.replace('?', ''));
    }
    for (const [, name, , text] of code.matchAll(CONSTANT)) {
        pieces.constants.set(text, name);
    }
    return pieces;
}

/** A component's class and its template, read as one file. */
export function mergePieces(parts) {
    const union = (field) => new Set(parts.flatMap((part) => [...part[field]]));
    return {
        literals: union('literals'),
        starts: parts.flatMap((part) => part.starts),
        tails: union('tails'),
        words: union('words'),
        properties: union('properties'),
        constants: new Map(parts.flatMap((part) => [...part.constants])),
        upper: parts.some((part) => part.upper),
        cuts: parts.some((part) => part.cuts),
    };
}

/** What the code beside a start or a literal can complete it with. */
function besides(files, sharedTails) {
    return {
        tails: new Set([
            ...files.flatMap((file) => [...file.tails]),
            ...sharedTails,
        ]),
        middles: files.flatMap((file) => file.starts.map(({ start }) => start)),
        upper: files.some((file) => file.upper),
        cuts: files.some((file) => file.cuts),
    };
}

/** Puts the files' pieces together: what any of them can ask for. */
export function assemble(files) {
    const all = mergePieces(files);
    const tails = [...all.tails].filter((tail) => !isHole(tail));
    const written = {
        words: all.words,
        upperWords: new Set([...all.words].map(upperWord)),
        lastNames: new Set(
            [...all.literals].map((text) => text.split('.').at(-1))
        ),
        properties: all.properties,
        literals: new Map(),
        starts: [],
    };
    const users = new Map();
    for (const file of files) {
        const beside = besides([file], tails);
        for (const start of file.starts) {
            written.starts.push({ ...start, beside });
        }
        for (const text of file.literals) {
            const name = file.constants.get(text);
            const using = name
                ? files.filter(({ words }) => words.has(name))
                : [file];
            users.set(text, [...(users.get(text) ?? []), ...using]);
        }
    }
    for (const [text, using] of users) {
        const shared = text.includes('.') ? tails : [];
        written.literals.set(text, besides(using, shared));
    }
    return written;
}

/** Whether the code writes what fills a hole, whole or as a stem and its end. */
function isWritten(value, { words, upperWords, lastNames }, beside) {
    const has = (word) =>
        words.has(word) ||
        (beside.upper && upperWords.has(word)) ||
        (beside.cuts && lastNames.has(word));
    if (has(value)) return true;
    for (let at = value.indexOf('_'); at > 0; at = value.indexOf('_', at + 1)) {
        const stem = value.slice(0, at);
        const end = value.slice(at + 1);
        const openStem = words.has(`${stem}_`);
        const openEnd = words.has(`_${end}`);
        if (
            end &&
            (openStem || openEnd || beside.tails.has('_')) &&
            (openStem || has(stem)) &&
            (openEnd || has(end))
        ) {
            return true;
        }
    }
    return false;
}

/** Whether tails and the holes they open make up `rest`, to its last letter. */
function isCompleted(rest, written, beside) {
    if (rest === '') return true;
    for (const tail of beside.tails) {
        if (!rest.startsWith(tail)) continue;
        const after = rest.slice(tail.length);
        const follows = ENDS_OPEN.test(tail) ? isFilled : isCompleted;
        if (follows(after, written, beside)) return true;
    }
    return false;
}

/** Whether `rest` is a hole's value, then what tails complete. */
function isFilled(rest, written, beside) {
    for (let end = rest.length; end > 0; end -= 1) {
        if (end < rest.length && !SEPARATOR.test(rest[end])) continue;
        if (
            isWritten(rest.slice(0, end), written, beside) &&
            isCompleted(rest.slice(end), written, beside)
        ) {
            return true;
        }
    }
    return beside.middles.some(
        (middle) =>
            rest.startsWith(middle) &&
            isFilled(rest.slice(middle.length), written, beside)
    );
}

/** Whether production code can ask for `key` (see the file's header). */
export function isUsed(key, written) {
    const { literals, starts, properties } = written;
    if (literals.has(key)) return true;
    const [namespace, ...names] = key.split('.');
    const propertyOf = PROPERTY_NAMESPACES.get(namespace);
    if (propertyOf && properties.has(propertyOf(names.join('.')))) return true;
    for (const { start, end, beside } of starts) {
        if (!key.startsWith(start)) continue;
        // `A.B${x}`: the hole may bring its own separator.
        const rest = key
            .slice(start.length)
            .replace(ENDS_OPEN.test(start) ? '' : /^[._]/, '');
        if (
            end
                ? rest.endsWith(end) &&
                  isWritten(rest.slice(0, -end.length), written, beside)
                : isFilled(rest, written, beside)
        ) {
            return true;
        }
    }
    for (let at = key.length - 1; at > 0; at -= 1) {
        if (!SEPARATOR.test(key[at])) continue;
        const beside = literals.get(key.slice(0, at));
        if (beside && isCompleted(key.slice(at), written, beside)) return true;
    }
    return false;
}

/** The files' pieces, a component's class and template together. */
function readFiles(paths) {
    const components = new Map();
    for (const path of paths) {
        const [, name, kind] = /^(.*)\.(ts|html)$/.exec(path);
        const pieces = readPieces(readFileSync(path, 'utf8'), kind);
        components.set(name, [...(components.get(name) ?? []), pieces]);
    }
    return [...components.values()].map((parts) =>
        parts.length > 1 ? mergePieces(parts) : parts[0]
    );
}

/** Runs the check and returns the process exit code. */
export function run({
    repoRoot = REPO_ROOT,
    enPath = EN_PATH,
    sourceRoots = SOURCE_ROOTS,
    kept = KEPT_KEYS,
    log = console.log,
} = {}) {
    let keys;
    try {
        keys = [
            ...collectLeaves(JSON.parse(readFileSync(enPath, 'utf8'))).keys(),
        ];
    } catch (error) {
        log(
            `FAIL ${enPath}: ${error instanceof Error ? error.message : error}`
        );
        return 1;
    }
    const paths = sourceRoots.flatMap((root) =>
        listSourceFiles(resolve(repoRoot, root))
    );
    if (paths.length === 0) {
        log('FAIL unused: no source file found');
        return 1;
    }
    const written = assemble(readFiles(paths));
    const unshown = new Set(keys.filter((key) => !isUsed(key, written)));
    const unused = [...unshown].filter((key) => !kept.has(key));
    const stale = [...kept.keys()].filter((key) => !unshown.has(key));
    if (unused.length > 0) {
        log(
            `FAIL unused: ${unused.length} text(s) of en.json that no code shows:`
        );
        for (const key of unused) log(`  ${key}`);
        log(
            'Remove each one from every locale, or write its key where it shows.'
        );
    }
    if (stale.length > 0) {
        log(
            'FAIL unused: entries of KEPT_KEYS that are shown again, or left en.json:'
        );
        for (const key of stale) log(`  ${key}`);
        log('Remove each one from the list.');
    }
    if (unused.length > 0 || stale.length > 0) return 1;
    log(
        `ok unused: ${paths.length} files, every text of en.json is shown (kept=${kept.size})`
    );
    return 0;
}

const isMain =
    process.argv[1] &&
    resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
    process.exitCode = run();
}
