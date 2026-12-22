import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';

/**
 * No component style is heavier than the web build accepts: its
 * `anyComponentStyle` budget (apps/web/project.json) fails the whole build,
 * and only an hour of e2e found out that a mixin included three times had
 * made the dialogs' sheet 16.40 kB for 15 (19 Dec 2026). Each style is
 * compiled and minified as the build does it, with the sass and the esbuild
 * of `@angular/build`: the sheet weighs the same here, to the byte.
 *
 * A heavy sheet is lightened (one look written once, for a selector list);
 * the budget is never raised for it.
 */

const PROJECT = 'apps/web/project.json';
const COMPONENT_PATHSPECS = [
    ':(glob)apps/web/src/**/*.ts',
    ':(glob)libs/**/*.ts',
    ':(exclude,glob)**/*.spec.ts',
];

/** The units of a budget, as `@angular/build` counts them. */
const UNITS = { b: 1, kb: 1000, mb: 1000 ** 2, gb: 1000 ** 3 };

/** The bytes of a budget such as `15kb`. */
export function budgetBytes(budget) {
    const [, number, unit] =
        /^\s*(\d+(?:\.\d+)?)\s*([kmg]?b)?\s*$/i.exec(budget) ?? [];
    if (!number) throw new Error(`Unreadable budget: ${budget}`);
    return Number(number) * UNITS[(unit ?? 'b').toLowerCase()];
}

/** The strictest weight a configuration of the web build accepts. */
export function componentStyleLimit(project) {
    const limits = Object.values(project.targets?.build?.configurations ?? {})
        .flatMap((configuration) => configuration.budgets ?? [])
        .filter((budget) => budget.type === 'anyComponentStyle')
        .flatMap((budget) => budget.maximumError ?? [])
        .map(budgetBytes);
    if (limits.length === 0) {
        throw new Error(`${PROJECT} has no anyComponentStyle maximumError`);
    }
    return Math.min(...limits);
}

/** The string literals of an expression: one, or an array of them. */
function literals(node) {
    const nodes = ts.isArrayLiteralExpression(node) ? node.elements : [node];
    return nodes.filter(ts.isStringLiteralLike).map(({ text }) => text);
}

/**
 * The styles of a file's components: the path of each sheet, the text of
 * each style written in the decorator.
 */
export function componentStyles(file, source) {
    const styles = { sheets: [], inline: [] };
    if (!source.includes('@Component')) return styles;
    const visit = (node) => {
        if (
            ts.isDecorator(node) &&
            ts.isCallExpression(node.expression) &&
            node.expression.expression.getText(tree) === 'Component'
        ) {
            const metadata = node.expression.arguments[0];
            if (metadata && ts.isObjectLiteralExpression(metadata)) {
                for (const property of metadata.properties) {
                    if (!ts.isPropertyAssignment(property)) continue;
                    const name = property.name.getText(tree);
                    const values = literals(property.initializer);
                    if (name === 'styleUrl' || name === 'styleUrls') {
                        styles.sheets.push(
                            ...values.map((value) =>
                                path.posix.join(path.posix.dirname(file), value)
                            )
                        );
                    } else if (name === 'styles') {
                        styles.inline.push(...values);
                    }
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    const tree = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true
    );
    visit(tree);
    return styles;
}

/** Weighs a style as the production build writes it. */
export function createScale(rootDir, modulesDir) {
    const fromBuild = createRequire(
        realpathSync(path.join(modulesDir, '@angular/build/package.json'))
    );
    const sass = fromBuild('sass');
    const esbuild = fromBuild('esbuild');
    const options = {
        loadPaths: [modulesDir],
        quietDeps: true,
        logger: sass.Logger.silent,
    };
    const weight = ({ css }) =>
        Buffer.byteLength(
            esbuild.transformSync(css, {
                loader: 'css',
                minify: true,
                legalComments: 'none',
            }).code
        );
    return {
        sheet: (file) =>
            weight(sass.compile(path.join(rootDir, file), options)),
        inline: (file, text) =>
            weight(
                sass.compileString(text, {
                    ...options,
                    url: pathToFileURL(path.join(rootDir, file)),
                })
            ),
    };
}

/** Every component style with its weight, the heaviest first. */
export function weighComponentStyles(
    rootDir,
    files,
    modulesDir = path.join(rootDir, 'node_modules')
) {
    const scale = createScale(rootDir, modulesDir);
    const weights = new Map();
    for (const file of files) {
        const { sheets, inline } = componentStyles(
            file,
            readFileSync(path.join(rootDir, file), 'utf8')
        );
        for (const sheet of sheets) {
            if (!weights.has(sheet)) weights.set(sheet, scale.sheet(sheet));
        }
        inline.forEach((text, index) =>
            weights.set(
                `${file} (its \`styles\`${index ? `, ${index + 1}` : ''})`,
                scale.inline(file, text)
            )
        );
    }
    return [...weights]
        .map(([style, bytes]) => ({ style, bytes }))
        .sort((a, b) => b.bytes - a.bytes);
}

/** Tracked TypeScript files of the web app and the libraries. */
export function listScannedFiles(rootDir) {
    // No shell: `git` is a real executable on every platform, and a
    // POSIX-quoted pathspec reaches git intact on Windows and matches nothing.
    return execFileSync('git', ['ls-files', ...COMPONENT_PATHSPECS], {
        cwd: rootDir,
        encoding: 'utf8',
    })
        .split('\n')
        .filter(Boolean);
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    const rootDir = process.cwd();
    const limit = componentStyleLimit(
        JSON.parse(readFileSync(path.join(rootDir, PROJECT), 'utf8'))
    );
    const weights = weighComponentStyles(rootDir, listScannedFiles(rootDir));
    const heavy = weights.filter(({ bytes }) => bytes > limit);
    if (weights.length === 0) {
        console.error('No component style found: nothing was weighed.');
        process.exitCode = 1;
    } else if (heavy.length > 0) {
        console.error(
            `Component styles over the ${limit} bytes the web build accepts (${PROJECT}, anyComponentStyle). Write a look shared by several selectors once; never raise the budget:`
        );
        for (const { style, bytes } of heavy) {
            console.error(`- ${style}: ${bytes} bytes`);
        }
        process.exitCode = 1;
    } else {
        const [{ style, bytes }] = weights;
        console.log(
            `Weighed ${weights.length} component styles; the heaviest, ${style}, is ${bytes} bytes of the ${limit} the web build accepts.`
        );
    }
}
