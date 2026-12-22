// Aurora asks its provider for no title he did not start (Hugo, 18 Dec 2026 at 23:19: "tous les trucs en lien avec masquer
// ceux qui ne répondent pas pour film, série et direct. Parce qu'en vrai c'est chiant si ça fouille en arrière-plan […] les
// triangles sur les affiches dans le direct et le sablier"; his go at 23:29). No channel is asked in the background, no film
// as its page opens, no tile carries a ⚠ or an hourglass for it, and no button hides one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const sources = execFileSync(
    'git',
    [
        '-C',
        root,
        'ls-files',
        '-co',
        '--exclude-standard',
        'apps/electron-backend/src',
        'apps/web-backend/src',
        'apps/web/src',
        'libs',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
)
    .split('\n')
    .filter(
        (file) =>
            /\.(?:ts|html|scss)$/u.test(file) &&
            !/\.(?:spec|fixtures?)\.ts$/u.test(file) &&
            existsSync(path.join(root, file))
    );

// Where what an Aurora of before kept of those titles is deleted: nothing else names it.
const FORGETTING = [
    'apps/electron-backend/src/app/services/retired-store-keys.ts',
    'apps/web-backend/src/app/storage/forget-muted-titles.ts',
    'apps/web/src/app/forget-muted-titles.ts',
    'libs/shared/database/src/lib/backup-lists.ts',
];

test('no source checks, marks or hides the titles that do not answer', () => {
    assert.ok(sources.length > 500, `${sources.length} files`);
    const checking =
        /LiveChannelCheck|withMutedTitles|live-check-everywhere|LIVE_CHECK_EVERYWHERE|aurora-live-asked|hide-muted|hideMuted|setMutedLiveShown|channel-(?:tile|list)-muted|grid-card--muted|hourglass_top/;
    assert.deepEqual(
        sources.filter(
            (file) => !FORGETTING.includes(file) && checking.test(read(file))
        ),
        []
    );
});

test('nothing shares or keeps them: no route, no backup, no setting; what is left is only deleted', () => {
    const keeping =
        /aurora-muted|auroraMuted|AURORA_MUTED|HOSTED_MIRROR_MUTED|mirrorMuted|['":]muted-(?:read|apply|revision|pruned)|lists\.muted|SCOPE\}muted/;
    assert.deepEqual(
        sources.filter((file) => keeping.test(read(file))).sort(),
        FORGETTING
    );
});

test('a stream is asked only for the title playing (its sound), a playback that failed, or the other sources of the film shown', () => {
    const asking = /\bprobes?\s*\.\s*probe(?:OnDemand)?\s*\(/u;
    assert.deepEqual(
        sources
            .filter((file) => file.endsWith('.ts') && asking.test(read(file)))
            .sort(),
        [
            'libs/portal/xtream/feature/src/lib/vod-details/vod-multi-source-probe.ts',
            'libs/portal/xtream/feature/src/lib/xtream-failed-title-check.ts',
            'libs/ui/playback/src/lib/html-video-player/html-video-relay-source.ts',
        ]
    );
});
