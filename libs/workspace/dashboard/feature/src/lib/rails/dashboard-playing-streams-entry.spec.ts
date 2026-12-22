import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as entry from '@iptvnator/ui/playback/playing-streams';

/** Every code file of the dashboard feature, its specs and helpers left out. */
function codeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory())
            return name === 'testing' ? [] : codeFiles(path);
        return /\.ts$/.test(name) && !/\.(spec|test|spec-data)\.ts$/.test(name)
            ? [path]
            : [];
    });
}

/** A file's code, its comments taken out. */
function codeOf(file: string): string {
    return readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
}

// 30 Nov 2026: R4's home-rail channel checks read which streams play from
// the `@iptvnator/ui/playback` barrel. Its static imports are every web player
// (video.js, hls.js, shaka, mpegts, artplayer: 2.6 MB) and the embedded one,
// so the home page loaded them before its first content: startup 381 → 501 ms
// (409 → 513 without animations) against the build before, the "Le démarrage"
// ceiling fallen (558 ms for 480). The service has its own entry
// (docs/architecture/nx-workspace-boundaries.md); the ceiling guards the time.
describe('the dashboard never loads the players (startup, 30 Nov 2026)', () => {
    const src = resolve(__dirname, '../..');

    it('no dashboard file imports the @iptvnator/ui/playback barrel', () => {
        const files = codeFiles(src);
        expect(files.length).toBeGreaterThan(10);
        const offenders = files
            .filter((file) =>
                /from\s+['"]@iptvnator\/ui\/playback['"]|import\(\s*['"]@iptvnator\/ui\/playback['"]\s*\)/.test(
                    codeOf(file)
                )
            )
            .map((file) => relative(src, file));
        expect(offenders).toEqual([]);
    });

    it('the playing streams have their own entry, the service file alone', () => {
        const paths = JSON.parse(
            readFileSync(
                resolve(__dirname, '../../../../../../../tsconfig.base.json'),
                'utf8'
            )
        ).compilerOptions.paths as Record<string, string[]>;
        expect(paths['@iptvnator/ui/playback/playing-streams']).toEqual([
            'libs/ui/playback/src/lib/web-player-view/playing-streams.service.ts',
        ]);
    });

    it('the entry gives the service the home rails ask', () => {
        expect(typeof entry.PlayingStreamsService).toBe('function');
    });
});
