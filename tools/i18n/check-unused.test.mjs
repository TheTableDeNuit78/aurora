import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { run } from './check-unused.mjs';

let root;

beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'i18n-unused-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

/** `{ 'A.B': 'x' }` as the nested tree of en.json. */
function nest(keys) {
    const tree = {};
    for (const key of keys) {
        const names = key.split('.');
        const last = names.pop();
        let group = tree;
        for (const name of names) group = group[name] ??= {};
        group[last] = `text of ${key}`;
    }
    return tree;
}

/** Runs the check on these keys and sources; `unused` is what it names. */
function check(keys, sources, kept = new Map()) {
    writeFileSync(path.join(root, 'en.json'), JSON.stringify(nest(keys)));
    for (const [file, content] of Object.entries(sources)) {
        const filePath = path.join(root, 'src', file);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, content);
    }
    const lines = [];
    const code = run({
        repoRoot: root,
        enPath: path.join(root, 'en.json'),
        sourceRoots: ['src', 'absent'],
        kept,
        log: (line) => lines.push(line),
    });
    return {
        code,
        output: lines.join('\n'),
        unused: lines
            .filter((line) => line.startsWith('  '))
            .map((line) => line.trim()),
    };
}

test('passes when every text is written whole, in a template or in code', () => {
    const { code, output } = check(
        ['CLOSE', 'PORTALS.ITEMS', 'HEALTH.no-device'],
        {
            'view.component.html': `<p>{{ 'CLOSE' | translate }}</p>`,
            'view.ts': `const a = "PORTALS.ITEMS";\nconst b = \`HEALTH.no-device\`;`,
        }
    );

    assert.equal(code, 0);
    assert.match(output, /^ok unused: 2 files, .* \(kept=0\)$/m);
});

test('fails on a text no code shows and names it', () => {
    const { code, output, unused } = check(['CLOSE', 'PORTALS.GONE'], {
        'view.ts': `t('CLOSE');`,
    });

    assert.equal(code, 1);
    assert.deepEqual(unused, ['PORTALS.GONE']);
    assert.match(output, /^FAIL unused: 1 text\(s\) of en\.json/m);
});

test('reads neither comments nor tests, whose keys show nothing', () => {
    const { unused } = check(['A.NOTE', 'A.MARKUP', 'A.TESTED', 'A.HELPED'], {
        'view.ts': `// 'A.NOTE'\n/* 'A.NOTE' */`,
        'view.component.html': `<!-- {{ 'A.MARKUP' | translate }} -->`,
        'view.spec.ts': `t('A.TESTED');`,
        'testing/helper.ts': `t('A.HELPED');`,
    });

    assert.deepEqual(unused, ['A.NOTE', 'A.MARKUP', 'A.TESTED', 'A.HELPED']);
});

test('completes a start with the words the code writes, case included', () => {
    const keys = ['A.STATE.expired', 'A.STATE.no-device', 'A.STATE.Expired'];
    for (const start of [`'A.STATE.' + state`, '`A.STATE.${state}`']) {
        const { unused } = check(keys, {
            'view.ts': `t(${start});\ntype State = 'expired' | 'no-device';`,
        });
        assert.deepEqual(unused, ['A.STATE.Expired'], start);
    }
});

test('reads a prefix constant, and a start cut inside a name', () => {
    const { unused } = check(
        [
            'A.CARD.WARNS',
            'A.CARD.GONE',
            'B.SEARCH_ALL_FILMS',
            'B.SEARCH_ALL_GONE',
        ],
        {
            'card.ts': `const KEY = 'A.CARD.';\nthis.translate.instant(KEY + key('WARNS'));`,
            'list.ts': `t('B.SEARCH_ALL_' + kind);\nconst kinds = { FILMS: 1 };`,
        }
    );

    assert.deepEqual(unused, ['A.CARD.GONE', 'B.SEARCH_ALL_GONE']);
});

test('checks the written end of a template, and keeps it to its start', () => {
    const { unused } = check(
        [
            'A.VIEW.EXPIRED.TITLE',
            'A.VIEW.EXPIRED.BODY',
            'A.VIEW.GONE.TITLE',
            'B.CARD',
            'B.CARD_HELP',
        ],
        {
            'view.ts':
                'const key = `A.VIEW.${state}.TITLE`;\nreturn "EXPIRED";',
            'rows.ts': 'const help = `C.ROW_${row}_HELP`;\nt("B.CARD");',
        }
    );

    assert.deepEqual(unused, [
        'A.VIEW.EXPIRED.BODY',
        'A.VIEW.GONE.TITLE',
        'B.CARD_HELP',
    ]);
});

test('compares in capitals only beside a toUpperCase()', () => {
    const keys = ['A.STATUS.MISSING_FIELDS'];
    const words = `const all = ['missing-fields'];`;

    assert.deepEqual(
        check(keys, {
            'view.ts': `${words}\nt(\`A.STATUS.\${status.toUpperCase()}\`);`,
        }).unused,
        []
    );
    assert.deepEqual(
        check(keys, { 'view.ts': `${words}\nt(\`A.STATUS.\${status}\`);` })
            .unused,
        keys
    );
});

test('reads a component and its template as one file', () => {
    const { unused } = check(['A.VERDICT.GOOD', 'A.VERDICT.GONE'], {
        'test.component.html': `{{ 'A.VERDICT.' + key() | translate }}`,
        'test.component.ts': `key = () => judge().toUpperCase();`,
        'judge.ts': `type Verdict = 'good' | 'poor';`,
    });

    assert.deepEqual(unused, ['A.VERDICT.GONE']);
});

test('follows a middle the same file adds to its start', () => {
    const { unused } = check(
        ['A.SHEET.ROWS.SEEK', 'A.SHEET.ROWS.GONE', 'A.SHEET.STEP.SEEK'],
        {
            'sheet.ts': `const T = 'A.SHEET.';\nthis.text(\`ROWS.\${row}\`);\nconst rows = { SEEK: 1 };`,
        }
    );

    assert.deepEqual(unused, ['A.SHEET.ROWS.GONE', 'A.SHEET.STEP.SEEK']);
});

test('follows a word cut from the end of another key', () => {
    const keys = ['A.LEFT_MINUTES', 'B.LEFT_MINUTES'];
    const sources = (cut) => ({
        'time.ts': `const key = 'A.LEFT_MINUTES';`,
        'row.ts': `const name = key.slice(key.${cut} + 1);\nt(\`B.\${name}\`);`,
    });

    assert.deepEqual(check(keys, sources(`lastIndexOf('.')`)).unused, []);
    assert.deepEqual(check(keys, sources(`indexOf('.')`)).unused, [
        'B.LEFT_MINUTES',
    ]);
});

test('completes a group with the tails written anywhere', () => {
    const { unused } = check(
        ['A.WAIT.TITLE', 'A.WAIT.GONE', 'A.SIZE', 'A.SIZE_ONE', 'A.SIZE_GONE'],
        {
            'wait.ts': `export const WAIT = 'A.WAIT';\nt('A.SIZE');`,
            'sheet.component.html': `{{ keys() + '.TITLE' | translate }}`,
            'count.ts': 'return `${base}_ONE`;',
        }
    );

    assert.deepEqual(unused, ['A.WAIT.GONE', 'A.SIZE_GONE']);
});

test('follows a tail that opens a hole', () => {
    const { unused } = check(
        [
            'A.LOAD.STEPS_DONE_MANY',
            'A.LOAD.STEPS_DONE_GONE',
            'A.LOAD.ROWS_MANY',
        ],
        {
            'load.ts': `const KEY = 'A.LOAD';\nt(\`\${KEY}.STEPS_DONE_\${n < 2 ? 'ONE' : 'MANY'}\`);`,
        }
    );

    assert.deepEqual(unused, ['A.LOAD.STEPS_DONE_GONE', 'A.LOAD.ROWS_MANY']);
});

test('lets a bare hole complete only the group beside it, or its constant', () => {
    const { unused } = check(
        ['A.NEW.FILMS', 'A.NEW.FILMS_MANY', 'A.NEW.GONE', 'A.OTHER.FILMS'],
        {
            'titles.ts': `export const NEW_KEYS = 'A.NEW';`,
            'page.ts': `t(\`\${NEW_KEYS}.\${kind}\`);\nt(\`\${NEW_KEYS}.\${kind}_\${size}\`);\nconst all = ['FILMS', 'MANY'];`,
            'other.ts': `const group = 'A.OTHER';`,
        }
    );

    assert.deepEqual(unused, ['A.NEW.GONE', 'A.OTHER.FILMS']);
});

test('does not take a one-word literal for a group of texts', () => {
    const keys = ['HOME.TITLE'];

    assert.deepEqual(
        check(keys, {
            'bar.ts': `label('HOME');`,
            'sheet.ts': `t(keys + '.TITLE');`,
        }).unused,
        keys
    );
    assert.deepEqual(
        check(keys, { 'bar.ts': `const HOME = 'HOME';\nt(HOME + '.TITLE');` })
            .unused,
        []
    );
});

test('reads the main process’s texts by property', () => {
    const { unused } = check(
        ['NATIVE.ALL_FILES', 'NATIVE.GONE_FILES', 'TRAY.OPEN', 'TRAY.GONE'],
        {
            'strings.ts': `const english = { allFiles: 'All', goneFiles: 'Gone' };`,
            'dialog.ts': `name: nativeStrings().allFiles;\nopen: strings.TRAY?.OPEN;`,
        }
    );

    assert.deepEqual(unused, ['NATIVE.GONE_FILES', 'TRAY.GONE']);
});

test('lets a kept text through, with its reason', () => {
    const { code, output } = check(
        ['CLOSE', 'CAST.SEARCHING'],
        { 'view.ts': `t('CLOSE');` },
        new Map([['CAST.SEARCHING', 'on hold']])
    );

    assert.equal(code, 0);
    assert.match(output, /\(kept=1\)$/m);
});

test('fails on a kept text that is shown again, or that left en.json', () => {
    const { code, output, unused } = check(
        ['CLOSE'],
        { 'view.ts': `t('CLOSE');` },
        new Map([
            ['CLOSE', 'shown again'],
            ['CAST.LEFT', 'left en.json'],
        ])
    );

    assert.equal(code, 1);
    assert.match(output, /^FAIL unused: entries of KEPT_KEYS/m);
    assert.deepEqual(unused, ['CLOSE', 'CAST.LEFT']);
});

test('fails when there is nothing to read, or en.json is not JSON', () => {
    const none = check(['CLOSE'], {});
    assert.equal(none.code, 1);
    assert.match(none.output, /^FAIL unused: no source file found$/m);

    writeFileSync(path.join(root, 'en.json'), '{');
    const lines = [];
    const code = run({
        repoRoot: root,
        enPath: path.join(root, 'en.json'),
        sourceRoots: ['src'],
        log: (line) => lines.push(line),
    });
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /^FAIL .*en\.json: /m);
});
