import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    composedStarts,
    deadClasses,
    isComposed,
    sheetClasses,
    stringWords,
    templateWords,
    unloadedSheets,
    unusedCallables,
} from './check-dead-styles.mjs';

const lines = (...rows) => rows.join('\n');
const sheet = (file, ...rows) => ({ file, source: lines(...rows) });
const names = (classes) => [...classes.keys()].sort();

test('sheetClasses follows `&` through the nesting, at-rules included', () => {
    const classes = sheetClasses(
        lines(
            '.hero {',
            '    &__poster,',
            '    &__letters {',
            '        &--shown { opacity: 1.5; }',
            '    }',
            '    @media (max-width: 800px) {',
            '        &__head { .label { color: red; } }',
            '    }',
            '    &.is-open:not(.is-busy) { display: block; }',
            '}'
        )
    );

    assert.deepEqual(names(classes), [
        'hero',
        'hero__head',
        'hero__letters',
        'hero__letters--shown',
        'hero__poster',
        'hero__poster--shown',
        'is-busy',
        'is-open',
        'label',
    ]);
    assert.equal(classes.get('hero'), 1);
    assert.equal(classes.get('hero__head'), 7);
});

test('sheetClasses reads no class in a comment, a string, a number or a half-built name', () => {
    const classes = sheetClasses(
        lines(
            '// the old .gone rule',
            '/* .gone-too { } */',
            '.row { transition: opacity 0.2s; background: url("a.svg"); }',
            ".row[data-x='.quoted'] { color: red; }",
            '@each $tone in ok, warn { .tone-#{$tone} { color: red; } }'
        )
    );

    assert.deepEqual(names(classes), ['row']);
});

test('templateWords reads the attributes, not the text nor the comments', () => {
    const words = templateWords(
        lines(
            '<!-- <span class="commented"></span> -->',
            `<p class="lead big" [class.is-on]="on() ? 'lit' : ''">written</p>`
        )
    );

    for (const word of ['lead', 'big', 'is-on', 'lit']) {
        assert.ok(words.has(word), word);
    }
    for (const word of ['commented', 'written']) {
        assert.ok(!words.has(word), word);
    }
});

test('stringWords reads the strings of a source, not its names, comments nor file paths', () => {
    const words = stringWords(
        'a.component.ts',
        lines(
            "import { Seasons } from './seasons';",
            '// the .remark class',
            '@Component({',
            "    styleUrl: './sheet-path.scss',",
            '    template: `<i class="inline {{ mode }} after"></i>`,',
            "    host: { '[class.host-on]': 'on()' },",
            '})',
            'export class Episodes { panel = `tone ${x} tail`; }'
        )
    );

    for (const word of ['inline', 'after', 'host-on', 'tone', 'tail']) {
        assert.ok(words.has(word), word);
    }
    for (const word of ['seasons', 'remark', 'sheet-path', 'Episodes']) {
        assert.ok(!words.has(word), word);
    }
});

test('a composed start vouches for a value, never for an element or a modifier', () => {
    const starts = composedStarts(
        lines(
            'const a = `tone-${tone}`;',
            '<i class="verdict--{{ verdict() }}"></i>',
            "const b = 'search-' + kind;"
        )
    );

    assert.deepEqual([...starts].sort(), ['search-', 'tone-', 'verdict--']);
    assert.ok(isComposed('tone-on-hold', starts));
    assert.ok(isComposed('verdict--ok', starts));
    assert.ok(!isComposed('search-chip__label', starts));
    assert.ok(!isComposed('search-chip--scope', starts));
    assert.ok(!isComposed('tone-', starts));
});

test('deadClasses reports the class nothing names, with its sheet and line', () => {
    const sheets = [
        sheet('a.scss', '.drawn {}', '.seasons {}', '.mat-mdc-button {}'),
    ];
    const code = [
        { file: 'a.html', source: '<p class="drawn">seasons</p>' },
        // A word of the code is not a class: only its strings count.
        { file: 'a.ts', source: 'const seasons = load();' },
    ];

    assert.deepEqual(deadClasses(sheets, code, new Map()), {
        dead: [{ file: 'a.scss', line: 2, name: 'seasons' }],
        stale: [],
    });
    assert.deepEqual(
        deadClasses(
            sheets,
            [...code, { file: 'b.ts', source: "const c = 'seasons';" }],
            new Map()
        ).dead,
        []
    );
});

test('a kept class passes, and leaves the list once named again or gone', () => {
    const kept = new Map([['light-theme', 'the tests put it']]);
    const sheets = [sheet('a.scss', '.light-theme {}')];

    assert.deepEqual(deadClasses(sheets, [], kept), { dead: [], stale: [] });
    assert.deepEqual(deadClasses([], [], kept).stale, ['light-theme']);
    assert.deepEqual(
        deadClasses(
            sheets,
            [{ file: 'a.ts', source: "add('light-theme')" }],
            kept
        ).stale,
        ['light-theme']
    );
    // An id built from the same start (`phone-${id}`) names no kept class.
    assert.deepEqual(
        deadClasses(
            sheets,
            [{ file: 'a.ts', source: 'const id = `light-${random()}`;' }],
            kept
        ),
        { dead: [], stale: [] }
    );
});

test('unusedCallables reports the mixins and functions nothing uses', () => {
    const sheets = [
        sheet(
            '_kit.scss',
            '@function size($n) { @return $n; }',
            '@function lost($n) { @return $n; }',
            '@mixin pill { height: size(2px); }',
            '@mixin ring { color: red; }',
            '// @include ring;'
        ),
        sheet('a.scss', "@use 'kit' as kit;", '.a { @include kit.pill; }'),
    ];

    assert.deepEqual(unusedCallables(sheets), [
        { file: '_kit.scss', kind: 'function', name: 'lost' },
        { file: '_kit.scss', kind: 'mixin', name: 'ring' },
    ]);
});

test('unloadedSheets follows the project, the components and the sheets they load', () => {
    const sheets = [
        sheet('apps/web/src/styles.scss', "@use './theme';"),
        sheet('apps/web/src/_theme.scss', ''),
        sheet('libs/ui/a.component.scss', "@use '../styles/kit' as kit;"),
        sheet('libs/styles/_kit.scss', ''),
        // Loaded by a sheet nothing loads: dead with it.
        sheet('libs/styles/_index.scss', "@forward 'only-here';"),
        sheet('libs/styles/_only-here.scss', ''),
    ];
    const code = [
        {
            file: 'libs/ui/a.component.ts',
            source: "@Component({ styleUrl: './a.component.scss' })",
        },
    ];

    assert.deepEqual(
        unloadedSheets(
            sheets,
            code,
            '{ "styles": ["apps/web/src/styles.scss"] }'
        ),
        ['libs/styles/_index.scss', 'libs/styles/_only-here.scss']
    );
});
