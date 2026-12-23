/** `node --test mobile-shell/tools/*.test.mjs`. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { judge, readPasses, tonight } from './judge-memory.mjs';

const TOOL = fileURLToPath(new URL('./judge-memory.mjs', import.meta.url));
const night = (home, more = {}) => ({ held: { home }, ...more });
const quiet = [300, 302, 298, 301, 299].map((home) => night(home));
const line = (app, page) =>
    `SEEN memory ${JSON.stringify({ home: { app, page }, afterFilm: { app, page: page + 40 } })}\n`;

test('a night is the middle of its passes, the app and its page together', () => {
    const log = `PASS one\n${line(100, 200)}SEEN other {"a":{}}\n${line(100, 900)}${line(110, 200)}`;
    const passes = readPasses(log);
    assert.equal(passes.length, 3);
    assert.deepEqual(tonight(passes), { home: 310, afterFilm: 350 });
});

test('the first nights are only said', () => {
    const { lines, over, refused } = judge(quiet.slice(0, 2), { home: 900 });
    assert.match(lines[0], /^SEEN home: 900 MB, not judged yet \(2 of 3/);
    assert.deepEqual([over, refused], [[], []]);
});

test('8 MB more warns, 12 MB more refuses the second night in a row', () => {
    const said = (nights, home) => judge(nights, { home });
    assert.match(said(quiet, 307).lines[0], /^PASS .*300 usually \(\+7\)/);
    assert.match(said(quiet, 250).lines[0], /^PASS .*\(-50\)/);
    assert.match(said(quiet, 308).lines[0], /^WARN/);
    assert.deepEqual(said(quiet, 311).over, []);

    const first = said(quiet, 312);
    assert.match(first.lines[0], /^WARN .*again tomorrow/);
    assert.deepEqual([first.over, first.refused], [['home'], []]);

    const again = said([...quiet, night(312, { over: ['home'] })], 312);
    assert.match(again.lines[0], /^FAIL .*300 usually/);
    assert.deepEqual(again.refused, ['home']);

    const gone = [...quiet, night(312, { over: ['home'] }), night(300)];
    assert.deepEqual(said(gone, 312).refused, [], 'Not in a row.');
});

test('too heavy for weeks, it is still refused; wanted, it is the new measure', () => {
    const heavy = Array.from({ length: 12 }, () =>
        night(340, { over: ['home'] })
    );
    assert.deepEqual(judge([...quiet, ...heavy], { home: 340 }).refused, [
        'home',
    ]);
    const wanted = night(340, { over: ['home'], wanted: 'the new player' });
    const { lines, refused } = judge([...quiet, wanted], { home: 341 });
    assert.match(lines[0], /^PASS .*340 usually/);
    assert.deepEqual(refused, []);
    const more = judge([...quiet, wanted], { home: 353 });
    assert.deepEqual([more.over, more.refused], [['home'], []], 'A first one.');
    const again = night(353, { over: ['home'] });
    assert.deepEqual(judge([...quiet, wanted, again], { home: 353 }).refused, [
        'home',
    ]);
    const unknown = judge([...quiet, wanted], { afterFilm: 400 });
    assert.match(unknown.lines[0], /^SEEN .*not judged yet \(0 of 3/);
});

test('only the last ten nights count', () => {
    const old = Array.from({ length: 20 }, () => night(200));
    const recent = Array.from({ length: 10 }, () => night(300));
    assert.match(
        judge([...old, ...recent], { home: 301 }).lines[0],
        /300 usually/
    );
});

test('the command keeps the night, and says no when it must', (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'aurora-memory-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const history = join(folder, 'nights.json');
    const pass = (name, count, page) => {
        const log = join(folder, name);
        writeFileSync(log, line(100, page).repeat(count));
        return log;
    };
    const run = (...logs) => {
        const { status, stdout, stderr } = spawnSync(
            process.execPath,
            [TOOL, history, ...logs],
            { encoding: 'utf8' }
        );
        assert.equal(stderr, '');
        return { status, stdout };
    };

    const few = run(pass('few.txt', 11, 200));
    assert.equal(few.status, 2);
    assert.match(few.stdout, /11 passes, 12 are needed/);
    assert.ok(!existsSync(history), 'A night too short is not kept.');

    const phones = [1, 2, 3].map((n) => pass(`phone-${n}.txt`, 4, 200));
    for (let nights = 0; nights < 3; nights++) {
        assert.equal(run(...phones).status, 0);
    }
    const heavy = [1, 2, 3].map((n) => pass(`heavy-${n}.txt`, 4, 232));
    assert.equal(run(...heavy).status, 0, 'The first night only warns.');
    const refused = run(...heavy);
    assert.equal(refused.status, 1);
    assert.match(refused.stdout, /FAIL home: 332 MB, 300 usually \(\+32\)/);
    const kept = JSON.parse(readFileSync(history, 'utf8'));
    assert.deepEqual(
        kept.map(({ held, over }) => [held.home, over ?? null]),
        [
            [300, null],
            [300, null],
            [300, null],
            [332, ['home', 'afterFilm']],
            [332, ['home', 'afterFilm']],
        ]
    );
});
