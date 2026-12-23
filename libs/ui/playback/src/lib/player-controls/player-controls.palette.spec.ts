import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TIMELINE_SEGMENT_GAP_PX } from './controls-timeline-segments';

// The overlay sits on video in both app themes, so its colours come from the
// fixed `--pc-*` palette. A theme token read here stays invisible only while
// the theme leaves it undeclared; once declared, the overlay follows the theme.
const CONTROLS_DIR = resolve(
    process.cwd(),
    'libs/ui/playback/src/lib/player-controls'
);

// Comments are dropped so prose that names a token can neither trip nor
// satisfy the checks below. A `//` counts only after whitespace, which keeps
// the `://` of a URL intact. A Windows checkout reads CRLF line ends
// (`core.autocrlf`): they become `\n` first, so a selector list split over
// two lines reads the same on every machine.
function stripComments(source: string): string {
    return source
        .replace(/\r\n?/g, '\n')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

const STYLE_SOURCES = new Map(
    readdirSync(CONTROLS_DIR)
        .filter((file) => file.endsWith('.scss'))
        .map((file) => [
            file,
            stripComments(readFileSync(resolve(CONTROLS_DIR, file), 'utf8')),
        ])
);

const HOST_STYLES = STYLE_SOURCES.get('player-controls.component.scss') ?? '';
const TIMELINE_STYLES =
    STYLE_SOURCES.get('player-timeline.component.scss') ?? '';
const SETTINGS_STYLES =
    STYLE_SOURCES.get('player-settings-panel.component.scss') ?? '';
const PALETTE_STYLES = STYLE_SOURCES.get('_player-palette.scss') ?? '';

type Rgb = [number, number, number];

function paletteColor(token: string): { rgb: Rgb; alpha: number } {
    const value =
        HOST_STYLES.match(new RegExp(`${token}:\\s*([^;]+);`))?.[1].trim() ??
        '';
    const hex = value.match(/^#([0-9a-f]{6})$/i)?.[1];
    if (hex) {
        const rgb = [0, 2, 4].map((offset) =>
            Number.parseInt(hex.slice(offset, offset + 2), 16)
        ) as Rgb;
        return { rgb, alpha: 1 };
    }
    const rgba = value.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
    if (rgba) {
        const rgb = rgba.slice(1, 4).map(Number) as Rgb;
        return { rgb, alpha: Number(rgba[4]) };
    }
    throw new Error(`${token} is not a literal palette colour: "${value}"`);
}

/** A `$name: #rrggbb;` of a sheet. */
function hexColor(source: string, name: string): Rgb {
    const hex = source.match(
        new RegExp(`${name.replace('$', '\\$')}:\\s*#([0-9a-f]{6});`, 'i')
    )?.[1];
    if (!hex) {
        throw new Error(`${name} is not a literal colour`);
    }
    return [0, 2, 4].map((offset) =>
        Number.parseInt(hex.slice(offset, offset + 2), 16)
    ) as Rgb;
}

/** A translucent palette colour composited over an opaque frame. */
function over(color: { rgb: Rgb; alpha: number }, frame: Rgb): Rgb {
    return color.rgb.map(
        (channel, index) =>
            channel * color.alpha + frame[index] * (1 - color.alpha)
    ) as Rgb;
}

/** The declarations of the first rule whose selector list is exactly `selector`. */
function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (
        source.match(
            new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`)
        )?.[1] ?? ''
    );
}

function contrastRatio(foreground: Rgb, background: Rgb): number {
    const luminance = (rgb: Rgb): number => {
        const [red, green, blue] = rgb.map((channel) => {
            const normalized = channel / 255;
            return normalized <= 0.04045
                ? normalized / 12.92
                : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return red * 0.2126 + green * 0.7152 + blue * 0.0722;
    };
    const values = [luminance(foreground), luminance(background)].sort(
        (left, right) => right - left
    );
    return (values[0] + 0.05) / (values[1] + 0.05);
}

describe('player controls overlay palette', () => {
    it('never reads the app theme system tokens', () => {
        expect([...STYLE_SOURCES.keys()]).toEqual(
            expect.arrayContaining([
                'player-controls.component.scss',
                'player-timeline.component.scss',
            ])
        );
        const offenders = [...STYLE_SOURCES]
            .filter(([, source]) => source.includes('--mat-sys-'))
            .map(([file]) => file);

        expect(offenders).toEqual([]);
        expect(
            stripComments('// names --mat-sys-error\n/* and --mat-sys-x */')
        ).not.toContain('--mat-sys-');
        expect(stripComments("url('https://example.com/a.svg')")).toBe(
            "url('https://example.com/a.svg')"
        );
    });

    it('draws the LIVE badge from the palette', () => {
        expect(TIMELINE_STYLES).toMatch(
            /\.player-controls__live-badge\s*\{[^}]*background:\s*var\(--pc-live\);/
        );
    });

    // C125: the recorder's red (`--pc-danger`) went with its button and its
    // REC line; nothing in the controls may still point at it.
    it('keeps no recording style or recording red', () => {
        for (const [file, source] of STYLE_SOURCES) {
            expect([file, /record/i.test(source)]).toEqual([file, false]);
            expect([file, source.includes('--pc-danger')]).toEqual([
                file,
                false,
            ]);
        }
    });

    it('keeps a disabled icon button muted', () => {
        expect(HOST_STYLES).toMatch(
            /:host :is\(button\[mat-icon-button\]\[disabled\]\) mat-icon\s*\{[^}]*color:\s*var\(--pc-text-tertiary\);/
        );
    });

    it('keeps the settings headings at 4.5:1 on the panel glass over bright frames', () => {
        const midGrey: Rgb = [128, 128, 128];
        const white: Rgb = [255, 255, 255];
        const glass = paletteColor('--pc-glass-bg');
        const secondary = paletteColor('--pc-text-secondary').rgb;

        expect(ruleBody(SETTINGS_STYLES, ':host')).toMatch(
            /background:\s*var\(--pc-glass-bg\);/
        );
        expect(
            ruleBody(
                SETTINGS_STYLES,
                '.player-settings__heading,\n.player-settings__subheading'
            )
        ).toMatch(/color:\s*var\(--pc-text-secondary\b/);
        expect(SETTINGS_STYLES).not.toMatch(
            /__(sub)?heading\s*\{[^}]*--pc-text-tertiary/
        );
        for (const frame of [midGrey, white]) {
            expect(
                contrastRatio(secondary, over(glass, frame))
            ).toBeGreaterThanOrEqual(4.5);
        }
        // The tertiary step is for disabled controls: too dim for a heading.
        expect(
            contrastRatio(
                paletteColor('--pc-text-tertiary').rgb,
                over(glass, midGrey)
            )
        ).toBeLessThan(4.5);
    });

    it('reads a chosen or changed value at 4.5:1 over any frame', () => {
        const white: Rgb = [255, 255, 255];
        const violet = hexColor(PALETTE_STYLES, '$accent');
        expect(HOST_STYLES).toMatch(/--pc-accent:\s*#\{palette\.\$accent\};/);

        // The chips sit on the scrim, which a bright frame shows through:
        // once on or changed, they bring the menus' glass with them.
        expect(
            ruleBody(
                HOST_STYLES,
                '.player-controls__chip--on,\n.player-controls__chip--modified'
            )
        ).toMatch(
            /color:\s*var\(--pc-accent\);\s*background:\s*var\(--pc-glass-bg\);/
        );
        expect(
            contrastRatio(violet, over(paletteColor('--pc-glass-bg'), white))
        ).toBeGreaterThanOrEqual(4.5);

        // A chosen segment of the settings panel, on its own fill.
        const chosen = ruleBody(
            SETTINGS_STYLES,
            '.player-settings__seg-item--selected'
        );
        expect(chosen).toMatch(/color:\s*var\(--pc-accent\);/);
        const fill = chosen.match(/background:\s*(#[0-9a-f]{6});/)?.[1] ?? '';
        expect(
            contrastRatio(violet, hexColor(`$fill: ${fill};`, '$fill'))
        ).toBeGreaterThanOrEqual(4.5);
    });

    it('draws keyboard focus on icon buttons in the overlay text colour', () => {
        const ring = /outline:\s*2px solid var\(--pc-text[,)]/;
        for (const source of [HOST_STYLES, SETTINGS_STYLES]) {
            expect(
                ruleBody(
                    source,
                    ':host :is(button[mat-icon-button]:focus-visible)'
                )
            ).toMatch(ring);
            // Material's focus layer takes the app theme's colour.
            expect(
                ruleBody(source, ':host :is(button[mat-icon-button])')
            ).toMatch(/--mat-icon-button-focus-state-layer-opacity:\s*0;/);
        }
    });

    it('points the app focus ring over video at the overlay text colour', () => {
        // Surfaces beside the controls host (the fullscreen panels, the Up
        // Next rail, vendor chrome) have no `--pc-text`, so the ring token
        // carries the colour itself.
        const text = PALETTE_STYLES.match(/\$text:\s*(#[0-9a-f]{6});/i)?.[1];
        expect(text?.toLowerCase()).toBe(
            HOST_STYLES.match(
                /--pc-text:\s*(#[0-9a-f]{6});/i
            )?.[1].toLowerCase()
        );
        expect(PALETTE_STYLES).toMatch(
            /@mixin focus-ring-token\s*\{\s*--app-focus-ring:\s*#\{\$text\};/
        );
        expect(HOST_STYLES).toMatch(/@include palette\.focus-ring-token;/);
    });

    it('tells a focused selected swatch from one that is only selected', () => {
        const selected = ruleBody(
            SETTINGS_STYLES,
            '.player-settings__swatch--selected'
        );
        const focused = ruleBody(
            SETTINGS_STYLES,
            '.player-settings__swatch:focus-visible'
        );
        expect(selected).not.toMatch(/outline/);
        expect(focused).toMatch(/outline:\s*2px solid var\(--pc-text[,)]/);
    });

    it('separates timeline segments at 3:1 over any frame', () => {
        const track = paletteColor('--pc-timeline-track');
        const separator = paletteColor('--pc-timeline-separator');
        const violet = hexColor(PALETTE_STYLES, '$accent');
        const prism = (
            PALETTE_STYLES.match(/\$progress:\s*([^;]+);/)?.[1].match(
                /#[0-9a-f]{6}/gi
            ) ?? []
        ).map((hex) => hexColor(`$c: ${hex};`, '$c'));

        // Opaque, so no frame behind the bar can change these ratios.
        expect(track.alpha).toBe(1);
        expect(separator.alpha).toBe(1);
        expect(
            ruleBody(TIMELINE_STYLES, '.player-controls__timeline-segment')
        ).toMatch(/background:\s*var\(--pc-timeline-track\);/);
        expect(
            ruleBody(TIMELINE_STYLES, '.player-controls__timeline-fill')
        ).toMatch(/background:\s*var\(--pc-progress\);/);
        // Cut in pieces, one violet: the prism would start again in each.
        expect(
            ruleBody(
                TIMELINE_STYLES,
                '.player-controls__timeline-segment:not(:only-child)\n    .player-controls__timeline-fill'
            )
        ).toMatch(/background:\s*var\(--pc-accent\);/);
        const separatorRule = ruleBody(
            TIMELINE_STYLES,
            '.player-controls__timeline-separator'
        );
        expect(separatorRule).toMatch(
            /background:\s*var\(--pc-timeline-separator\);/
        );
        // The separator fills exactly the gap the segment widths leave.
        expect(separatorRule).toMatch(
            new RegExp(`width:\\s*${TIMELINE_SEGMENT_GAP_PX}px;`)
        );

        // A boundary in the unplayed and in the played stretch.
        expect(contrastRatio(separator.rgb, track.rgb)).toBeGreaterThanOrEqual(
            3
        );
        expect(contrastRatio(separator.rgb, violet)).toBeGreaterThanOrEqual(3);
        // Idea 131: and in the stretch already downloaded, under the fill.
        const arrived = paletteColor('--pc-timeline-arrived');
        expect(arrived.alpha).toBe(1);
        expect(
            contrastRatio(separator.rgb, arrived.rgb)
        ).toBeGreaterThanOrEqual(3);
        expect(
            ruleBody(TIMELINE_STYLES, '.player-controls__timeline-arrived')
        ).toMatch(/background:\s*var\(--pc-timeline-arrived\);/);
        // And the played fill still reads against the track, the violet as
        // both ends of the prism.
        expect(prism).toHaveLength(2);
        for (const fill of [violet, ...prism]) {
            expect(contrastRatio(fill, track.rgb)).toBeGreaterThanOrEqual(3);
        }
    });

    it('sets the timeline label on the glass', () => {
        const white: Rgb = [255, 255, 255];
        expect(
            ruleBody(TIMELINE_STYLES, '.player-controls__timeline-label')
        ).toMatch(/background:\s*var\(--pc-glass-bg\);/);
        expect(
            contrastRatio(
                paletteColor('--pc-text').rgb,
                over(paletteColor('--pc-glass-bg'), white)
            )
        ).toBeGreaterThanOrEqual(4.5);
    });

    it('keeps the LIVE red readable on video', () => {
        const white: Rgb = [255, 255, 255];

        // The white LIVE label is small bold text: the 4.5:1 text floor.
        expect(
            contrastRatio(white, paletteColor('--pc-live').rgb)
        ).toBeGreaterThanOrEqual(4.5);
    });
});
