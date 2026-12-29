import {
    coerceProvidedDefaultOnSettings,
    resolveDefaultOnSettings,
} from './settings-opt-out.util';

describe('default-on settings coercion', () => {
    it('resolves every default-on flag, treating only explicit false as an opt-out', () => {
        expect(
            resolveDefaultOnSettings({
                webPlayerSharedControls: false,
                portalConnectivityGuard: 'false' as unknown as boolean,
            })
        ).toEqual({
            epgEnabled: true,
            webPlayerSharedControls: false,
            portalConnectivityGuard: true,
            waitDuringGames: true,
            seriesAutoplay: true,
            showCoverTitles: true,
            showFrenchContentOnly: true,
            subtitlesWhenMuted: true,
            subtitlesAfterBack: true,
            oneLinePerChannel: true,
        });
    });

    // Hugo, 17 Nov 2026: « Français seul, coché d'office ».
    it('keeps French-only content on unless explicitly turned off', () => {
        expect(resolveDefaultOnSettings({}).showFrenchContentOnly).toBe(true);
        expect(
            resolveDefaultOnSettings({
                showFrenchContentOnly: 'false' as unknown as boolean,
            }).showFrenchContentOnly
        ).toBe(true);
        expect(
            resolveDefaultOnSettings({ showFrenchContentOnly: false })
                .showFrenchContentOnly
        ).toBe(false);
        expect(
            coerceProvidedDefaultOnSettings({ showFrenchContentOnly: false })
        ).toEqual({ showFrenchContentOnly: false });
    });

    it('coerces only the flags an update actually carries', () => {
        expect(
            coerceProvidedDefaultOnSettings({
                showCoverTitles: false,
                seriesAutoplay: false,
                epgEnabled: undefined,
                language: undefined,
            })
        ).toEqual({ showCoverTitles: false, seriesAutoplay: false });
        expect(coerceProvidedDefaultOnSettings({})).toEqual({});
    });
});
