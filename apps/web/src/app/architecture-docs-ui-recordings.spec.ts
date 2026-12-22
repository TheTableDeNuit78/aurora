import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The recordings left Aurora (C125, Hugo, 24 Nov 2026 at 18:32: « si on peut
 * totalement la supprimer »). The architecture docs of the interface no longer
 * describe their code as present: a paragraph that still names a removed
 * piece says it left (C125). The engine's two docs have their own essay
 * (apps/electron-backend/src/app/architecture-docs-recordings.spec.ts).
 */
const candidates = [
    resolve(process.cwd(), 'docs/architecture'),
    resolve(process.cwd(), '../../docs/architecture'),
];
const directory =
    candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];

/** Covered by the engine's essay (the embedded MPV doc left: C318 c). */
const ENGINE_DOCS = new Set(['download-manager.md']);
/** A dated audit: its head says its recording rows are history (C125). */
const DATED_AUDIT = 'idle-work-audit-2026-09.md';

const REMOVED =
    /filterRecordingProgramsOverlap|RecordingsService|recording-queue|scheduled-recording|RecordingDetail|supportsRecordings|supportsScheduledRecordings|startRecording|stopRecording|recordingFolder|recording snapshots?|recording detail|recording-start/i;

describe('the architecture docs of the interface keep no recording (C125)', () => {
    const docs = readdirSync(directory).filter(
        (name) =>
            name.endsWith('.md') &&
            !ENGINE_DOCS.has(name) &&
            name !== DATED_AUDIT
    );

    it('finds the docs', () => {
        expect(docs).toContain('m3u-playlist-module.md');
    });

    it('names a removed piece only to say it left', () => {
        const stillPresent: string[] = [];
        for (const name of docs) {
            const paragraphs = readFileSync(join(directory, name), 'utf8')
                .replace(/\r\n/g, '\n')
                .split(/\n\s*\n/);
            for (const paragraph of paragraphs) {
                if (REMOVED.test(paragraph) && !/C125/.test(paragraph)) {
                    stillPresent.push(
                        `${name}: ${paragraph.match(REMOVED)?.[0]}`
                    );
                }
            }
        }
        expect(stillPresent).toEqual([]);
    });

    it('keeps the dated audit marked as history', () => {
        expect(readFileSync(join(directory, DATED_AUDIT), 'utf8')).toContain(
            'Recordings left the app afterwards too (C125'
        );
    });
});
