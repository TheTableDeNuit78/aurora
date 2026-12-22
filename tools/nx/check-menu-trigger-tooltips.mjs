import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    parseTemplate,
    TmplAstElement,
    TmplAstRecursiveVisitor,
    tmplAstVisitAll,
} from '@angular/compiler';

import { inlineTemplates } from './inline-templates.mjs';

/**
 * A menu trigger's tooltip must stay silent while its menu is open. The CDK
 * hands Escape to the topmost attached overlay that wants it; a tooltip shown
 * after its trigger's menu opened sits above that menu, takes the key to hide
 * itself (preventDefault, stopPropagation), and the menu stays open: Escape
 * had to be pressed twice. Bind `[matTooltipDisabled]` to the trigger's
 * `menuOpen` (`#trigger="matMenuTrigger"`), as the bar's "More" button binds
 * it to its open panel.
 */

/** Angular renderer sources, whose templates are standalone or inline. */
const SCANNED_PATHSPECS = [
    'apps/web/*.html',
    'apps/web/*.ts',
    'apps/remote-control-web/*.html',
    'apps/remote-control-web/*.ts',
    'libs/*.html',
    'libs/*.ts',
];

/** `MatMenuTrigger`'s selectors. */
const MENU_TRIGGER = new Set(['matMenuTriggerFor', 'mat-menu-trigger-for']);

function isScanned(file) {
    return !/\.(spec|test)\.[cm]?[jt]s$/.test(file);
}

function has(element, names) {
    return (
        element.attributes.some((attribute) => names.has(attribute.name)) ||
        element.inputs.some((input) => names.has(input.name))
    );
}

/**
 * The tooltip is silenced while the menu is open: its disabled binding reads
 * the trigger's `menuOpen`, or a static attribute disables it for good.
 */
function silencedWhileOpen(element) {
    if (
        element.attributes.some(
            (attribute) =>
                attribute.name === 'matTooltipDisabled' &&
                attribute.value.trim() !== 'false'
        )
    ) {
        return true;
    }
    return element.inputs.some(
        (input) =>
            input.name === 'matTooltipDisabled' &&
            /\bmenuOpen\b/.test(input.value?.source ?? '')
    );
}

class TriggerVisitor extends TmplAstRecursiveVisitor {
    constructor(lineAt) {
        super();
        this.lineAt = lineAt;
        this.found = [];
    }

    visitElement(element) {
        if (
            element instanceof TmplAstElement &&
            has(element, MENU_TRIGGER) &&
            has(element, new Set(['matTooltip'])) &&
            !silencedWhileOpen(element)
        ) {
            this.found.push({
                line: this.lineAt(element.startSourceSpan.start.offset) + 1,
                element: element.name,
            });
        }
        super.visitElement(element);
    }
}

/**
 * Menu triggers whose tooltip can cover their open menu, in an Angular
 * template. `lineAt` maps a template offset to its zero-based source line.
 */
export function noisyMenuTriggersInTemplate(
    template,
    file,
    lineAt = (offset) => template.slice(0, offset).split('\n').length - 1
) {
    const parsed = parseTemplate(template, file, {
        preserveWhitespaces: true,
    });
    if (parsed.errors?.length) {
        throw new Error(
            `${file}: cannot parse template: ${parsed.errors[0].msg}`
        );
    }
    const visitor = new TriggerVisitor(lineAt);
    tmplAstVisitAll(visitor, parsed.nodes);
    return visitor.found;
}

/** Menu triggers with a tooltip left on over their menu, in one file. */
export function findNoisyMenuTriggers(file, source) {
    const templates = file.endsWith('.html')
        ? [{ template: source, lineAt: undefined }]
        : inlineTemplates(source, file);
    return templates.flatMap(({ template, lineAt }) =>
        noisyMenuTriggersInTemplate(template, file, lineAt).map((entry) => ({
            file,
            ...entry,
        }))
    );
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
    const files = listScannedFiles(rootDir);

    const findings = [];
    for (const file of files) {
        const source = await readFile(path.join(rootDir, file), 'utf8');
        findings.push(...findNoisyMenuTriggers(file, source));
    }

    if (findings.length > 0) {
        console.error(
            'Menu triggers whose tooltip stays on over their open menu: the tooltip takes the first Escape and the menu stays open. Add #trigger="matMenuTrigger" and [matTooltipDisabled]="trigger.menuOpen":'
        );
        for (const { file, line, element } of findings) {
            console.error(`- ${file}:${line} <${element}>`);
        }
        process.exitCode = 1;
    } else {
        console.log(
            `Checked ${files.length} renderer files; every menu trigger silences its tooltip while its menu is open.`
        );
    }
}
