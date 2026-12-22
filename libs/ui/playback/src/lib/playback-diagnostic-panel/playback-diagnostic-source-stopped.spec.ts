import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    PlaybackDiagnosticCode,
    classifyNativePlaybackIssue,
    classifyNativePlaybackStall,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import {
    getDiagnosticDescriptionKey,
    getDiagnosticTitleKey,
} from './playback-diagnostic-view.util';

/**
 * 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 (Hugo, 10 Dec 2026 at 02:01: Prison
 * Break S01E11, 26 minutes in, +10 s → « Ce conteneur de flux n'est
 * probablement pas pris en charge … ouvre-la dans un lecteur externe comme
 * MPV, VLC ou IINA »). A film the app already read is no container issue:
 * the screen says the playback was cut off, and no text sends him to a
 * player the app no longer has (C318 c: the HTML5 player alone).
 */
const STOPPED = 'PLAYBACK_DIAGNOSTICS.SOURCE_STOPPED';
const mkv = () =>
    createPlaybackSourceMetadata({
        url: 'http://provider.test/series/u/p/921625.mkv',
        player: 'html5',
    });

function translations(language: 'fr' | 'en') {
    return JSON.parse(
        readFileSync(
            resolve(process.cwd(), `apps/web/src/assets/i18n/${language}.json`),
            'utf8'
        )
    ) as { PLAYBACK_DIAGNOSTICS: Record<string, Record<string, string>> };
}

describe('a film cut off after it played (3R-DIAG-CONTENEUR-PAR-EXTENSION-F5)', () => {
    it('names the cut, not the container, for a film read before', () => {
        const issue = classifyNativePlaybackIssue({ code: 4 }, mkv(), {
            sourceReadBefore: true,
        });

        expect(issue.code).toBe(PlaybackDiagnosticCode.NetworkError);
        expect(getDiagnosticTitleKey(issue)).toBe(`${STOPPED}.TITLE`);
        for (const [external, transferable] of [
            [false, true],
            [true, false],
            [false, false],
        ] as const) {
            expect(
                getDiagnosticDescriptionKey(issue, external, transferable)
            ).toBe(`${STOPPED}.DESCRIPTION`);
        }
    });

    // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: a jump in a film read before — its
    // provider answering 403 or 502 (Chromium's 2 at once), cutting each
    // connection (its 2 after 31 s), or refusing (stuck, no error: the
    // player's own count) — is the same cut, said the same way.
    it('names the cut for a jump that failed or stayed stuck in a film read before', () => {
        const failed = classifyNativePlaybackIssue(
            {
                code: 2,
                message:
                    'PipelineStatus::PIPELINE_ERROR_READ: FFmpegDemuxer: data source error',
            },
            mkv(),
            { sourceReadBefore: true }
        );
        const stuck = classifyNativePlaybackStall(mkv(), 10);

        for (const issue of [failed, stuck]) {
            expect(issue.code).toBe(PlaybackDiagnosticCode.NetworkError);
            expect(issue.sourceReadBefore).toBe(true);
            expect(getDiagnosticTitleKey(issue)).toBe(`${STOPPED}.TITLE`);
            expect(getDiagnosticDescriptionKey(issue, false, true)).toBe(
                `${STOPPED}.DESCRIPTION`
            );
        }
        expect(stuck).toEqual(
            expect.objectContaining({
                source: 'native',
                stalledSeconds: 10,
                nativeErrorCode: undefined,
            })
        );
    });

    it('keeps the plain network wording when nothing says the film was read', () => {
        const issue = classifyNativePlaybackIssue({ code: 2 }, mkv());

        expect(getDiagnosticTitleKey(issue)).toBe(
            'PLAYBACK_DIAGNOSTICS.NETWORK_ERROR.TITLE'
        );
        expect(
            getDiagnosticTitleKey(
                classifyNativePlaybackIssue({ code: 4 }, mkv())
            )
        ).toBe('PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CONTAINER.TITLE');
    });

    it.each(['fr', 'en'] as const)(
        '%s: says it, and sends to no player the app no longer has',
        (language) => {
            const texts = translations(language).PLAYBACK_DIAGNOSTICS;

            expect(texts['SOURCE_STOPPED']?.['TITLE']).toBeTruthy();
            expect(texts['SOURCE_STOPPED']?.['DESCRIPTION']).toBeTruthy();
            const said = [
                texts['UNSUPPORTED_CONTAINER'],
                texts['UNSUPPORTED_CODEC'],
                texts['BROWSER_ACCESS_ERROR'],
                texts['SOURCE_STOPPED'],
            ]
                .flatMap((block) => Object.values(block ?? {}))
                .join('\n');
            expect(said).not.toMatch(/\b(MPV|VLC|IINA)\b/);
        }
    );
});
