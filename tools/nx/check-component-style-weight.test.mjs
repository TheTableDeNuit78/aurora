import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
    budgetBytes,
    componentStyleLimit,
    componentStyles,
    weighComponentStyles,
} from './check-component-style-weight.mjs';

const project = (...configurations) => ({
    targets: {
        build: {
            configurations: Object.fromEntries(
                configurations.map((budgets, index) => [`c${index}`, budgets])
            ),
        },
    },
});
const style = (maximumError) => ({ type: 'anyComponentStyle', maximumError });

test('reads a budget as @angular/build does, a kilobyte being 1000 bytes', () => {
    assert.equal(budgetBytes('15kb'), 15_000);
    assert.equal(budgetBytes('12.5 kB'), 12_500);
    assert.equal(budgetBytes('2mb'), 2_000_000);
    assert.equal(budgetBytes('900'), 900);
    assert.throws(() => budgetBytes('10%'), /Unreadable budget/);
});

test('keeps the strictest configuration, and fails without a budget', () => {
    const initial = { type: 'initial', maximumError: '2mb' };
    assert.equal(
        componentStyleLimit(
            project(
                { budgets: [initial, style('15kb')] },
                { budgets: [style('14kb')] },
                {}
            )
        ),
        14_000
    );
    assert.throws(
        () => componentStyleLimit(project({ budgets: [initial] })),
        /no anyComponentStyle/
    );
});

test('finds the sheets and the styles of a component, whatever their form', () => {
    const source = [
        "@Component({ selector: 'a', styleUrl: './a.component.scss' })",
        'export class A {}',
        "@Component({ styleUrls: ['../b.scss', './c.scss'], styles: `.d { top: 0; }` })",
        'export class B {}',
        "@Component({ styles: ['.e { top: 0; }', `.f { top: 0; }`] })",
        'export class C {}',
        "const notOne = { styleUrl: './no.scss' };",
    ].join('\n');
    assert.deepEqual(componentStyles('libs/ui/x/a.component.ts', source), {
        sheets: [
            'libs/ui/x/a.component.scss',
            'libs/ui/b.scss',
            'libs/ui/x/c.scss',
        ],
        inline: ['.d { top: 0; }', '.e { top: 0; }', '.f { top: 0; }'],
    });
    assert.deepEqual(componentStyles('libs/a.service.ts', 'export {}'), {
        sheets: [],
        inline: [],
    });
});

test('weighs what each style compiles to, mixins included, the heaviest first', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'style-weight-'));
    try {
        const files = {
            'libs/_look.scss':
                '@mixin look { color: #ff0000; margin: 0px 0px 0px 0px; }',
            'libs/a.component.scss':
                "// not weighed\n@use './look';\n.a { @include look.look; }\n.b { @include look.look; }\n",
            'libs/a.component.ts':
                "@Component({ styleUrl: './a.component.scss' }) class A {}",
            'libs/b.component.ts':
                "@Component({ styleUrl: './a.component.scss', styles: `@use './look'; .c { @include look.look; }` }) class B {}",
        };
        await mkdir(path.join(rootDir, 'libs'), { recursive: true });
        for (const [file, content] of Object.entries(files)) {
            await writeFile(path.join(rootDir, file), content);
        }
        const weights = weighComponentStyles(
            rootDir,
            ['libs/b.component.ts', 'libs/a.component.ts'],
            path.join(process.cwd(), 'node_modules')
        );
        assert.deepEqual(weights, [
            {
                style: 'libs/a.component.scss',
                bytes: '.a,.b{color:red;margin:0}\n'.length,
            },
            {
                style: 'libs/b.component.ts (its `styles`)',
                bytes: '.c{color:red;margin:0}\n'.length,
            },
        ]);
    } finally {
        await rm(rootDir, { recursive: true, force: true });
    }
});
