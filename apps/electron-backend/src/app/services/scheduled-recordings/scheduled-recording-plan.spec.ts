import {
    buildRecordingArgs,
    decideSchedule,
    MAX_TIMER_SLICE_MS,
    RECORDING_LEAD_MS,
    RECORDING_TAIL_MS,
    recordingFileName,
    recordingWindow,
    restartDelayMs,
    timerSliceMs,
} from './scheduled-recording-plan';

const at = (hh: number, mm: number) => new Date(2026, 10, 20, hh, mm).getTime();

describe('scheduled recording plan', () => {
    describe('recordingWindow', () => {
        it('starts a minute early and stops two minutes late', () => {
            expect(recordingWindow(at(21, 5), at(22, 45), at(19, 5))).toEqual({
                startAtMs: at(21, 5) - RECORDING_LEAD_MS,
                stopAtMs: at(22, 45) + RECORDING_TAIL_MS,
            });
        });

        it('still records a programme already under way, until its end', () => {
            expect(
                recordingWindow(at(18, 30), at(20, 0), at(19, 5))?.stopAtMs
            ).toBe(at(20, 0) + RECORDING_TAIL_MS);
        });

        it('refuses a programme that already ended, or nonsense times', () => {
            expect(recordingWindow(at(17, 0), at(18, 0), at(19, 5))).toBeNull();
            expect(recordingWindow(at(21, 0), at(21, 0), at(19, 5))).toBeNull();
            expect(recordingWindow(at(22, 0), at(21, 0), at(19, 5))).toBeNull();
            expect(
                recordingWindow(Number.NaN, at(21, 0), at(19, 5))
            ).toBeNull();
        });
    });

    describe('decideSchedule (old D134 and D391, adapted)', () => {
        const entry = {
            startAtMs: at(21, 4),
            stopAtMs: at(22, 47),
            programStopMs: at(22, 45),
        };

        it('waits until the start', () => {
            expect(decideSchedule(entry, at(19, 5))).toEqual({
                kind: 'wait',
                inMs: at(21, 4) - at(19, 5),
            });
        });

        it('starts late but still stops at the planned time', () => {
            expect(decideSchedule(entry, at(22, 0))).toEqual({
                kind: 'start',
                stopInMs: at(22, 47) - at(22, 0),
            });
            expect(decideSchedule(entry, at(21, 4))).toEqual({
                kind: 'start',
                stopInMs: at(22, 47) - at(21, 4),
            });
        });

        it('never catches up a programme that ended: missed', () => {
            expect(decideSchedule(entry, at(22, 45))).toEqual({
                kind: 'missed',
            });
            expect(decideSchedule(entry, at(23, 30))).toEqual({
                kind: 'missed',
            });
        });
    });

    it('slices long waits into days (a 25-day timeout fires at once)', () => {
        expect(timerSliceMs(5_000)).toBe(5_000);
        expect(timerSliceMs(-3)).toBe(0);
        expect(timerSliceMs(40 * 24 * 3600 * 1000)).toBe(MAX_TIMER_SLICE_MS);
        expect(MAX_TIMER_SLICE_MS).toBeLessThan(2 ** 31 - 1);
    });

    it('waits 2 s, 4 s… then 15 s at most between two tries', () => {
        expect([1, 2, 3, 7, 8, 30].map(restartDelayMs)).toEqual([
            2_000, 4_000, 6_000, 14_000, 15_000, 15_000,
        ]);
        expect(restartDelayMs(0)).toBe(2_000);
    });

    describe('buildRecordingArgs', () => {
        it('copies every picture and sound track into MPEG-TS', () => {
            const args = buildRecordingArgs(
                { url: 'http://panel.example/live/u/p/7.ts' },
                'C:\\Rec\\a.ts'
            );
            expect(args.slice(-14)).toEqual([
                '-i',
                'http://panel.example/live/u/p/7.ts',
                '-map',
                '0:v?',
                '-map',
                '0:a?',
                '-c',
                'copy',
                '-sn',
                '-dn',
                '-f',
                'mpegts',
                '-y',
                'C:\\Rec\\a.ts',
            ]);
            expect(args).not.toContain('-nostdin');
            expect(args).not.toContain('-user_agent');
            expect(args).not.toContain('-headers');
        });

        it('reads only from the network and retries a dropped connection', () => {
            const args = buildRecordingArgs(
                { url: 'https://x/y.m3u8' },
                'o.ts'
            );
            const whitelist = args[args.indexOf('-protocol_whitelist') + 1];
            expect(whitelist.split(',')).not.toContain('file');
            expect(args[args.indexOf('-reconnect_streamed') + 1]).toBe('1');
            expect(args.indexOf('-reconnect')).toBeLessThan(args.indexOf('-i'));
        });

        it("sends the playlist's headers on one line each, never two", () => {
            const args = buildRecordingArgs(
                {
                    url: 'http://x/y.ts',
                    userAgent: ' VLC/3.0 \r\n',
                    referer: 'http://ref/\nX-Evil: 1',
                    origin: '',
                },
                'o.ts'
            );
            expect(args[args.indexOf('-user_agent') + 1]).toBe('VLC/3.0');
            expect(args[args.indexOf('-headers') + 1]).toBe(
                'Referer: http://ref/ X-Evil: 1\r\n'
            );
        });
    });

    describe('recordingFileName', () => {
        const when = new Date(2026, 10, 20, 21, 4, 7);

        it('names the programme, then the channel, then the time', () => {
            expect(
                recordingFileName('Trois Lunes', 'FR - CINÉ RIVAGE HD', when)
            ).toBe('Trois Lunes (FR - CINÉ RIVAGE HD)-20261120-210407.ts');
        });

        it('replaces what Windows refuses and keeps a name when both are empty', () => {
            expect(recordingFileName('Q/R: 1*2?', '', when)).toBe(
                'Q_R_ 1_2_-20261120-210407.ts'
            );
            expect(recordingFileName(' ', ' ', when)).toBe(
                'Aurora recording-20261120-210407.ts'
            );
        });
    });
});
