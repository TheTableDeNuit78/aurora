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
            embeddedMpvAutoReconnect: true,
            seriesAutoplay: true,
            autoSkipIntro: true,
            showCoverTitles: true,
            showFrenchContentOnly: true,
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

    // Idea 16 (the window 4's #13): « Passer le générique tout seul », on by default like the old app.
    it('keeps the automatic intro skip on unless explicitly turned off', () => {
        expect(resolveDefaultOnSettings({}).autoSkipIntro).toBe(true);
        expect(
            resolveDefaultOnSettings({
                autoSkipIntro: 'false' as unknown as boolean,
            }).autoSkipIntro
        ).toBe(true);
        expect(
            resolveDefaultOnSettings({ autoSkipIntro: false }).autoSkipIntro
        ).toBe(false);
        expect(
            coerceProvidedDefaultOnSettings({ autoSkipIntro: false })
        ).toEqual({ autoSkipIntro: false });
    });

    it('coerces only the flags an update actually carries', () => {
        expect(
            coerceProvidedDefaultOnSettings({
                showCoverTitles: false,
                seriesAutoplay: false,
                embeddedMpvAutoReconnect: undefined,
                language: undefined,
            })
        ).toEqual({ showCoverTitles: false, seriesAutoplay: false });
        expect(coerceProvidedDefaultOnSettings({})).toEqual({});
    });
});
