import { Theme } from './theme.enum';
import {
    adoptAuroraTheme,
    DEFAULT_THEME,
    findThemePresetById,
    LAST_THEME_PRESET_KEY,
    normalizeTheme,
    resolveThemePreset,
    THEME_PRESETS,
} from './theme-presets';

describe('theme presets', () => {
    it('keeps the saved theme values stable', () => {
        expect(Theme).toEqual({
            DarkTheme: 'DARK_THEME',
            LightTheme: 'LIGHT_THEME',
            SystemTheme: 'SYSTEM_THEME',
            CreamTheme: 'CREAM_THEME',
            MochaTheme: 'MOCHA_THEME',
            NightOwlTheme: 'NIGHT_OWL_THEME',
            BlackOledTheme: 'BLACK_OLED_THEME',
            AuroraTheme: 'AURORA_THEME',
        });
    });

    it('lists each concrete preset with its compatibility mode', () => {
        expect(THEME_PRESETS).toEqual([
            { value: Theme.LightTheme, id: 'light', mode: 'light' },
            { value: Theme.DarkTheme, id: 'dark', mode: 'dark' },
            { value: Theme.CreamTheme, id: 'cream', mode: 'light' },
            { value: Theme.MochaTheme, id: 'mocha', mode: 'dark' },
            { value: 'NIGHT_OWL_THEME', id: 'night-owl', mode: 'dark' },
            { value: 'BLACK_OLED_THEME', id: 'black-oled', mode: 'dark' },
            { value: 'AURORA_THEME', id: 'aurora', mode: 'dark' },
        ]);
    });

    it('opens on the Aurora preset by default', () => {
        expect(DEFAULT_THEME).toBe(Theme.AuroraTheme);
    });

    it.each([
        // The first start with the preset: the former default becomes Aurora.
        [Theme.SystemTheme, false, Theme.AuroraTheme],
        // Any later start keeps System, chosen on purpose since.
        [Theme.SystemTheme, true, Theme.SystemTheme],
        // A theme picked by hand is never replaced.
        [Theme.DarkTheme, false, Theme.DarkTheme],
        [Theme.LightTheme, false, Theme.LightTheme],
        [Theme.BlackOledTheme, false, Theme.BlackOledTheme],
        [Theme.AuroraTheme, true, Theme.AuroraTheme],
    ])('adopts %s (already adopted %p) as %s', (saved, adopted, expected) => {
        expect(adoptAuroraTheme(saved, adopted)).toBe(expected);
    });

    // C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora alone. Every
    // saved theme — a settings record, an imported backup, a pick made
    // before — opens in Aurora, System included.
    it.each(Object.values(Theme))('opens the saved value %s in Aurora', (theme) => {
        expect(normalizeTheme(theme)).toBe(Theme.AuroraTheme);
    });

    it.each([undefined, null, '', 'UNKNOWN_THEME', 1, {}])(
        'normalizes unknown value %p to the default Aurora preset',
        (value) => {
            expect(normalizeTheme(value)).toBe(Theme.AuroraTheme);
        }
    );

    it.each([
        [Theme.SystemTheme, false, 'light'],
        [Theme.SystemTheme, true, 'dark'],
        ['UNKNOWN_THEME', false, 'light'],
        ['UNKNOWN_THEME', true, 'dark'],
        [Theme.LightTheme, true, 'light'],
        [Theme.DarkTheme, false, 'dark'],
        ['CREAM_THEME', true, 'cream'],
        ['MOCHA_THEME', false, 'mocha'],
        ['NIGHT_OWL_THEME', false, 'night-owl'],
        ['NIGHT_OWL_THEME', true, 'night-owl'],
        ['BLACK_OLED_THEME', false, 'black-oled'],
        ['BLACK_OLED_THEME', true, 'black-oled'],
        ['AURORA_THEME', false, 'aurora'],
        ['AURORA_THEME', true, 'aurora'],
    ])('resolves %p with system dark %p to %s', (value, systemDark, id) => {
        expect(resolveThemePreset(value, systemDark as boolean).id).toBe(id);
    });

    it('defaults System to the light preset when no OS preference exists', () => {
        expect(resolveThemePreset(Theme.SystemTheme)).toBe(THEME_PRESETS[0]);
    });

    it('finds every preset by its id, and nothing for anything else', () => {
        for (const preset of THEME_PRESETS) {
            expect(findThemePresetById(preset.id)).toBe(preset);
        }
        for (const value of [null, undefined, '', 'AURORA_THEME', 'Aurora', 1]) {
            expect(findThemePresetById(value)).toBeUndefined();
        }
    });

    it('keeps the key of the last applied preset stable', () => {
        expect(LAST_THEME_PRESET_KEY).toBe('aurora:theme-preset');
    });
});
