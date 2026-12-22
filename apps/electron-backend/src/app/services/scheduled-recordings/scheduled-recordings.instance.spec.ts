jest.mock('electron', () => ({
    app: { getPath: () => 'C:/Downloads' },
    powerMonitor: { on: jest.fn() },
}));
jest.mock('../../database/connection', () => ({ getDatabase: jest.fn() }));
jest.mock('../../events/database/recording-broadcast', () => ({
    broadcastRecordingsUpdate: jest.fn(),
}));

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    reserveRecordingFile,
    spawnCapture,
} from './scheduled-recordings.instance';

describe('scheduled recordings, wired', () => {
    let dir: string;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'aurora-sched-'));
    });
    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('reserves a new file, never one that exists, and creates the folder', () => {
        const folder = join(dir, 'Enregistrements');
        const first = reserveRecordingFile(folder, 'A (B)-20261120-210407.ts');
        const second = reserveRecordingFile(folder, 'A (B)-20261120-210407.ts');
        writeFileSync(join(folder, 'C-1.ts'), 'kept');
        const third = reserveRecordingFile(folder, 'C-1.ts');

        expect(first).toBe(join(folder, 'A (B)-20261120-210407.ts'));
        expect(second).toBe(join(folder, 'A (B)-20261120-210407-2.ts'));
        expect(third).toBe(join(folder, 'C-1-2.ts'));
        expect(readdirSync(folder).sort()).toEqual([
            'A (B)-20261120-210407-2.ts',
            'A (B)-20261120-210407.ts',
            'C-1-2.ts',
            'C-1.ts',
        ]);
    });

    it('stops a capture with q on stdin, like ffmpeg, and reports its last complaint', async () => {
        // A stand-in for ffmpeg: complains on stderr, exits 0 on `q`.
        const script = join(dir, 'fake-ffmpeg.cjs');
        writeFileSync(
            script,
            [
                "process.stderr.write('first line\\nlast line\\n');",
                "process.stdin.on('data', (d) => { if (String(d).includes('q')) process.exit(0); });",
                'setTimeout(() => process.exit(3), 20000);',
            ].join('\n')
        );
        const capture = spawnCapture(process.execPath, [script]);
        const exited = new Promise<[number | null, string]>((resolve) =>
            capture.onExit((code, tail) => resolve([code, tail]))
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
        capture.requestStop();
        await expect(exited).resolves.toEqual([0, 'last line']);
    });

    it('reports a binary that cannot start as an exit without code', async () => {
        const capture = spawnCapture(join(dir, 'no-ffmpeg.exe'), []);
        const exited = new Promise<number | null>((resolve) =>
            capture.onExit((code) => resolve(code))
        );
        await expect(exited).resolves.toBeNull();
    });
});
