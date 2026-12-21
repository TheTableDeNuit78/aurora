import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    ICON_TABLE,
    findUnknownIcons,
    isLigature,
    listScannedFiles,
    loadIconNames,
} from './check-icon-ligatures.mjs';
import { isIconName } from './icon-ligature-sources.mjs';

const iconNames = await loadIconNames();
const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const unknown = (file, source) =>
    findUnknownIcons(file, source, iconNames).map(
        ({ line, name, source: from }) => ({ line, name, source: from })
    );

test('reads the names of the icon registry, and the app loads no icon font', () => {
    const file = readFileSync(path.join(repoRoot, ICON_TABLE), 'utf8');
    // Every key of MATERIAL_TO_LUCIDE, and nothing else of the file.
    const start = file.indexOf('MATERIAL_TO_LUCIDE');
    const table = file.slice(start, file.indexOf('};', start));
    const keys = [...table.matchAll(/^\s{4}'?([a-z0-9_]+)'?:/gm)].map(
        ([, name]) => name
    );
    assert.deepEqual([...iconNames].sort(), [...new Set(keys)].sort());
    assert.ok(iconNames.has('error_outline'));
    assert.ok(iconNames.has('open_in_new'));
    // The former Aurora's « Sans doublons », a name of the registry only.
    assert.ok(iconNames.has('folder_sync'));
    assert.ok(!iconNames.has('file_off'));
    assert.ok(!iconNames.has('arrow_outward'));
    assert.ok(!iconNames.has('FILLED_MATERIAL_ICONS'));

    // C99 A (Hugo, 20 Nov 2026): the Material Icons font left the app.
    const styles = readFileSync(
        path.join(repoRoot, 'apps/web/src/styles.scss'),
        'utf8'
    );
    assert.doesNotMatch(
        styles,
        /^@(import|use|forward) .*(material-design-icons|material-icons|material-symbols)/m
    );
    const manifest = JSON.parse(
        readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
    );
    for (const field of ['dependencies', 'devDependencies']) {
        assert.equal(
            manifest[field]?.['material-design-icons-iconfont'],
            undefined
        );
    }
});

test('accepts every name of the registry, given to svgIcon', () => {
    const template = [...iconNames]
        .map((name) => `<mat-icon svgIcon="${name}" />`)
        .join('\n');
    assert.ok(iconNames.size > 150);
    assert.deepEqual(unknown('all.html', template), []);
});

test('reports every <mat-icon> ligature, a known name included: no font draws it', () => {
    const template = [
        '<button>',
        '    <mat-icon>play_arrow</mat-icon>',
        '    <mat-icon aria-hidden="true">',
        '        arrow_outward',
        '    </mat-icon>',
        '    <mat-icon svgIcon="play_arrow" />',
        '</button>',
    ].join('\n');

    const found = unknown('a.html', template);
    assert.deepEqual(found, [
        { line: 2, name: 'play_arrow', source: '<mat-icon> text' },
        { line: 4, name: 'arrow_outward', source: '<mat-icon> text' },
    ]);
    assert.ok(found.every(isLigature));
});

test('reads only the results of a <mat-icon> interpolation', () => {
    const template = [
        '<mat-icon>',
        "    {{ reason === 'file-missing'",
        "        ? 'file_off'",
        "        : 'error' }}",
        '</mat-icon>',
        "<mat-icon>{{ name ?? 'no_such_icon' }}</mat-icon>",
        "<mat-icon>{{ 'mystery_' + kind }}</mat-icon>",
        '<mat-icon>prefix_{{ kind }}</mat-icon>',
        '<mat-icon>{{ statusIcon(row) }}</mat-icon>',
    ].join('\n');

    // Ligatures all: 'error' is a name of the registry, yet no font draws it.
    // 'file-missing' is compared, not shown: never read as an icon.
    assert.deepEqual(unknown('b.html', template), [
        { line: 3, name: 'file_off', source: '<mat-icon> binding' },
        { line: 4, name: 'error', source: '<mat-icon> binding' },
        { line: 6, name: 'no_such_icon', source: '<mat-icon> binding' },
    ]);
});

test('checks svgIcon and the icon inputs, not classes or attributes', () => {
    const template = [
        '<app-empty-state icon="tv_offf" actionIcon="chevron_right" />',
        "<app-button [icon]=\"on ? 'favorite' : 'favourite_border'\" />",
        '<div [class.icon]="true" [attr.data-icon]="\'not_a_name\'"></div>',
        '<mat-icon svgIcon="custom_logo"></mat-icon>',
        '<app-logo icon="https://example.test/logo.png" />',
        "@if (show) { <mat-icon [svgIcon]=\"on ? 'delete' : 'unlockk'\" /> }",
        '@for (x of xs; track x) { <app-row [auxActionIcon]="\'delete\'" /> }',
        "<mat-icon [svgIcon]=\"fav() ? 'star' : 'star_border'\" />",
    ].join('\n');

    assert.deepEqual(unknown('c.html', template), [
        { line: 1, name: 'tv_offf', source: 'icon attribute' },
        { line: 2, name: 'favourite_border', source: '[icon] binding' },
        { line: 4, name: 'custom_logo', source: 'svgIcon attribute' },
        { line: 6, name: 'unlockk', source: '[svgIcon] binding' },
    ]);
});

test('reads icon-named TypeScript declarations and inline templates', () => {
    const source = `
const STATUS_ICONS: Record<Status, string> = {
    queued: 'schedule',
    failed: 'error_bad',
};
const AUDIO_TRACK_ICON = '<svg viewBox="0 0 24 24"></svg>';
const LABEL = 'not_an_icon_name';

@Component({
    selector: 'app-row',
    template: \`
        <mat-icon svgIcon="chevron_right" />
        <mat-icon svgIcon="chevron_rightt" />
    \`,
})
export class RowComponent {
    readonly icon = input('live_tvv');
    readonly sortIcon = computed(() =>
        this.ascending() ? 'arrow_upward' : 'arrow_downward_x'
    );
    readonly options = [{ value: 'a', icon: 'grid_view' }, { icon: 'listt' }];
    readonly emptyIcon = '';

    statusIcon(row: Row): string {
        if (row.missing) {
            return 'file_off';
        }
        const label = () => 'nested_closure_result';
        return STATUS_ICONS[row.status] ?? \`x_\${row.kind}\`;
    }
}
`;

    assert.deepEqual(unknown('d.component.ts', source), [
        { line: 4, name: 'error_bad', source: 'STATUS_ICONS value' },
        { line: 13, name: 'chevron_rightt', source: 'svgIcon attribute' },
        { line: 17, name: 'live_tvv', source: 'icon value' },
        { line: 19, name: 'arrow_downward_x', source: 'sortIcon value' },
        { line: 21, name: 'listt', source: 'icon value' },
        { line: 26, name: 'file_off', source: 'statusIcon value' },
    ]);
});

test('reads quoted inline templates, but not other template properties', () => {
    const source = [
        "@Component({ selector: 'a', template: '<mat-icon>file_off</mat-icon>' })",
        'export class A {}',
        "@Component({ selector: 'b', template: \"<mat-icon>{{ on ? 'x' : 'unlockk' }}</mat-icon>\" })",
        'export class B {}',
        "const notAComponent = { template: '<mat-icon>not_checked</mat-icon>' };",
    ].join('\n');

    assert.deepEqual(unknown('e.component.ts', source), [
        { line: 1, name: 'file_off', source: '<mat-icon> text' },
        { line: 3, name: 'x', source: '<mat-icon> binding' },
        { line: 3, name: 'unlockk', source: '<mat-icon> binding' },
    ]);
});

test('reports inline template lines through escapes and line continuations', () => {
    const source = [
        "@Component({ selector: 'a', template: '<b>a</b>\\n<mat-icon>bad_one</mat-icon>' })",
        'export class A {}',
        '@Component({',
        "    selector: 'b',",
        '    template: `<b>a</b>\\n<b>\\u{1F600}</b>',
        '        <mat-icon>bad_two</mat-icon>`,',
        '})',
        "@Component({ selector: 'c', template: '<b>c</b>\\",
        "<mat-icon>bad_three</mat-icon>' })",
        "@Component({ selector: 'd', template: `<b>d</b>\r\n<mat-icon>bad_four</mat-icon>` })",
    ].join('\n');

    assert.deepEqual(unknown('f.component.ts', source), [
        { line: 1, name: 'bad_one', source: '<mat-icon> text' },
        { line: 6, name: 'bad_two', source: '<mat-icon> text' },
        { line: 9, name: 'bad_three', source: '<mat-icon> text' },
        { line: 11, name: 'bad_four', source: '<mat-icon> text' },
    ]);
});

test('names icon sources by convention, svgIcon included', () => {
    for (const name of [
        'icon',
        'statusIcon',
        'STATUS_ICON',
        'sourceIcons',
        'STATUS_ICONS',
        'svgIcon',
    ]) {
        assert.ok(isIconName(name), name);
    }
    for (const name of ['Icon', 'icons', 'iconSize', 'lexicon']) {
        assert.ok(!isIconName(name), name);
    }
});

test('selects tracked web and lib sources at any depth, but not specs', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'icon-guard-'));
    const git = (...args) =>
        execFileSync('git', args, { cwd: rootDir, stdio: 'pipe' });
    try {
        git('init', '-q');
        const files = {
            'libs/ui/feature/src/lib/deep/panel.component.html': '',
            'libs/ui/feature/src/lib/deep/panel.component.ts': '',
            'libs/ui/feature/src/lib/deep/panel.component.spec.ts': '',
            'apps/web/src/app/app.component.html': '',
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
            'apps/web/src/app/app.component.html',
            'libs/ui/feature/src/lib/deep/panel.component.html',
            'libs/ui/feature/src/lib/deep/panel.component.ts',
        ]);
    } finally {
        await rm(rootDir, { recursive: true, force: true });
    }
});
