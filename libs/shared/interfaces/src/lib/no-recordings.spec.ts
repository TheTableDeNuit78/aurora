import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la supprimer »):
// recordings left the app. The shared contracts no longer describe one: no
// recording metadata, programme overlap or scheduling module, no recording
// IPC channel, bridge method, session state or engine capability, and no
// recording folder setting. The `recordings` table stays in the database
// schema (C127 a) and files already recorded stay on disk.
const code = (file: string) =>
    readFileSync(resolve(__dirname, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');

describe('the shared contracts describe no recording (C125)', () => {
    it.each([
        'recording-metadata.interface.ts',
        'recording-program-overlap.util.ts',
        'recording-program-overlap.util.spec.ts',
        'scheduled-recording.interface.ts',
    ])('%s is gone', (file) => {
        expect(existsSync(resolve(__dirname, file))).toBe(false);
    });

    it.each([
        '../index.ts',
        'electron-api.interface.ts',
        'embedded-mpv-session.interface.ts',
        'ipc-commands.ts',
        'settings.interface.ts',
    ])('%s names no recording outside its comments', (file) => {
        expect(code(file).match(/recording/gi) ?? []).toEqual([]);
    });
});
