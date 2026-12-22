import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
    findNoisyMenuTriggers,
    listScannedFiles,
} from './check-menu-trigger-tooltips.mjs';

const noisy = (file, source) =>
    findNoisyMenuTriggers(file, source).map(({ line, element }) => ({
        line,
        element,
    }));

test('reports a menu trigger whose tooltip stays on, on the line its tag opens', () => {
    const template = [
        '<div>',
        '    <button',
        '        mat-icon-button',
        '        [matMenuTriggerFor]="sortMenu"',
        '        [matTooltip]="\'SORT\' | translate"',
        '    >',
        '        <mat-icon>sort</mat-icon>',
        '    </button>',
        '    <mat-menu #sortMenu="matMenu"></mat-menu>',
        '</div>',
    ].join('\n');

    assert.deepEqual(noisy('a.html', template), [
        { line: 2, element: 'button' },
    ]);
});

test('reads static and bound triggers and tooltips alike', () => {
    const template = [
        '<button [matMenuTriggerFor]="m" matTooltip="Sort"></button>',
        '<a mat-menu-trigger-for="m" [matTooltip]="label"></a>',
        '<button [mat-menu-trigger-for]="m" matTooltip="More"></button>',
    ].join('\n');

    assert.deepEqual(noisy('b.html', template), [
        { line: 1, element: 'button' },
        { line: 2, element: 'a' },
        { line: 3, element: 'button' },
    ]);
});

test("accepts a tooltip silenced by its trigger's open menu", () => {
    const template = [
        '<button',
        '    [matMenuTriggerFor]="m"',
        '    #sortTrigger="matMenuTrigger"',
        '    [matTooltip]="label"',
        '    [matTooltipDisabled]="sortTrigger.menuOpen"',
        '></button>',
        '<button #t="matMenuTrigger" [matMenuTriggerFor]="m" matTooltip="x"',
        '    [matTooltipDisabled]="t.menuOpen || busy()"></button>',
        '<button [matMenuTriggerFor]="m" matTooltip="x" matTooltipDisabled></button>',
        '<button [matMenuTriggerFor]="m" matTooltip="x" matTooltipDisabled="true"></button>',
    ].join('\n');

    assert.deepEqual(noisy('c.html', template), []);
});

test('rejects a disabled binding that does not follow the menu', () => {
    const template = [
        '<button [matMenuTriggerFor]="m" matTooltip="x" [matTooltipDisabled]="busy()"></button>',
        '<button [matMenuTriggerFor]="m" matTooltip="x" matTooltipDisabled="false"></button>',
    ].join('\n');

    assert.deepEqual(noisy('d.html', template), [
        { line: 1, element: 'button' },
        { line: 2, element: 'button' },
    ]);
});

test('leaves menu triggers without a tooltip, and tooltips without a menu', () => {
    const template = [
        '<button [matMenuTriggerFor]="m" aria-label="More"></button>',
        '<button matTooltip="Close" (click)="close()"></button>',
        '<button [matTooltip]="label" [matTooltipDisabled]="busy()"></button>',
    ].join('\n');

    assert.deepEqual(noisy('e.html', template), []);
});

test('finds triggers nested in elements, loops and blocks', () => {
    const template = [
        '@for (row of rows; track row.id) {',
        '    <div class="row">',
        '        <button [matMenuTriggerFor]="rowMenu" matTooltip="More"></button>',
        '    </div>',
        '}',
        '@if (open) { <span><button [matMenuTriggerFor]="m" matTooltip="x"></button></span> }',
    ].join('\n');

    assert.deepEqual(noisy('f.html', template), [
        { line: 3, element: 'button' },
        { line: 6, element: 'button' },
    ]);
});

test('checks inline component templates on their source lines', () => {
    const source = [
        "import { Component } from '@angular/core';",
        '@Component({',
        "    selector: 'app-a',",
        '    template: `',
        '        <h2>Sort</h2>',
        '        <button [matMenuTriggerFor]="m" matTooltip="Sort">',
        '            <mat-icon>sort</mat-icon>',
        '        </button>',
        '    `,',
        '})',
        'export class A {}',
        'const notAComponent = { template: \'<button [matMenuTriggerFor]="m" matTooltip="x"></button>\' };',
    ].join('\n');

    assert.deepEqual(noisy('a.component.ts', source), [
        { line: 6, element: 'button' },
    ]);
});

test('selects tracked Angular app and lib sources, but not specs', async () => {
    const rootDir = await mkdtemp(
        path.join(os.tmpdir(), 'menu-tooltip-guard-')
    );
    const git = (...args) =>
        execFileSync('git', args, { cwd: rootDir, stdio: 'pipe' });
    try {
        git('init', '-q');
        const files = {
            'libs/ui/feature/src/lib/deep/panel.component.html': '',
            'libs/ui/feature/src/lib/deep/panel.component.ts': '',
            'libs/ui/feature/src/lib/deep/panel.component.spec.ts': '',
            'apps/web/src/app/app.component.html': '',
            'apps/remote-control-web/src/app/app.ts': '',
            'apps/website/src/page.html': '',
            'apps/electron-backend/src/main.ts': '',
            'tools/outside.ts': '',
        };
        for (const [file, content] of Object.entries(files)) {
            await mkdir(path.dirname(path.join(rootDir, file)), {
                recursive: true,
            });
            await writeFile(path.join(rootDir, file), content);
        }
        git('add', '.');

        assert.deepEqual(listScannedFiles(rootDir).sort(), [
            'apps/remote-control-web/src/app/app.ts',
            'apps/web/src/app/app.component.html',
            'libs/ui/feature/src/lib/deep/panel.component.html',
            'libs/ui/feature/src/lib/deep/panel.component.ts',
        ]);
    } finally {
        await rm(rootDir, { recursive: true, force: true });
    }
});
