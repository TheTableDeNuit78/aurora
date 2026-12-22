/**
 * C318 c (Hugo, 3 Dec 2026 at 14:18: « supprime les autres ») and
 * 3R-LECTEURS-HTML5-SEUL-F5: MPV, VLC and the launch in an external player
 * left the app, and the dead-code sweep took their last pieces out of the
 * code (Hugo, 18 Dec 2026 at 13:20: « Avec du code mort, faudrait enlever les
 * trucs qui nous servent à rien dans l'application. En termes d'essai, de
 * fonction ou toute autre chose. »). The five architecture docs that
 * described them must never describe them again: none of the removed files,
 * functions, settings or switches, each doc says why, and none of their links
 * points at a section that left with them.
 *
 * Video.js and ArtPlayer left with them, and the phone's remote control after
 * them: the HTML5 player alone stays, and every other doc says so too
 * (3R-DOCS-AUTRES-MPV-VLC-F4).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const ROOT = resolve(__dirname, '../../../..');
const ARCHITECTURE = resolve(ROOT, 'docs/architecture');

const DOCS = [
    'embedded-inline-playback.md',
    'stalker-portal.md',
    'xtream-portal-compatibility.md',
    'vod-multi-source.md',
    'm3u-playlist-module.md',
];

// Each one left the code with MPV and VLC (no match in apps, libs or tools
// outside the specs that prove them gone), and each one was named by at
// least one of the five docs before.
const GONE = [
    'openExternalPlayback',
    'openResolvedPlayback',
    'resolveRenderableWebPlayer',
    'mpvPlayerArguments',
    'vlcPlayerArguments',
    'external-player-launch-context',
    'external-player-playback-request',
    'external-player-runtime',
    'mpv-session.service',
    'vlc-session.service',
    'mpv-launch-queue',
    'mpv-reusable-process',
    'vlc-reusable-process',
    'mpv-output-errors',
    'mpv-ipc-command',
    'vlc-rc',
    'flatpak-spawn',
    'launchOrder',
    'restoredFromSessionId',
    'serial-details-external-launch',
    'IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT',
    'IPTVNATOR_TRACE_EMBEDDED_MPV',
    'IPTVNATOR_EMBEDDED_MPV_RENDERER',
    'attemptedTargets',
    'createLinkToPlayVod',
];

// Named by the other docs, and gone from the code with them.
const GONE_ELSEWHERE = [
    ...GONE,
    'EmbeddedMpvOverlayVisibilityService',
    'IPTVNATOR_TRACE_PLAYER',
    'supportsManagedExternalPlayers',
    'supportsExternalPlayerPathSettings',
    'openInMpv',
    'openInVlc',
    'ensureEmbeddedMpvSupportLoaded',
    'frameCopyExperiment',
    'frameCopyAvailable',
    'embedded-mpv-player',
    'ArtPlayerSourceSession',
    'PLAYER_PROGRESS_COLOR',
];

// A player that left, or the phone's remote control of the desktop player. A
// TV's own remote control is another thing: « remote control » alone passes.
const ANOTHER_PLAYER =
    /video\.?js|\bvhs\b|artplayer|\bmpv\b|\bvlc\b|\biina\b|external[- ]player|(?:mobile|phone) remote/i;
// Says it left; or names the User-Agent the app sends, which is VLC's.
const SAYS_IT_LEFT =
    /C318 c|3R-TELECOMMANDE-SUPPRIMER-F5|XTREAM_CLIENT_USER_AGENT/;

// Dated records: what was measured, moved or tried on a given day.
const DATED = [
    'docs/architecture/idle-work-audit-2026-09.md',
    'docs/architecture/stalker-mock-server.md',
    'docs/architecture/zoneless-migration.md',
    'docs/maintenance/agent-guidance-migration.md',
];

function markdownBelow(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).reduce<string[]>(
        (found, entry) => {
            const path = resolve(folder, entry.name);
            if (entry.isDirectory()) {
                return [...found, ...markdownBelow(path)];
            }
            return entry.name.endsWith('.md') ? [...found, path] : found;
        },
        []
    );
}

/** The docs that describe the app of today, named from the repository root. */
function livingDocs(): string[] {
    return [
        resolve(ROOT, 'README.md'),
        resolve(ROOT, 'apps/web/PRODUCT.md'),
        ...markdownBelow(resolve(ROOT, 'docs')),
    ]
        .map((path) => relative(ROOT, path).split(sep).join('/'))
        .filter((doc) => !DATED.includes(doc));
}

/** The paragraphs that describe a removed player, or a piece of it, as alive. */
function describedAsAlive(text: string): string[] {
    return text
        .split(/\r?\n\s*\n/)
        .filter(
            (paragraph) =>
                !SAYS_IT_LEFT.test(paragraph) &&
                (ANOTHER_PLAYER.test(paragraph) ||
                    GONE_ELSEWHERE.some((name) => paragraph.includes(name)))
        );
}

const FENCE = /^(```|~~~)/;
// Built from a string: the property escapes are newer than the compile target.
const NOT_IN_AN_ANCHOR = new RegExp('[^\\p{L}\\p{M}\\p{N}\\p{Pc}\\s-]', 'gu');

function readDoc(path: string): string[] {
    return readFileSync(path, 'utf8').split(/\r?\n/);
}

/** The lines outside the fenced code blocks, with their line numbers. */
function proseLines(lines: string[]): { line: string; number: number }[] {
    const prose: { line: string; number: number }[] = [];
    let fenced = false;
    lines.forEach((line, index) => {
        if (FENCE.test(line.trim())) {
            fenced = !fenced;
            return;
        }
        if (!fenced) {
            prose.push({ line, number: index + 1 });
        }
    });
    return prose;
}

/**
 * The anchor GitHub gives each heading: lower case, the punctuation dropped
 * (hyphens and underscores stay), each space a hyphen; a repeated heading
 * takes -1, -2…
 */
function headingAnchors(path: string): Set<string> {
    const seen = new Map<string, number>();
    const anchors = new Set<string>();
    for (const { line } of proseLines(readDoc(path))) {
        const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
        if (!heading) {
            continue;
        }
        const base = heading[1]
            .toLowerCase()
            .replace(NOT_IN_AN_ANCHOR, '')
            .replace(/\s/g, '-');
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        anchors.add(count ? `${base}-${count}` : base);
    }
    return anchors;
}

/** The relative links of a doc that lead nowhere: no file, or no heading. */
function deadLinks(doc: string): string[] {
    const path = resolve(ARCHITECTURE, doc);
    const dead: string[] = [];
    for (const { line, number } of proseLines(readDoc(path))) {
        const link = /\]\(([^)\s#]*)(?:#([^)\s]+))?\)/g;
        let match = link.exec(line);
        while (match) {
            const [, file, anchor] = match;
            match = link.exec(line);
            if (/^[a-z][a-z0-9+.-]*:/i.test(file) || (!file && !anchor)) {
                continue;
            }
            const target = file
                ? resolve(dirname(path), decodeURIComponent(file))
                : path;
            if (!existsSync(target)) {
                dead.push(`${doc}:${number} → ${file}`);
            } else if (anchor && !headingAnchors(target).has(anchor)) {
                dead.push(`${doc}:${number} → ${file || doc}#${anchor}`);
            }
        }
    }
    return dead;
}

function pathAliases(): Record<string, string[]> {
    const { compilerOptions } = JSON.parse(
        readFileSync(resolve(ROOT, 'tsconfig.base.json'), 'utf8')
    ) as { compilerOptions: { paths: Record<string, string[]> } };
    return compilerOptions.paths;
}

describe('the docs describe no MPV, VLC or external launch (C318 c)', () => {
    it.each(DOCS)('%s names none of the removed player pieces', (doc) => {
        const text = readFileSync(resolve(ARCHITECTURE, doc), 'utf8');
        expect(GONE.filter((name) => text.includes(name))).toEqual([]);
        expect({ doc, saysWhy: /C318 c/.test(text) }).toEqual({
            doc,
            saysWhy: true,
        });
    });

    // The sections that left took their anchors with them ("Forced external
    // launches", "Menu launch and reset…", "Embedded MPV harness", "Flatpak
    // external players"…): a link that still named one would lead nowhere.
    it.each(DOCS)('%s links only to files and headings that exist', (doc) => {
        expect(deadLinks(doc)).toEqual([]);
    });

    // 3R-DOCS-LECTEUR-VIDEOJS-ARTPLAYER-PERIMEES-F4 (the playback doc), then
    // 3R-DOCS-AUTRES-MPV-VLC-F4 (every other one): the README still offered
    // « external MPV/VLC/IINA », the installation guide had a whole section on
    // them, the guidelines named a service that is gone. A paragraph that names
    // another player, or a piece that left with it, says it left.
    it.each(livingDocs())(
        '%s names another player only to say it left',
        (doc) => {
            const text = readFileSync(resolve(ROOT, doc), 'utf8');

            expect(describedAsAlive(text)).toEqual([]);
        }
    );

    it('tells a player described as alive from one that left', () => {
        const alive = [
            'Playback also runs in MPV or VLC.',
            'Set `IPTVNATOR_TRACE_PLAYER=1` first.',
        ];
        const fine = [
            'MPV and VLC left the app (C318 c).',
            'The D-pad of the remote control moves the focus.',
        ];
        const text = [alive[0], fine[0], alive[1], fine[1]].join('\r\n\r\n');

        expect(describedAsAlive(text)).toEqual(alive);
        expect(livingDocs().length).toBeGreaterThan(30);
    });

    // Three folders of its file map had left with their players, and two files
    // of the folder that stays.
    it('maps only files that exist in the player controls contract', () => {
        const contract = readFileSync(
            resolve(ARCHITECTURE, 'player-controls-contract.md'),
            'utf8'
        );
        const mapped: string[] = [];
        let folder = '';
        for (const line of contract.split(/\r?\n/)) {
            folder = /^libs\/[\w./-]+\/$/.exec(line)?.[0] ?? folder;
            const file = /^[├└]── ([\w.-]+\.(?:ts|html|scss))/.exec(line)?.[1];
            if (file) {
                mapped.push(folder + file);
            }
        }

        expect(mapped.length).toBeGreaterThan(40);
        expect(
            mapped.filter((file) => !existsSync(resolve(ROOT, file)))
        ).toEqual([]);
    });

    // The rule that keeps the playback barrel off the first route sent whoever
    // met it to `@iptvnator/ui/playback/embedded-mpv-player`, a path that left.
    it('advises only import paths that exist in the lint messages', () => {
        const lint = readFileSync(resolve(ROOT, 'eslint.config.mjs'), 'utf8');
        // Whole paths only: `@iptvnator/portal/*/data-access` is a pattern.
        const advised =
            lint.match(
                /@iptvnator\/[a-z0-9-]+(?:\/[a-z0-9-]+)*(?![a-z0-9/*-])/g
            ) ?? [];
        const aliases = pathAliases();

        expect(advised.length).toBeGreaterThan(2);
        expect(advised.filter((path) => !aliases[path])).toEqual([]);
    });

    // The external player's dialog left the code but kept its path alias.
    it('keeps no path alias that leads to a file that left', () => {
        const aliases = Object.entries(pathAliases());
        const leadsNowhere = (file: string) =>
            !existsSync(resolve(ROOT, file.split('*')[0]));

        expect(aliases.length).toBeGreaterThan(50);
        expect(
            aliases
                .filter(([, files]) => files.some(leadsNowhere))
                .map(([alias]) => alias)
        ).toEqual([]);
    });

    it('reads a heading the way GitHub anchors it', () => {
        const anchors = headingAnchors(
            resolve(ARCHITECTURE, 'vod-multi-source.md')
        );
        expect(
            anchors.has('menu-restart-and-reset-follow-the-primary-button')
        ).toBe(true);
        expect(anchors.has('external-sessions-and-an-alternative-source')).toBe(
            true
        );
        expect(
            anchors.has('menu-launch-and-reset-follow-the-primary-button')
        ).toBe(false);
    });
});
