import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import {
    e2eTraceVariable,
    startElectronTraceWhenAsked,
    type TraceableElectronApplication,
} from '../e2e-trace';

type FakeApplication = TraceableElectronApplication & {
    readonly calls: string[];
};

function fakeApplication({
    startFails = false,
    stopFails = false,
} = {}): FakeApplication {
    const calls: string[] = [];
    const tracing = {
        start: async (options: {
            screenshots: boolean;
            snapshots: boolean;
        }) => {
            calls.push(
                `start screenshots=${options.screenshots} snapshots=${options.snapshots}`
            );
            if (startFails) throw new Error('tracing start refused');
        },
        stop: async ({ path }: { path: string }) => {
            calls.push(`stop ${path}`);
            if (stopFails) throw new Error('context already closed');
        },
    };
    return {
        calls,
        close: async () => {
            calls.push('close');
        },
        context: () => ({ tracing }),
    };
}

function traceFolder(): string {
    return join(mkdtempSync(join(tmpdir(), 'aurora-e2e-trace-')), 'traces');
}

function quietly<T>(run: () => Promise<T>): Promise<T> {
    const warn = console.warn;
    console.warn = () => undefined;
    return run().finally(() => {
        console.warn = warn;
    });
}

describe('Electron e2e trace (3O-TRACE-AU-REJEU-ROUGE-OUI-F4)', () => {
    it('changes nothing when the variable is not set', async () => {
        const app = fakeApplication();
        const close = app.close;
        const path = await startElectronTraceWhenAsked(app, {}, 'a test');
        assert.equal(path, undefined);
        assert.equal(app.close, close);
        await app.close();
        assert.deepEqual(app.calls, ['close']);
    });

    it('records every launch and saves the trace in its folder before the app closes', async () => {
        const folder = traceFolder();
        try {
            const app = fakeApplication();
            const path = await startElectronTraceWhenAsked(
                app,
                { [e2eTraceVariable]: folder },
                'opens the guide: 21:00 › sheet'
            );
            assert.ok(path, 'a trace path');
            assert.equal(dirname(path), folder);
            assert.match(
                path,
                /[\\/]opens-the-guide-21-00-sheet-\d+-\d+\.zip$/
            );
            assert.ok(existsSync(folder), 'the folder is created');
            await app.close();
            assert.deepEqual(app.calls, [
                'start screenshots=true snapshots=true',
                `stop ${path}`,
                'close',
            ]);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('saves the trace once when the app is closed twice', async () => {
        const folder = traceFolder();
        try {
            const app = fakeApplication();
            const path = await startElectronTraceWhenAsked(
                app,
                { [e2eTraceVariable]: folder },
                'twice'
            );
            await app.close();
            await app.close();
            assert.deepEqual(app.calls, [
                'start screenshots=true snapshots=true',
                `stop ${path}`,
                'close',
                'close',
            ]);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('gives each launch its own file, even under the same title', async () => {
        const folder = traceFolder();
        try {
            const environment = { [e2eTraceVariable]: folder };
            const first = await startElectronTraceWhenAsked(
                fakeApplication(),
                environment,
                'same'
            );
            const second = await startElectronTraceWhenAsked(
                fakeApplication(),
                environment,
                'same'
            );
            assert.notEqual(first, second);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('never fails the test: a refused start leaves the app as it was', async () => {
        const folder = traceFolder();
        try {
            const app = fakeApplication({ startFails: true });
            const close = app.close;
            const path = await quietly(() =>
                startElectronTraceWhenAsked(
                    app,
                    { [e2eTraceVariable]: folder },
                    'refused'
                )
            );
            assert.equal(path, undefined);
            assert.equal(app.close, close);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('never fails the test: an app whose context cannot be read is left as it was', async () => {
        const folder = traceFolder();
        try {
            const app = fakeApplication();
            const close = app.close;
            app.context = () => {
                throw new Error('application already closed');
            };
            const path = await quietly(() =>
                startElectronTraceWhenAsked(
                    app,
                    { [e2eTraceVariable]: folder },
                    'closed'
                )
            );
            assert.equal(path, undefined);
            assert.equal(app.close, close);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('never fails the test: a trace that cannot be saved still closes the app', async () => {
        const folder = traceFolder();
        try {
            const app = fakeApplication({ stopFails: true });
            const path = await startElectronTraceWhenAsked(
                app,
                { [e2eTraceVariable]: folder },
                'lost'
            );
            await quietly(() => app.close());
            assert.deepEqual(app.calls, [
                'start screenshots=true snapshots=true',
                `stop ${path}`,
                'close',
            ]);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('names a launch outside a Playwright test after Electron', async () => {
        const folder = traceFolder();
        try {
            const path = await startElectronTraceWhenAsked(fakeApplication(), {
                [e2eTraceVariable]: folder,
            });
            assert.match(path ?? '', /[\\/]electron-\d+-\d+\.zip$/);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });
});
