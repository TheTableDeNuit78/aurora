/**
 * C125 (Hugo, 24 Nov 2026: « l'option enregistrement, en vrai, je m'en fous.
 * Donc si on peut totalement la supprimer »): the recordings left the main
 * process. The architecture doc that described its engine — the download
 * manager — must never describe it again: none of the removed files, classes,
 * functions or IPC channels, and it says why. The embedded MPV doc, the other
 * one, left with the player (C318 c).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DOCS = ['download-manager.md'];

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

    // C318 c (Hugo, 3 Dec 2026: « supprimer … MPV intégré »): the addon, its
    // recording code included, left the app (3b1 to 3b3a), so its doc left
    // too; the docs that linked to it say it left.
    it('the embedded MPV doc left with the player (C318 c)', () => {
        const architecture = resolve(
            __dirname,
            '../../../../docs/architecture'
        );
        expect(
            existsSync(resolve(architecture, 'embedded-mpv-native.md'))
        ).toBe(false);
        for (const doc of [
            'download-manager.md',
            'nx-workspace-boundaries.md',
            'player-controls-contract.md',
            'embedded-inline-playback.md',
        ]) {
            const text = readFileSync(resolve(architecture, doc), 'utf8');
            expect({
                doc,
                links: text.includes('embedded-mpv-native.md'),
            }).toEqual({ doc, links: false });
            expect({ doc, saysWhy: /C318 c/.test(text) }).toEqual({
                doc,
                saysWhy: true,
            });
        }
    });
});
