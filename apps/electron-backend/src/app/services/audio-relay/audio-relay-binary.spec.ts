import { sep } from 'node:path';
import { resolveBundledFfmpeg } from './audio-relay-binary';

describe('resolveBundledFfmpeg', () => {
    it('points a packaged path at app.asar.unpacked, where Windows can run it', () => {
        const packed = [
            'C:',
            'Aurora',
            'resources',
            'app.asar',
            'node_modules',
            'ffmpeg-static',
            'ffmpeg.exe',
        ].join(sep);
        const seen: string[] = [];

        const resolved = resolveBundledFfmpeg(
            () => packed,
            (path) => {
                seen.push(path);
                return true;
            }
        );

        expect(resolved).toBe(
            packed.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
        );
        expect(seen).toEqual([resolved]);
    });

    it('keeps a development path as it is', () => {
        const dev = [
            'C:',
            'src',
            'node_modules',
            'ffmpeg-static',
            'ffmpeg.exe',
        ].join(sep);

        expect(
            resolveBundledFfmpeg(
                () => dev,
                () => true
            )
        ).toBe(dev);
    });

    it('answers null for a missing binary, a missing module or no path', () => {
        expect(
            resolveBundledFfmpeg(
                () => '/nowhere/ffmpeg',
                () => false
            )
        ).toBeNull();
        expect(
            resolveBundledFfmpeg(() => {
                throw new Error('Cannot find module');
            })
        ).toBeNull();
        expect(
            resolveBundledFfmpeg(
                () => null,
                () => true
            )
        ).toBeNull();
    });

    it('finds the ffmpeg installed with this repository', () => {
        expect(resolveBundledFfmpeg()).toMatch(/ffmpeg(\.exe)?$/);
    });
});
