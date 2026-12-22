/**
 * C125 (Hugo, 24 Nov 2026: « l'option enregistrement, en vrai, je m'en fous.
 * Donc si on peut totalement la supprimer »): the recordings left the main
 * process. The two architecture docs that described its engine — the download
 * manager and the embedded MPV — must never describe it again: none of the
 * removed files, classes, functions or IPC channels, and they say why.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DOCS = ['download-manager.md', 'embedded-mpv-native.md'];

// Each one left the app with C125: the main process's engine (no match in
// apps/electron-backend/src), then the renderer's recordings service, the two
// runtime-capability switches it read and the preload method they asked about
// (S3-services: in libs/services/src, only the specs that prove them gone).
const GONE = [
    'RecordingsService',
    'supportsRecordings',
    'supportsScheduledRecordings',
    'recordingsGetList',
    'EmbeddedMpvRecordingTracker',
    'embedded-mpv-recording-tracker',
    'onRecordingInterrupted',
    'recording-recovery',
    'reconcileStaleRecordings',
    'recordings.events',
    'recording-schedule',
    'scheduled-recordings',
    'startEmbeddedMpvRecording',
    'stopEmbeddedMpvRecording',
    'isManagedRecordingFile',
    'RECORDINGS_GET_LIST',
    'RECORDINGS_UPDATE_PROGRAMS',
];

describe('the architecture docs describe no recording engine (C125)', () => {
    it.each(DOCS)('%s names none of the removed recording pieces', (doc) => {
        const text = readFileSync(
            resolve(__dirname, '../../../../docs/architecture', doc),
            'utf8'
        );
        expect(GONE.filter((name) => text.includes(name))).toEqual([]);
        expect(text).toMatch(/Aurora records no broadcast \(C125/);
    });

    // S3-C222-cpp took the recording C++ out of the Windows/Linux addon and the
    // frame-copy helper, and S3-communs took `recording` out of the engine's
    // capabilities: the MPV doc no longer says the addon keeps those methods,
    // nor that it reports a recording capability or reconciles a recording
    // reply — only the macOS addon, which nothing calls, still has that code.
    it('embedded-mpv-native.md says the Windows/Linux C++ records nothing', () => {
        const text = readFileSync(
            resolve(
                __dirname,
                '../../../../docs/architecture/embedded-mpv-native.md'
            ),
            'utf8'
        );
        expect(text).not.toMatch(/The addon keeps those methods/);
        expect(text).not.toMatch(/recording: false/);
        expect(text).not.toMatch(/\(or a recording start\/stop reply\)/);
        expect(text).not.toMatch(/aspect,\s+recording\)/);
        expect(text).toMatch(
            /The Windows and Linux addon and the frame-copy helper record nothing/
        );
        expect(text).toMatch(
            /`embedded_mpv\.mm`[^)]*\)\s+keeps its recording code/
        );
    });
});
