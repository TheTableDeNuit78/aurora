import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import {
    iconNamesInTemplate,
    iconNamesInTypeScript,
} from './icon-ligature-sources.mjs';

/**
 * `<mat-icon svgIcon="close">` draws the lucide `<svg>` the app's registry
 * holds under that Material name (`libs/ui/icons`, choice C82 C). A name the
 * registry does not know draws an empty box, and nothing fails at build time.
 * Since C99 A (Hugo, 20 Nov 2026) the app loads no icon font either, so a
 * `<mat-icon>` ligature (`<mat-icon>close</mat-icon>`) prints its text. This
 * guard checks every statically visible icon name against the registry's
 * table, and reports every ligature. It checked names against the Material
 * Icons font's codepoints while the app loaded that font.
 */
export const ICON_TABLE = 'libs/ui/icons/src/lib/material-icon-names.ts';
const ICON_TABLE_NAME = 'MATERIAL_TO_LUCIDE';
const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

/** Renderer sources: the icons only exist in the Angular app. */
const SCANNED_PATHSPECS = [
    'apps/web/*.html',
    'apps/web/*.ts',
    'libs/*.html',
    'libs/*.ts',
];

function isScanned(file) {
    return !/\.(spec|test)\.[cm]?[jt]s$/.test(file);
}

/** The names the registry draws: the keys of `MATERIAL_TO_LUCIDE`. */
export async function loadIconNames(rootDir = REPO_ROOT) {
    const file = path.join(rootDir, ICON_TABLE);
    const source = ts.createSourceFile(
        file,
        await readFile(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true
    );
    const names = new Set();
    const visit = (node) => {
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === ICON_TABLE_NAME &&
            node.initializer
        ) {
            let table = node.initializer;
            while (
                ts.isAsExpression(table) ||
                ts.isSatisfiesExpression(table) ||
                ts.isParenthesizedExpression(table)
            ) {
                table = table.expression;
            }
            if (ts.isObjectLiteralExpression(table)) {
                for (const entry of table.properties) {
                    if (
                        ts.isPropertyAssignment(entry) &&
                        (ts.isIdentifier(entry.name) ||
                            ts.isStringLiteral(entry.name))
                    ) {
                        names.add(entry.name.text);
                    }
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    if (names.size === 0) {
        throw new Error(`${ICON_TABLE}: no ${ICON_TABLE_NAME} entry found.`);
    }
    return names;
}

/** A `<mat-icon>` text or interpolation: a ligature, drawn by no font. */
export function isLigature(entry) {
    return entry.source.startsWith('<mat-icon>');
}

/**
 * Icon names in one source file that draw nothing: a name the registry does
 * not hold, and any `<mat-icon>` ligature, a known name included.
 */
export function findUnknownIcons(file, source, iconNames) {
    const found = file.endsWith('.html')
        ? iconNamesInTemplate(source, file)
        : iconNamesInTypeScript(source, file);
    return found
        .filter(({ name }) => looksLikeIconName(name))
        .filter((entry) => isLigature(entry) || !iconNames.has(entry.name))
        .map((entry) => ({ file, ...entry }));
}

/**
 * An `icon` value can legitimately be an image URL or inline SVG markup; only
 * single words are meant as icon names.
 */
function looksLikeIconName(name) {
    return /^[A-Za-z0-9_-]+$/.test(name);
}

/** Tracked renderer files the guard reads, at any depth. */
export function listScannedFiles(rootDir) {
    // No shell: `cmd.exe` treats single quotes as literal characters, so a
    // POSIX-quoted pathspec reaches git intact on Windows and matches nothing.
    return execFileSync('git', ['ls-files', ...SCANNED_PATHSPECS], {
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
    const iconNames = await loadIconNames(rootDir);
    const files = listScannedFiles(rootDir);

    const findings = [];
    for (const file of files) {
        const source = await readFile(path.join(rootDir, file), 'utf8');
        findings.push(...findUnknownIcons(file, source, iconNames));
    }

    const report = (title, entries) => {
        if (entries.length === 0) return;
        console.error(title);
        for (const { file, line, name, source } of entries) {
            console.error(`- ${file}:${line} ${name} (${source})`);
        }
        process.exitCode = 1;
    };
    report(
        '<mat-icon> ligatures: the app loads no icon font, so they print their text. Name the icon with svgIcon="…":',
        findings.filter(isLigature)
    );
    report(
        `Icon names the registry does not hold (${ICON_TABLE}): they draw an empty box. Map them there, or pick a listed name:`,
        findings.filter((entry) => !isLigature(entry))
    );
    if (findings.length === 0) {
        console.log(
            `Checked ${files.length} renderer files against the ${iconNames.size} names of the icon registry; every static icon name exists, and no <mat-icon> is a ligature.`
        );
    }
}
