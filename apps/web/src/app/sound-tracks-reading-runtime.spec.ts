import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StreamProbeService } from '@iptvnator/services';
import { fileURLToPath } from 'node:url';

const quiet = jest.fn<Promise<void>, [unknown]>();
const playing = jest.fn<Promise<void>, [unknown]>();
jest.unstable_mockModule(
    fileURLToPath(new URL('./xtream-daily-update-runtime.ts', import.meta.url)),
    () => ({ whenNothingPlays: quiet, whenSomethingPlays: playing })
);
const {
    SOUND_TRACKS_EVERY_MS,
    SOUND_TRACKS_FIRST_MS,
    SOUND_TRACKS_RETRY_MS,
    startSoundTracksReading,
} = await import('./sound-tracks-reading-runtime');

const host = window as unknown as { electron?: unknown };
const ADDRESS = 'http://synthetic.example/movie/u/p/1.mkv';

describe('when the sound tracks are read', () => {
    const original = host.electron;
    const read = jest.fn<Promise<string | null>, []>();
    const stop = jest.fn(async () => undefined);
    const noteStream = jest.fn();
    /** Something starts to play, for whoever watches. */
    let play: () => void = () => undefined;

    beforeEach(() => {
        jest.useFakeTimers();
        for (const mock of [read, stop, noteStream, quiet, playing])
            mock.mockReset();
        read.mockResolvedValue(ADDRESS);
        stop.mockResolvedValue(undefined);
        quiet.mockResolvedValue(undefined);
        playing.mockImplementation(
            () => new Promise<void>((resolve) => (play = resolve))
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: StreamProbeService, useValue: { noteStream } },
            ],
        });
    });
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
        host.electron = original;
    });

    const start = (
        bridge: unknown = {
            readSoundTracks: read,
            stopReadingSoundTracks: stop,
        }
    ) => {
        host.electron = bridge;
        startSoundTracksReading(TestBed.inject(EnvironmentInjector));
    };

    it('starts two minutes after the launch, then every thirty, each address noted as ours', async () => {
        start();
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_FIRST_MS - 1);
        expect(read).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(read).toHaveBeenCalledTimes(1);
        expect(noteStream.mock.calls).toEqual([[ADDRESS]]);

        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_EVERY_MS - 1);
        expect(read).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(read).toHaveBeenCalledTimes(2);
        // Nothing played meanwhile: one watch for both.
        expect(playing).toHaveBeenCalledTimes(1);
        expect(stop).not.toHaveBeenCalled();
    });

    it('comes back sooner after a pass that opened nothing, or failed', async () => {
        read.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('x'));
        start();
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_FIRST_MS);
        expect(noteStream).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_RETRY_MS);
        expect(read).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_RETRY_MS);
        expect(read).toHaveBeenCalledTimes(3);
    });

    it('waits for nothing to play, and stops as soon as something does', async () => {
        let ends!: () => void;
        quiet.mockReturnValue(new Promise<void>((resolve) => (ends = resolve)));
        let answer!: (address: string) => void;
        read.mockReturnValue(
            new Promise<string>((resolve) => (answer = resolve))
        );
        start();
        await jest.advanceTimersByTimeAsync(
            SOUND_TRACKS_FIRST_MS + SOUND_TRACKS_EVERY_MS
        );
        expect(read).not.toHaveBeenCalled();
        ends();
        await jest.advanceTimersByTimeAsync(0);
        expect(read).toHaveBeenCalledTimes(1);

        expect(stop).not.toHaveBeenCalled();
        play();
        await jest.advanceTimersByTimeAsync(0);
        expect(stop).toHaveBeenCalledTimes(1);
        // Cut, it says what it had opened: noted before ▶ asks.
        answer(ADDRESS);
        await jest.advanceTimersByTimeAsync(0);
        expect(noteStream.mock.calls).toEqual([[ADDRESS]]);

        // The next pass is watched again.
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_EVERY_MS);
        expect(playing).toHaveBeenCalledTimes(2);
    });

    it('asks nothing offline, on the phone, with an older preload, or once the app is gone', async () => {
        start(null);
        start({ readSoundTracks: read });
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_FIRST_MS);
        expect(read).not.toHaveBeenCalled();

        const online = jest
            .spyOn(navigator, 'onLine', 'get')
            .mockReturnValue(false);
        start();
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_FIRST_MS);
        expect(read).not.toHaveBeenCalled();
        online.mockRestore();
        await jest.advanceTimersByTimeAsync(SOUND_TRACKS_RETRY_MS);
        expect(read).toHaveBeenCalledTimes(1);

        TestBed.resetTestingModule();
        await jest.advanceTimersByTimeAsync(2 * SOUND_TRACKS_EVERY_MS);
        expect(read).toHaveBeenCalledTimes(1);
    });
});
