import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AURORA_ICON_NAMES } from './aurora-icons';

/**
 * C82 C: the templates moved to `<mat-icon svgIcon>` one library at a time
 * (lots 1 to 3e: the player, the shared components, the frame, the catalog,
 * the home page, the portals' shared parts, the Settings). C99 A (Hugo,
 * 20 Nov 2026 at 20:49), its second half, converted the rest — Downloads,
 * the Guide, Live TV's lists, the collections, the sources and their import
 * dialogs, the M3U player — and took the Material Icons font out of the app:
 * no template may draw a ligature any more, anywhere.
 */
const CONVERTED = ['libs', 'apps/web/src'];

/** A converted folder, or a converted file named alone. */
function isConverted(file: string, entry: string): boolean {
    return file === entry || file.startsWith(`${entry}/`);
}

/**
 * Folders of a converted library that keep their ligatures for now. Empty
 * since lot 3d (20 Nov 2026): the Sources screen draws its icons too.
 */
const NOT_YET_CONVERTED: readonly string[] = [];

/**
 * Icon names those folders compute in TypeScript and bind through
 * `[svgIcon]`: `volumeIcon()` (controls-format.utils.ts),
 * `getRecommendationIcon()` (playback-recommendation-view.util.ts) and the
 * names given to the controls' `feedback.flash()`
 * (player-controls.component.ts, controls-feedback.ts, controls-volume.ts).
 * libs/ui/components: the episode download action
 * (season-download-presenter.ts), the external dock's status and artwork
 * placeholder, the source tags (vod-source-tags.ts), the more-menu rows
 * (vod-more-menu.component.ts, series-hero.state.ts,
 * vod-details-presentation.ts), the details primary button
 * (series-quick-start.ts, external-playback-button-state.ts) and the
 * defaults of detail-action-button and watched-badge.
 * Lot 3a, the frame: the bar tabs (workspace-bar-tabs.ts) and the palette's
 * commands, gone with it (3R-PALETTE-CTRL-K-SUPPRIMER-F1),
 * the route state, the category sort options, the rail's
 * links, the loading screen's steps and the source types
 * (libs/shared/interfaces source-type-icons.util.ts).
 * Lot 3b, the catalog: the card menu's watched row
 * (catalog-card-menu.component.ts) and the hide-watched pill
 * (category-content-view.component.html).
 * Lot 3c: the cached-offline notice's states,
 * the hero's buttons (dashboard-hero-actions.ts), the rails' cards and
 * their menu (workspace-dashboard-rails.component.ts `typeIcon`,
 * dashboard-rail.utils.ts) and the portals' rail links (portal-rail-links.ts).
 * C99 A, the rest: what a one-expression `computed` gives, which
 * `typescriptIconNames` cannot read — the Guide's zoom (epg-timeline
 * `zoomIcon`: zoom_in, zoom_out), the password toggle
 * (password-visibility-toggle.directive.ts: visibility, visibility_off).
 * The update card's button (refresh, open_in_new, download) left with
 * IPTVnator's updater (C531 A): open_in_new, which only it computed, left
 * this list; the templates still draw it by name.
 */
const COMPUTED = [
    'account_circle',
    'add_circle_outline',
    'arrow_downward',
    'block',
    'bolt',
    'cast',
    'check',
    'check_box',
    'check_box_outline_blank',
    'check_circle',
    'check_circle_outline',
    'close',
    'cloud',
    'cloud_off',
    'dashboard',
    'delete',
    'description',
    'desktop_windows',
    'dns',
    'done_all',
    'download',
    'downloading',
    'edit',
    'error_outline',
    'event_busy',
    'favorite',
    'folder',
    'folder_open',
    'format_list_bulleted',
    'forward_10',
    'history',
    'history_toggle_off',
    'home',
    'info',
    'inventory_2',
    'library_books',
    'link',
    'live_tv',
    'loyalty',
    'manage_accounts',
    'manage_search',
    'movie',
    'new_releases',
    'person',
    'play_arrow',
    'play_circle',
    'play_circle_outline',
    'playlist_play',
    'refresh',
    'remove_done',
    'replay',
    'replay_10',
    'search',
    'settings',
    'sort_by_alpha',
    'star',
    'stop_circle',
    'subject',
    'swap_horiz',
    'sync',
    'tv',
    'video_library',
    'visibility',
    'visibility_off',
    'volume_down',
    'volume_off',
    'volume_up',
    'zoom_in',
    'zoom_out',
];

/**
 * An icon input of a component (`icon="x"`, `emptyIcon="x"`,
 * `[icon]="a ? 'x' : 'y'"`): the component draws it through `[svgIcon]`.
 */
const ICON_INPUT = /(?<![\w.-])(\[?)([\w-]*[iI]con)\]?="([^"]*)"/g;

const SCANNED = ['libs', 'apps/web/src'];
const ROOT = process.cwd();
const KNOWN = new Set(AURORA_ICON_NAMES);
const NAME = /^[a-z0-9_]+$/;

/**
 * The icon names a `[svgIcon]` binding can give: its string literals, but
 * not those it only compares (`mode() === 'auto' ? … : …`).
 */
function bindingIconNames(expr: string): string[] {
    const names: string[] = [];
    for (const match of expr.matchAll(/'([^']*)'/g)) {
        const before = expr.slice(0, match.index);
        const after = expr.slice((match.index ?? 0) + match[0].length);
        if (/[=!]=\s*$/.test(before) || /^\s*[=!]=/.test(after)) continue;
        names.push(match[1]);
    }
    return names;
}

/** The end of the `{…}` block whose `{` is at `open`. */
function blockEnd(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) return i;
    }
    return text.length;
}

const ICON_KEY = String.raw`\b(?:icon|[a-z]\w*Icon)\??`;
const LITERAL = String.raw`'([a-z0-9_]+)'`;

/**
 * The icon names a TypeScript file writes for a template to bind through
 * `[svgIcon]` (lot 3a: `SOURCE_TYPE_ICONS` gave `subject`, `cloud` and
 * `cast`, none of them in the registry; lot 2 had missed 5 the same way):
 * - an `icon` / `…Icon` property given a literal, or a ternary of two;
 * - a fallback (`option?.icon ?? 'dns'`);
 * - an input's default (`icon = input('movie')`);
 * - every value of a `…_ICON` / `…_ICONS` table;
 * - the literals a `…Icon(…)` function or computed returns.
 */
function typescriptIconNames(text: string): string[] {
    const names: string[] = [];
    const add = (pattern: string) => {
        for (const match of text.matchAll(new RegExp(pattern, 'g')))
            names.push(...match.slice(1).filter(Boolean));
    };
    add(`${ICON_KEY}\\s*:\\s*${LITERAL}`);
    add(`${ICON_KEY}\\s*:\\s*[^,;{}]*?\\?\\s*${LITERAL}\\s*:\\s*${LITERAL}`);
    add(`${ICON_KEY}(?:\\(\\))?\\s*\\?\\?\\s*${LITERAL}`);
    add(
        `${ICON_KEY}\\s*=\\s*input(?:\\.required)?(?:<[^>]*>)?\\(\\s*${LITERAL}`
    );
    const blocks = [
        /\bconst\s+[A-Z][A-Z0-9_]*_ICONS?\b[^=]*=\s*\{/g,
        /\b[a-z]\w*Icon\s*(?:=\s*computed\(\s*)?\([^()]*\)\s*(?::\s*[\w<>[\]|' .]+)?\s*(?:=>\s*)?\{/g,
    ];
    for (const pattern of blocks) {
        for (const match of text.matchAll(pattern)) {
            const open = (match.index ?? 0) + match[0].length - 1;
            const body = text.slice(open, blockEnd(text, open));
            for (const [, name] of body.matchAll(
                /(?:return|\?|:)\s*'([a-z0-9_]+)'/g
            ))
                names.push(name);
        }
    }
    return names;
}

function sources(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(join(ROOT, dir))) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue;
        const rel = `${dir}/${entry}`;
        if (statSync(join(ROOT, rel)).isDirectory()) out.push(...sources(rel));
        else if (/\.(html|ts)$/.test(entry) && !/\.spec\.ts$/.test(entry))
            out.push(rel);
    }
    return out;
}

const files = SCANNED.flatMap(sources).map((file) => ({
    file,
    text: readFileSync(join(ROOT, file), 'utf8'),
}));

describe('templates drawing <mat-icon svgIcon> (C82 C)', () => {
    it('reads the workspace from its root', () => {
        expect(existsSync(join(ROOT, 'tsconfig.base.json'))).toBe(true);
        expect(files.length).toBeGreaterThan(100);
    });

    it('names only icons the registry holds', () => {
        const unknown: string[] = [];
        for (const { file, text } of files) {
            for (const [, name] of text.matchAll(/\bsvgIcon="([^"]*)"/g)) {
                if (!KNOWN.has(name)) unknown.push(`${file}: ${name}`);
            }
            for (const [, expr] of text.matchAll(/\[svgIcon\]="([^"]*)"/g)) {
                for (const name of bindingIconNames(expr)) {
                    if (NAME.test(name) && !KNOWN.has(name))
                        unknown.push(`${file}: ${name}`);
                }
            }
        }
        expect(unknown).toEqual([]);
    });

    it('gives the icon inputs of components only names the registry holds', () => {
        const unknown: string[] = [];
        let inputs = 0;
        for (const { file, text } of files) {
            for (const [, open, attr, value] of text.matchAll(ICON_INPUT)) {
                if (attr === 'svgIcon' || attr === 'fontIcon') continue;
                inputs++;
                const names = open ? bindingIconNames(value) : [value];
                for (const name of names) {
                    if (NAME.test(name) && !KNOWN.has(name))
                        unknown.push(`${file}: ${attr}="${name}"`);
                }
            }
        }
        expect(inputs).toBeGreaterThan(40);
        expect(unknown).toEqual([]);
    });

    it('reads as icon names the literals a [svgIcon] binding gives, not those it compares', () => {
        expect(bindingIconNames("isPaused() ? 'play_arrow' : 'pause'")).toEqual(
            ['play_arrow', 'pause']
        );
        // `'auto'` is a mode, never drawn.
        expect(
            bindingIconNames("mode() === 'auto' ? 'refresh' : 'link'")
        ).toEqual(['refresh', 'link']);
        expect(
            bindingIconNames("'auto' == mode() ? 'refresh' : 'link'")
        ).toEqual(['refresh', 'link']);
        expect(bindingIconNames("state !== 'done' ? 'sync' : 'check'")).toEqual(
            ['sync', 'check']
        );
        expect(bindingIconNames("kind != 'x' ? icon() : 'close'")).toEqual([
            'close',
        ]);
    });

    it('reads the icon names TypeScript writes, in each form a template binds', () => {
        expect(
            typescriptIconNames(`
                const a = { icon: 'movie', labelKey: 'X.Y', tone: 'neutral' };
                const b = { platformIcon:
                    platform === 'mac' ? 'laptop_mac' : 'desktop_windows' };
                readonly sortIcon = computed(() => found?.icon ?? 'dns');
                readonly icon = input<string>('close');
                const SOURCE_TYPE_ICONS = { m3u: 'playlist_play', xtream: 'cloud' } as const;
                const SERVER_ICON: Record<State, string> = { offline: 'cloud_off' };
                stepIcon(step: Step): string {
                    if (step.state === 'done') return 'check';
                    return step.ok ? 'sync' : 'error';
                }
                readonly tone = 'warn';
                export type DialogIconTone = 'default' | 'warn';
            `).sort()
        ).toEqual(
            [
                'check',
                'close',
                'cloud',
                'cloud_off',
                'desktop_windows',
                'dns',
                'error',
                'laptop_mac',
                'movie',
                'playlist_play',
                'sync',
            ].sort()
        );
    });

    it('holds every icon name TypeScript writes for a template', () => {
        const unknown: string[] = [];
        let read = 0;
        for (const { file, text } of files) {
            if (!file.endsWith('.ts')) continue;
            for (const name of typescriptIconNames(text)) {
                read++;
                if (!KNOWN.has(name)) unknown.push(`${file}: ${name}`);
            }
        }
        // Only says the sweep still reads: well under the real count, which falls with each screen removed.
        expect(read).toBeGreaterThan(100);
        expect(unknown).toEqual([]);
    });

    it('leaves no Material Icons ligature in the converted folders', () => {
        const ligatures: string[] = [];
        for (const { file, text } of files) {
            if (!CONVERTED.some((entry) => isConverted(file, entry))) continue;
            if (NOT_YET_CONVERTED.some((dir) => file.startsWith(`${dir}/`)))
                continue;
            for (const [tag] of text.matchAll(
                /<mat-icon\b[^>]*?>([\s\S]*?)<\/mat-icon\s*>/g
            )) {
                ligatures.push(`${file}: ${tag.replace(/\s+/g, ' ')}`);
            }
            for (const [tag] of text.matchAll(
                /<mat-icon\b[^>]*\bfontIcon\b/g
            )) {
                ligatures.push(`${file}: ${tag}`);
            }
        }
        expect(ligatures).toEqual([]);
    });

    // C99 A: the font is gone, so an icon written by hand with its classes
    // (grid-list drew 6 that way, R1 — no MatIcon per card) would draw its
    // ligature as plain text. Neither `<mat-icon>` nor the check above saw it.
    it('draws no icon with the Material Icons font classes, even by hand', () => {
        const byHand: string[] = [];
        for (const { file, text } of files) {
            for (const [tag] of text.matchAll(
                /<[a-z][\w-]*\b[^>]*\bclass="[^"]*\b(?:material-icons|mat-ligature-font)\b[^"]*"[^>]*>/g
            )) {
                byHand.push(`${file}: ${tag.replace(/\s+/g, ' ')}`);
            }
        }
        expect(byHand).toEqual([]);
    });

    // An icon bound through [innerHTML] is read again as text for every
    // card: a sixth of the wait when Films opened (25 Dec 2026).
    it('draws no icon through [innerHTML]: a list clones them (libAuroraIcon)', () => {
        const readAgain: string[] = [];
        for (const { file, text } of files) {
            for (const [tag] of text.matchAll(
                /\[innerHTML\]="[^"]*[iI]con[^"]*"/g
            )) {
                readAgain.push(`${file}: ${tag.replace(/\s+/g, ' ')}`);
            }
        }
        expect(readAgain).toEqual([]);
    });

    it('holds every icon name the converted folders compute', () => {
        expect(COMPUTED.filter((name) => !KNOWN.has(name))).toEqual([]);
    });
});
