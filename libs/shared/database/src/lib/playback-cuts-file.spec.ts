import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { IPTVNATOR_E2E_DATA_DIR_ENV } from './path-utils';
import {
    keepPlaybackCut,
    PLAYBACK_CUTS_FILE,
    PLAYBACK_CUTS_KEPT,
} from './playback-cuts-file';

const CUT = {
    at: Date.UTC(2026, 11, 22, 20, 24, 5),
    positionSeconds: 2918,
    durationSeconds: 8861,
    place: 'full',
    attempts: 1,
    end: 'full',
};

describe('the cuts kept on the PC (C647 B)', () => {
    const before = process.env[IPTVNATOR_E2E_DATA_DIR_ENV];
    let dir: string;
    const lines = () =>
        readFileSync(join(dir, PLAYBACK_CUTS_FILE), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Record<string, unknown>);

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'cuts-'));
        process.env[IPTVNATOR_E2E_DATA_DIR_ENV] = dir;
    });

    afterEach(() => {
        jest.restoreAllMocks();
        rmSync(dir, { recursive: true, force: true });
        if (before === undefined)
            delete process.env[IPTVNATOR_E2E_DATA_DIR_ENV];
        else process.env[IPTVNATOR_E2E_DATA_DIR_ENV] = before;
    });

    it('keeps when, where, what the account said and the end — never an address, a title or a password', () => {
        expect(
            keepPlaybackCut({
                ...CUT,
                streamUrl: 'http://provider.test/movie/HUGO/MY_PASS/42.mkv',
                title: 'Le film',
            })
        ).toBe(true);
        expect(
            keepPlaybackCut({
                ...CUT,
                positionSeconds: 'http://provider.test/HUGO',
                durationSeconds: -1,
                place: 'MY_PASS',
                end: 'restarted',
            })
        ).toBe(true);
        expect(lines()).toEqual([
            { ...CUT, at: '2026-12-22T20:24:05.000Z' },
            {
                at: '2026-12-22T20:24:05.000Z',
                positionSeconds: null,
                durationSeconds: null,
                place: null,
                attempts: 1,
                end: 'restarted',
            },
        ]);
    });

    it.each([
        ['nothing', undefined],
        ['a text', 'cut'],
        ['an end nobody knows', { ...CUT, end: 'MY_PASS' }],
        ['no time', { ...CUT, at: null }],
        ['more tries than the app makes', { ...CUT, attempts: 4 }],
    ])('keeps no line for %s', (_, told) => {
        expect(keepPlaybackCut(told)).toBe(false);
        expect(lines).toThrow();
    });

    it('keeps the newest ones only', () => {
        const old = JSON.stringify({ positionSeconds: 0 });
        writeFileSync(
            join(dir, PLAYBACK_CUTS_FILE),
            `${old}\n`.repeat(PLAYBACK_CUTS_KEPT)
        );
        expect(keepPlaybackCut(CUT)).toBe(true);
        const kept = lines();
        expect(kept).toHaveLength(PLAYBACK_CUTS_KEPT);
        expect(kept.at(-1)).toMatchObject({ positionSeconds: 2918 });
    });

    it('loses the line, not the film, on a disk that refuses it', () => {
        const warned = jest.spyOn(console, 'warn').mockImplementation();
        // A file where the data directory should be.
        rmSync(dir, { recursive: true, force: true });
        writeFileSync(dir, '');
        expect(keepPlaybackCut(CUT)).toBe(true);
        expect(warned).toHaveBeenCalledTimes(1);
    });
});
