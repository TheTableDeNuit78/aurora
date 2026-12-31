import { FormArray, FormBuilder } from '@angular/forms';
import {
    DASHBOARD_RAIL_DEFAULT_ORDER,
    Settings,
} from '@iptvnator/shared/interfaces';
import {
    applyEpgUrlsToFormArray,
    chosenUpdatePeriod,
    createEpgUrlControl,
    createSettingsForm,
    createSettingsFromFormValue,
    withXtreamUpdatePeriod,
} from './settings-form.utils';

describe('settings form utils — strip country prefix', () => {
    const formBuilder = new FormBuilder();

    it('defaults portal request pauses on and preserves an explicit opt-out', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('portalConnectivityGuard')?.value).toBe(true);
        form.patchValue({ portalConnectivityGuard: false });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .portalConnectivityGuard
        ).toBe(false);
    });

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('defaults the wait during games on and preserves an explicit opt-out', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const saved = () =>
            createSettingsFromFormValue(form, {} as Settings).waitDuringGames;
        expect(saved()).toBe(true);
        form.patchValue({ waitDuringGames: false });
        expect(saved()).toBe(false);
    });

    // 4.43: the phone's own choice, once a day until he makes one; the PC's
    // stays the hour. Each device writes its own alone.
    it('holds the choice of « Nouveautés » of this device, and saves no other', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const both = { xtreamUpdatePeriod: '6h', phoneUpdatePeriod: '12h' };
        const opened = () => {
            const form = withXtreamUpdatePeriod(
                createSettingsForm(new FormBuilder(), true)
            );
            const origin = chosenUpdatePeriod(form);
            form.patchValue(both as never);
            return { origin, saved: chosenUpdatePeriod(form) };
        };
        expect(opened()).toEqual({
            origin: { xtreamUpdatePeriod: '1h' },
            saved: { xtreamUpdatePeriod: '6h' },
        });
        app.AuroraPhone = { tell: jest.fn() };
        try {
            expect(opened()).toEqual({
                origin: { phoneUpdatePeriod: '24h' },
                saved: { phoneUpdatePeriod: '12h' },
            });
        } finally {
            delete app.AuroraPhone;
        }
    });

    // 4-20 (idea 4): the top bar in its order of origin, then as chosen; a
    // broken value is saved as the nearest whole order.
    it('defaults the top bar order to the one of origin and saves a chosen one', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const origin = [
            'home',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
            'history',
        ];
        expect(form.get('barOrder')?.value).toEqual(origin);
        const chosen = ['live', ...origin.filter((key) => key !== 'live')];
        form.patchValue({ barOrder: chosen as never });
        expect(
            createSettingsFromFormValue(form, {} as Settings).barOrder
        ).toEqual(chosen);
        form.patchValue({ barOrder: ['live', 'live', 'nope'] as never });
        expect(
            createSettingsFromFormValue(form, {} as Settings).barOrder
        ).toEqual(['home', 'movies', 'series', 'live', ...origin.slice(4)]);
    });

    // Idea 195: the same for the rails of Home.
    it('defaults the order of the rails to the one of origin and saves a chosen one', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const origin = [...DASHBOARD_RAIL_DEFAULT_ORDER];
        const saved = (dashboardRailOrder: unknown) => {
            form.patchValue({ dashboardRailOrder } as never);
            return createSettingsFromFormValue(form, {} as Settings)
                .dashboardRailOrder;
        };
        expect(form.get('dashboardRailOrder')?.value).toEqual(origin);
        const chosen = [...origin].reverse();
        expect(saved(chosen)).toEqual(chosen);
        expect(saved(['hero', 'nope'])).toEqual(origin);
    });

    // Hugo, 17 Nov 2026: « Français seul, coché d'office ».
    it('defaults French-only content on and preserves an explicit opt-out', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('showFrenchContentOnly')?.value).toBe(true);
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .showFrenchContentOnly
        ).toBe(true);
        form.patchValue({ showFrenchContentOnly: false });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .showFrenchContentOnly
        ).toBe(false);
    });

    // Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56): Direct hides the
    // provider's « ##### SPORT ##### » titles unless the settings ask.
    it("defaults Direct's section titles hidden and carries an opt-in", () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('showLiveSectionTitles')?.value).toBe(false);
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .showLiveSectionTitles
        ).toBe(false);
        form.patchValue({ showLiveSectionTitles: true });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .showLiveSectionTitles
        ).toBe(true);
        form.patchValue({
            showLiveSectionTitles: null as unknown as boolean,
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .showLiveSectionTitles
        ).toBe(false);
    });

    // Idea 44: one line per channel in Direct, unless the settings say no.
    it('defaults one line per channel on and carries an opt-out', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const saved = () =>
            createSettingsFromFormValue(form, {} as Settings).oneLinePerChannel;
        expect(form.get('oneLinePerChannel')?.value).toBe(true);
        expect(saved()).toBe(true);
        form.patchValue({ oneLinePerChannel: false });
        expect(saved()).toBe(false);
    });

    // C546 D: « Portails Stalker », off unless the settings say on.
    it('defaults the Stalker portals off and carries an opt-in', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('showStalkerPortals')?.value).toBe(false);
        const saved = () =>
            createSettingsFromFormValue(form, {} as Settings)
                .showStalkerPortals;
        expect(saved()).toBe(false);
        form.patchValue({ showStalkerPortals: true });
        expect(saved()).toBe(true);
        form.patchValue({ showStalkerPortals: null as unknown as boolean });
        expect(saved()).toBe(false);
    });

    // 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce
    // qui fait là pour passage générique »).
    it('has no intro skip setting any more, even when the stored settings name one', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('autoSkipIntro')).toBeNull();
        const saved = createSettingsFromFormValue(form, {
            autoSkipIntro: false,
        } as unknown as Settings);
        expect('autoSkipIntro' in saved).toBe(false);
    });

    it('defaults the form control to false', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().stripCountryPrefix).toBe(false);
    });

    it('carries an enabled toggle into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ stripCountryPrefix: true });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.stripCountryPrefix).toBe(true);
    });

    it('falls back to false when the form value is missing', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            stripCountryPrefix: null as unknown as boolean,
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.stripCountryPrefix).toBe(false);
    });
});

describe('settings form utils — startup window mode', () => {
    const formBuilder = new FormBuilder();

    it('defaults the form control to a normal window', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().startupWindowMode).toBe('normal');
    });

    it('carries the chosen mode into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ startupWindowMode: 'fullscreen' });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.startupWindowMode).toBe('fullscreen');
    });

    it('collapses a missing or unknown form value to normal', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            startupWindowMode: null as unknown as 'normal',
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings).startupWindowMode
        ).toBe('normal');

        form.patchValue({
            startupWindowMode: 'kiosk' as unknown as 'normal',
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings).startupWindowMode
        ).toBe('normal');
    });
});

// Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): the preferred audio and
// subtitle languages, « none » until picked.
describe('settings form utils — preferred track languages', () => {
    const formBuilder = new FormBuilder();

    it('defaults both controls to none', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().preferredAudioLanguage).toBe('');
        expect(form.getRawValue().preferredSubtitleLanguage).toBe('');
    });

    it('carries the picked languages into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            preferredAudioLanguage: 'en',
            preferredSubtitleLanguage: 'fr',
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.preferredAudioLanguage).toBe('en');
        expect(settings.preferredSubtitleLanguage).toBe('fr');
    });

    it('collapses a missing or unknown value to none', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            preferredAudioLanguage: null as unknown as string,
            preferredSubtitleLanguage: 'klingon',
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.preferredAudioLanguage).toBe('');
        expect(settings.preferredSubtitleLanguage).toBe('');
    });
});

// Idea 4: the picture format a film, a series or a channel starts in.
describe('settings form utils — start picture formats', () => {
    it('are whole until picked, then carried into the settings; an unknown one is whole', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const formats = () => {
            const settings = createSettingsFromFormValue(form, {} as Settings);
            return [
                settings.filmPictureFormat,
                settings.seriesPictureFormat,
                settings.channelPictureFormat,
            ];
        };
        expect(form.getRawValue()).toMatchObject({
            filmPictureFormat: 'no',
            seriesPictureFormat: 'no',
            channelPictureFormat: 'no',
        });

        form.patchValue({
            filmPictureFormat: 'cover',
            seriesPictureFormat: 'zoom',
        });
        expect(formats()).toEqual(['cover', 'zoom', 'no']);

        form.patchValue({
            filmPictureFormat: '16:9' as never,
            seriesPictureFormat: null,
            channelPictureFormat: 'cover',
        });
        expect(formats()).toEqual(['no', 'no', 'cover']);
    });
});

// IPTVnator's update channel left with its updater (C531 A): no control in
// the form, nothing in the settings it builds, even from a PC that saved one.
describe('settings form utils — no update channel', () => {
    const formBuilder = new FormBuilder();

    it('has no update channel control and saves none', () => {
        const form = createSettingsForm(formBuilder, true);

        expect('updateChannel' in form.controls).toBe(false);
        expect(
            'updateChannel' in
                createSettingsFromFormValue(form, {
                    updateChannel: 'nightly',
                } as unknown as Settings)
        ).toBe(false);
    });
});

describe('settings form utils — EPG display offset', () => {
    const formBuilder = new FormBuilder();

    it('defaults the form control to zero and only exists when EPG is supported', () => {
        expect(
            createSettingsForm(formBuilder, true).getRawValue().epgOffsetMinutes
        ).toBe(0);
        expect(
            'epgOffsetMinutes' in
                createSettingsForm(formBuilder, false).controls
        ).toBe(false);
    });

    it('carries a whole-minute offset into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ epgOffsetMinutes: -90 });

        expect(form.valid).toBe(true);
        expect(
            createSettingsFromFormValue(form, {} as Settings).epgOffsetMinutes
        ).toBe(-90);
    });

    it('rejects blanks, fractions and out-of-range values in the form', () => {
        const form = createSettingsForm(formBuilder, true);
        const control = form.get('epgOffsetMinutes');

        control?.setValue(null);
        expect(control?.valid).toBe(false);
        control?.setValue(15.5);
        expect(control?.valid).toBe(false);
        control?.setValue(721);
        expect(control?.valid).toBe(false);
        control?.setValue(-720);
        expect(control?.valid).toBe(true);
    });

    it('keeps the stored offset when EPG is unsupported and the control is absent', () => {
        const form = createSettingsForm(formBuilder, false);

        expect(
            createSettingsFromFormValue(form, {
                epgOffsetMinutes: 45,
            } as Settings).epgOffsetMinutes
        ).toBe(45);
    });
});

// C318 c (Hugo: the HTML5 player is the only built-in player): the embedded
// MPV left the app, its session options with it.
describe('settings form utils — no embedded MPV options', () => {
    it('builds no embedded MPV control', () => {
        const form = createSettingsForm(new FormBuilder(), true);

        expect(
            Object.keys(form.controls).filter((name) =>
                name.startsWith('embeddedMpv')
            )
        ).toEqual([]);
    });
});

describe('settings form utils — EPG source control', () => {
    it.each([
        'https://epg.example.org/guide.xml.gz',
        '/home/user/epg/guide.xml',
        'C:\\epg\\guide.xml.gz',
        'file:///home/user/epg/guide.xml',
        '',
    ])('accepts %j', (value) => {
        expect(createEpgUrlControl(value).valid).toBe(true);
    });

    it.each(['guide.xml', 'ftp://epg.example.org/guide.xml', 'epg'])(
        'rejects %j',
        (value) => {
            const control = createEpgUrlControl(value);
            expect(control.valid).toBe(false);
            expect(control.errors).toEqual({ epgSourceReference: true });
        }
    );
});

describe('settings form utils — EPG display without XMLTV sources', () => {
    const formBuilder = new FormBuilder();

    it('builds only the display controls where a portal guide is the only guide (browser PWA)', () => {
        const form = createSettingsForm(formBuilder, false, true);

        expect(form.get('epgViewMode')?.value).toBe('timeline');
        expect(form.get('epgOffsetMinutes')?.value).toBe(0);
        expect(form.get('epgUrl')).toBeNull();
        expect(form.get('preferUploadedEpgOverXtream')).toBeNull();
    });

    it('saves the display settings and keeps the stored XMLTV ones', () => {
        const form = createSettingsForm(formBuilder, false, true);
        form.patchValue({ epgViewMode: 'list', epgOffsetMinutes: 60 });

        const settings = createSettingsFromFormValue(form, {
            epgUrl: ['https://example.org/guide.xml'],
            preferUploadedEpgOverXtream: true,
        } as Settings);

        expect(settings.epgViewMode).toBe('list');
        expect(settings.epgOffsetMinutes).toBe(60);
        expect(settings.epgUrl).toEqual(['https://example.org/guide.xml']);
        expect(settings.preferUploadedEpgOverXtream).toBe(true);
    });

    it('keeps hydrated sources disabled so hidden legacy errors cannot block Save', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ epgEnabled: false });
        const sources = form.get('epgUrl') as FormArray;
        sources.clear();
        applyEpgUrlsToFormArray(sources, ['legacy-invalid-source']);
        expect(sources.disabled).toBe(true);
        expect(form.valid).toBe(true);
        expect(form.getRawValue().epgUrl).toEqual(['legacy-invalid-source']);
        form.patchValue({ epgEnabled: true });
        expect(sources.enabled).toBe(true);
        expect(form.invalid).toBe(true);
    });

    it('keeps every EPG control where XMLTV sources exist (desktop)', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.get('epgUrl')).not.toBeNull();
        expect(form.get('preferUploadedEpgOverXtream')).not.toBeNull();
        expect(form.get('epgViewMode')).not.toBeNull();
        expect(form.get('epgOffsetMinutes')).not.toBeNull();
    });
});

describe('settings form utils — age rating country', () => {
    it('defaults to automatic and saves the selected country without enabling TMDB', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('ageRatingCountry')?.value).toBe('auto');
        form.patchValue({ ageRatingCountry: 'de' });
        const saved = createSettingsFromFormValue(form, {} as Settings);
        expect(saved.ageRatingCountry).toBe('DE');
        expect(saved.tmdb?.enabled).toBe(false);
    });

    it('normalizes invalid imported countries to automatic', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        form.patchValue({ ageRatingCountry: 'ZZ' });
        expect(
            createSettingsFromFormValue(form, {} as Settings).ageRatingCountry
        ).toBe('auto');
    });
});
