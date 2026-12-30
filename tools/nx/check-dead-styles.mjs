import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { isScanned, stripComments } from './check-theme-references.mjs';

/**
 * Three ways a stylesheet keeps rules that can never apply, each sent or read
 * for nothing (3R-STYLES-MORTS-F4: 170 such rules and 10 mixins were left
 * behind by templates that had stopped drawing them):
 *
 * - a class no template and no string of the app's code names;
 * - a mixin or a function nothing includes or calls;
 * - a sheet nothing loads.
 *
 * It reads the sources, it compiles nothing: a class a mixin builds from the
 * `&` of its caller is not seen, and a dead class whose name is also a common
 * word of the code's strings passes. What it reports is dead.
 */

const SHEETS = ['apps/web/*.scss', 'libs/*.scss'];
const CODE = ['apps/web/*.ts', 'apps/web/*.html', 'libs/*.ts', 'libs/*.html'];
/** Its `styles` are the global sheets, loaded by no component. */
const PROJECT = 'apps/web/project.json';

/** Classes a library sets on the elements it draws. */
const LIBRARY_CLASS = /^(mat|mdc|cdk|ng|vjs)-/;

/**
 * Classes the app's code does not name and that stay all the same, with the
 * reason. One that is named again, or that left the sheets, must leave this
 * list too: the guard says so. Named in full only: a composed start
 * (`phone-${id}`) may complete to anything, it does not name `phone-calm`.
 */
export const KEPT_CLASSES = new Map([
    ['phone-calm', 'the phone app sets it on <html>: mobile-shell, phone.js'],
]);

/** A Sass interpolation, once read: a name touching it is not a whole name. */
const HOLE = '\u0001';
const CLASS = new RegExp(`\\.(-?[_a-zA-Z][\\w-]*)(?![\\w${HOLE}-])`, 'g');

/** Splits on commas outside parentheses: `:is(.a, .b), .c` is two selectors. */
function splitSelectors(prelude) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < prelude.length; i++) {
        if (prelude[i] === '(') depth++;
        else if (prelude[i] === ')') depth--;
        else if (prelude[i] === ',' && depth === 0) {
            parts.push(prelude.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(prelude.slice(start));
    return parts.map((part) => part.trim()).filter(Boolean);
}

/** The last compound of a selector: the only part a nested `&` extends. */
const lastCompound = (selector) =>
    selector
        .replace(/\([^()]*\)/g, '')
        .split(/[\s>+~]+/)
        .pop();

/**
 * Every class a sheet's selectors name, with the line of its first one. `&`
 * is resolved through the nesting (`.a { &__b {} }` names `a__b`).
 */
export function sheetClasses(source) {
    const code = stripComments(source)
        .replace(/#\{[^{}]*\}/g, HOLE)
        .replace(/'[^'\n]*'|"[^"\n]*"/g, (text) => text.replace(/[^\n]/g, ' '));
    const classes = new Map();
    const stack = [[]];
    let start = 0;
    let line = 1;
    let preludeLine = 1;
    for (let i = 0; i < code.length; i++) {
        const char = code[i];
        if (char === '\n') line++;
        if (char !== '{' && char !== '}' && char !== ';') {
            if (!code.slice(start, i).trim()) preludeLine = line;
            continue;
        }
        const prelude = code.slice(start, i).trim();
        start = i + 1;
        if (char === '}') stack.pop();
        if (char !== '{') continue;
        const parents = stack.at(-1) ?? [];
        const selector = prelude.replace(/^@at-root\s+/, '');
        if (selector.startsWith('@')) {
            stack.push(parents);
            continue;
        }
        const inner = new Set();
        for (const part of splitSelectors(selector)) {
            const resolved =
                part.includes('&') && parents.length > 0
                    ? parents.map((parent) => part.replaceAll('&', parent))
                    : [part];
            for (const one of resolved) {
                for (const [, name] of one.matchAll(CLASS)) {
                    if (!classes.has(name)) classes.set(name, preludeLine);
                }
                inner.add(lastCompound(one));
            }
        }
        stack.push([...inner]);
    }
    return classes;
}

const WORD = /[\w-]+/g;
/** `tone-${x}`, `tone-{{ x }}`, `'tone-' + x`: the start of a composed class. */
const COMPOSED = /([\w-]{2,}[-_])(?:\$\{|\{\{|['"`]\s*\+)/g;

/** The starts of the class names a source completes at run time. */
export function composedStarts(source) {
    return new Set(
        [...stripComments(source).matchAll(COMPOSED)].map(([, start]) => start)
    );
}

/**
 * Whether a composed start can give this class. What completes it is a value
 * (`ok`, `on-hold`), never an element or a modifier of its own: `search-`
 * does not vouch for `search-chip__label`.
 */
export function isComposed(name, starts) {
    for (const start of starts) {
        if (
            name.startsWith(start) &&
            /^[a-z0-9]+(-[a-z0-9]+)*$/i.test(name.slice(start.length))
        ) {
            return true;
        }
    }
    return false;
}

/** The words of a template's attributes, their names (`[class.x]`) included. */
export function templateWords(template) {
    const words = new Set();
    const markup = template.replace(/<!--[\s\S]*?-->/g, ' ');
    for (const [, name, double, single] of markup.matchAll(
        /([^\s"'<>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
    )) {
        for (const word of `${name} ${double ?? single}`.match(WORD) ?? []) {
            words.add(word);
        }
    }
    return words;
}

const PATH_PROPERTIES = new Set(['styleUrl', 'styleUrls', 'templateUrl']);

/** The words of a TypeScript source's strings, the paths of its files aside. */
export function stringWords(file, source) {
    const words = new Set();
    const visit = (node) => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
            return;
        if (
            ts.isPropertyAssignment(node) &&
            ts.isIdentifier(node.name) &&
            PATH_PROPERTIES.has(node.name.text)
        ) {
            return;
        }
        if (
            ts.isStringLiteralLike(node) ||
            node.kind === ts.SyntaxKind.TemplateHead ||
            node.kind === ts.SyntaxKind.TemplateMiddle ||
            node.kind === ts.SyntaxKind.TemplateTail
        ) {
            for (const word of node.text.match(WORD) ?? []) words.add(word);
        }
        ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false));
    return words;
}

/**
 * The classes of the sheets no template and no string names. A TypeScript
 * source is parsed only when it holds, as a plain word, a class nothing else
 * has named yet.
 */
export function deadClasses(sheets, code, kept = KEPT_CLASSES) {
    const found = new Map();
    for (const { file, source } of sheets) {
        for (const [name, line] of sheetClasses(source)) {
            if (LIBRARY_CLASS.test(name) || found.has(name)) continue;
            found.set(name, { file, line, name });
        }
    }
    const pending = new Set(found.keys());
    const starts = new Set();
    const scripts = [];
    for (const { file, source } of code) {
        for (const start of composedStarts(source)) starts.add(start);
        if (file.endsWith('.html')) {
            for (const word of templateWords(source)) pending.delete(word);
        } else scripts.push({ file, source });
    }
    for (const { file, source } of scripts) {
        if (![...(source.match(WORD) ?? [])].some((word) => pending.has(word)))
            continue;
        for (const word of stringWords(file, source)) pending.delete(word);
    }
    const unnamed = [...pending].filter((name) => !isComposed(name, starts));
    return {
        dead: unnamed
            .filter((name) => !kept.has(name))
            .map((name) => found.get(name)),
        stale: [...kept.keys()].filter((name) => !pending.has(name)),
    };
}

/** The mixins and functions the sheets declare and none of them uses. */
export function unusedCallables(sheets) {
    const sources = sheets.map(({ file, source }) => ({
        file,
        code: stripComments(source),
    }));
    const all = sources.map(({ code }) => code).join('\n');
    const included = new Set(
        [...all.matchAll(/@include\s+(?:[\w-]+\.)?([\w-]+)/g)].map(
            ([, name]) => name
        )
    );
    const called = new Set(
        [...all.matchAll(/(@function\s+)?(?<![\w-])([\w-]+)\(/g)]
            .filter(([, declaration]) => !declaration)
            .map(([, , name]) => name)
    );
    return sources.flatMap(({ file, code }) =>
        [...code.matchAll(/@(mixin|function)\s+([\w-]+)/g)]
            .filter(
                ([, kind, name]) =>
                    !(kind === 'mixin' ? included : called).has(name)
            )
            .map(([, kind, name]) => ({ file, kind, name }))
    );
}

/** The files a Sass path can mean, from the sheet that names it. */
function sassCandidates(from, specifier) {
    const base = path.posix.join(path.posix.dirname(from), specifier);
    if (base.endsWith('.scss')) return [base];
    const folder = path.posix.dirname(base);
    const name = path.posix.basename(base);
    return [
        `${folder}/${name}.scss`,
        `${folder}/_${name}.scss`,
        `${base}/_index.scss`,
        `${base}/index.scss`,
    ];
}

/**
 * The sheets nothing loads: neither the app's project, nor a component, nor a
 * sheet that is loaded itself.
 */
export function unloadedSheets(sheets, code, projectSource) {
    const known = new Map(sheets.map((sheet) => [sheet.file, sheet.source]));
    const queue = (projectSource.match(/[\w./-]+\.scss/g) ?? []).slice();
    for (const { file, source } of code) {
        if (!file.endsWith('.ts')) continue;
        for (const [, specifier] of source.matchAll(
            /['"`](\.{1,2}\/[^'"`\n]+\.scss)['"`]/g
        )) {
            queue.push(path.posix.join(path.posix.dirname(file), specifier));
        }
    }
    const loaded = new Set();
    while (queue.length > 0) {
        const file = queue.pop();
        if (loaded.has(file) || !known.has(file)) continue;
        loaded.add(file);
        for (const [, specifier] of stripComments(known.get(file)).matchAll(
            /(?:@use|@forward|@import|load-css\()\s*['"]([^'"]+)['"]/g
        )) {
            queue.push(...sassCandidates(file, specifier));
        }
    }
    return [...known.keys()].filter((file) => !loaded.has(file));
}

/** Tracked files of these pathspecs, the tests aside. */
export function listFiles(rootDir, pathspecs) {
    // No shell: `cmd.exe` treats single quotes as literal characters, so a
    // POSIX-quoted pathspec reaches git intact on Windows and matches nothing.
    return execFileSync('git', ['ls-files', ...pathspecs], {
        cwd: rootDir,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
    })
        .trim()
        .split('\n')
        .filter(Boolean)
        .filter(isScanned);
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    const rootDir = process.cwd();
    const read = (pathspecs) =>
        Promise.all(
            listFiles(rootDir, pathspecs).map(async (file) => ({
                file,
                source: await readFile(path.join(rootDir, file), 'utf8'),
            }))
        );
    const [sheets, code, project] = await Promise.all([
        read(SHEETS),
        read(CODE),
        readFile(path.join(rootDir, PROJECT), 'utf8'),
    ]);
    const { dead, stale } = deadClasses(sheets, code);
    const problems = [
        [
            'Classes no template and no string of the app names; their rules can never apply. Remove them (a class the tests alone need goes to KEPT_CLASSES, with its reason):',
            dead.map(({ file, line, name }) => `.${name} (${file}:${line})`),
        ],
        [
            'Classes of KEPT_CLASSES the app names again, or no sheet has any more. Remove them from the list:',
            stale.map((name) => `.${name}`),
        ],
        [
            'Mixins and functions nothing uses. Remove them:',
            unusedCallables(sheets).map(
                ({ file, kind, name }) => `@${kind} ${name} (${file})`
            ),
        ],
        [
            'Stylesheets nothing loads. Remove them:',
            unloadedSheets(sheets, code, project),
        ],
    ];
    for (const [title, entries] of problems) {
        if (entries.length === 0) continue;
        console.error(title);
        for (const entry of entries) console.error(`- ${entry}`);
        process.exitCode = 1;
    }
    if (!process.exitCode) {
        console.log(
            `Checked ${sheets.length} stylesheets against ${code.length} sources; every class, mixin and sheet is used.`
        );
    }
}
