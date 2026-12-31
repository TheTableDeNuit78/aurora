import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { FormControl, FormGroup } from '@angular/forms';
import { MatSelectHarness } from '@angular/material/select/testing';
import { MatSlideToggleHarness } from '@angular/material/slide-toggle/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Language } from '@iptvnator/shared/interfaces';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import {
    offeredAppLanguages,
    SettingsGeneralSectionComponent,
} from './settings-general-section.component';

describe('SettingsGeneralSectionComponent language select', () => {
    async function render(
        language: string,
        extra: Record<string, FormControl> = {}
    ) {
        await TestBed.configureTestingModule({
            imports: [
                SettingsGeneralSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [provideNoopAnimations()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            LANGUAGES: { ENGLISH: 'English', FRENCH: 'Français' },
        });
        translate.use('fr');
        const form = new FormGroup({
            language: new FormControl(language),
            startupBehavior: new FormControl('first-view'),
            startupWindowMode: new FormControl('normal'),
            waitDuringGames: new FormControl(true),
            stripCountryPrefix: new FormControl(false),
            showFrenchContentOnly: new FormControl(true),
            showLiveSectionTitles: new FormControl(false),
            oneLinePerChannel: new FormControl(true),
            showStalkerPortals: new FormControl(false),
            showM3uPlaylists: new FormControl(false),
            ...extra,
        });
        const fixture = TestBed.createComponent(
            SettingsGeneralSectionComponent
        );
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('languageEnum', Language);
        fixture.componentRef.setInput('startupBehaviorOptions', []);
        fixture.componentRef.setInput('startupWindowModeOptions', []);
        fixture.detectChanges();
        const select = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSelectHarness.with({
                selector: '[data-test-id="select-language"]',
            })
        );
        const labels = async () => {
            await select.open();
            const options = await select.getOptions();
            const texts = await Promise.all(options.map((o) => o.getText()));
            await select.close();
            return texts;
        };
        return { fixture, form, select, labels };
    }

    // Hugo, 17 Nov 2026 at 03:51: « Français seul, coché d'office ».
    it('shows the French-only switch on, under its search anchor, and turns it off in the form', async () => {
        const { fixture, form } = await render(Language.FRENCH);
        const toggle = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSlideToggleHarness.with({
                selector: '[data-test-id="show-french-content-only-toggle"]',
            })
        );
        const host = fixture.nativeElement as HTMLElement;

        expect(
            host.querySelector(
                '[data-setting-id="show-french-content-only"] [data-test-id="show-french-content-only-toggle"]'
            )
        ).not.toBeNull();
        expect(await toggle.isChecked()).toBe(true);
        await toggle.toggle();
        expect(form.value.showFrenchContentOnly).toBe(false);
    });

    // Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56: « il faut pas sup des
    // chaines ou quoi ou des faux titres alors quils donnent un live »):
    // Direct's section titles come back from the Channels card, off at first.
    it('shows the section-titles switch off in the Channels card, under its search anchor, and turns it on in the form', async () => {
        const { fixture, form } = await render(Language.FRENCH);
        const toggle = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSlideToggleHarness.with({
                selector: '[data-test-id="show-live-section-titles-toggle"]',
            })
        );
        const host = fixture.nativeElement as HTMLElement;
        const row = host.querySelector(
            '[data-setting-id="show-live-section-titles"]'
        );

        expect(
            row?.querySelector(
                '[data-test-id="show-live-section-titles-toggle"]'
            )
        ).not.toBeNull();
        expect(row?.querySelector('h4')?.id).toBe(
            'show-live-section-titles-label'
        );
        // Beside « strip the country prefix », in the same card.
        expect(
            row
                ?.closest('.settings-card')
                ?.querySelector('[data-setting-id="strip-country-prefix"]')
        ).not.toBeNull();
        expect(await toggle.isChecked()).toBe(false);
        await toggle.toggle();
        expect(form.value.showLiveSectionTitles).toBe(true);
    });

    // Idea 44: Direct's versions on their own lines again, for who wants them.
    it('shows « one line per channel » on in the same card, and turns it off in the form', async () => {
        const { fixture, form } = await render(Language.FRENCH);
        const toggle = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSlideToggleHarness.with({
                selector: '[data-test-id="one-line-per-channel-toggle"]',
            })
        );
        const row = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-setting-id="one-line-per-channel"]'
        );
        expect(
            row
                ?.closest('.settings-card')
                ?.querySelector('[data-setting-id="show-live-section-titles"]')
        ).not.toBeNull();
        expect(await toggle.isChecked()).toBe(true);
        await toggle.toggle();
        expect(form.value.oneLinePerChannel).toBe(false);
    });

    // C546 D (Hugo, 14 Dec 2026 at 13:28: « juste le désactiver […] dans un
    // paramètre », 13:35: « Je valide pour Stalker »): its own card, off.
    // « Playlists M3U » beside it (Hugo, 30 Dec 2026, #3309), off too.
    it.each([
        ['show-stalker-portals', 'showStalkerPortals'],
        ['show-m3u-playlists', 'showM3uPlaylists'],
    ])(
        'shows « %s » off in the accounts card, under its search anchor, and turns it on in the form',
        async (id, control) => {
            const { fixture, form } = await render(Language.FRENCH);
            const toggle = await TestbedHarnessEnvironment.loader(
                fixture
            ).getHarness(
                MatSlideToggleHarness.with({
                    selector: `[data-test-id="${id}-toggle"]`,
                })
            );
            const card = (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="account-kinds-setting"]'
            );
            const row = card?.querySelector(`[data-setting-id="${id}"]`);

            expect(card?.querySelector('h3')?.textContent?.trim()).toBe(
                'SETTINGS.CARD_ACCOUNT_KINDS'
            );
            expect(row?.querySelector('h4')?.id).toBe(`${id}-label`);
            expect(
                row?.querySelector(`[data-test-id="${id}-toggle"]`)
            ).not.toBeNull();
            // read once: the harness waits for the fixture to settle first
            expect(await toggle.isChecked()).toBe(false);
            await toggle.toggle();
            expect(form.get(control)?.value).toBe(true);
        }
    );

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('shows the games switch on where Windows can tell, under its search anchor, and turns it off in the form', async () => {
        const { fixture, form } = await render(Language.FRENCH);
        const card = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="games-setting"]'
            );
        expect(card()).toBeNull();

        fixture.componentRef.setInput('supportsWaitDuringGames', true);
        fixture.detectChanges();
        const toggle = await TestbedHarnessEnvironment.loader(
            fixture
        ).getHarness(
            MatSlideToggleHarness.with({
                selector: '[data-test-id="wait-during-games-toggle"]',
            })
        );
        expect(card()?.querySelector('h3')?.textContent?.trim()).toBe(
            'SETTINGS.CARD_GAMES'
        );
        expect(
            card()?.querySelector(
                '[data-setting-id="wait-during-games"] [data-test-id="wait-during-games-toggle"]'
            )
        ).not.toBeNull();
        expect(await toggle.isChecked()).toBe(true);
        await toggle.toggle();
        expect(form.value.waitDuringGames).toBe(false);
    });

    // C73 B 3/3: the list of the titles hidden one by one closes the section,
    // where the toast's « Réglages ▸ Général » sends.
    it('ends with the « Titres masqués » group, its list under its search anchor', async () => {
        const { fixture } = await render(Language.FRENCH);
        const host = fixture.nativeElement as HTMLElement;
        const groups = host.querySelectorAll(':scope > section > section');
        const last = groups[groups.length - 1];

        expect(last?.getAttribute('data-test-id')).toBe(
            'hidden-titles-setting'
        );
        const row = last?.querySelector('[data-setting-id="hidden-titles"]');
        expect(row?.querySelector('h4')?.id).toBe('hidden-titles-label');
        expect(
            row
                ?.querySelector('app-settings-hidden-titles')
                ?.getAttribute('aria-labelledby')
        ).toBe('hidden-titles-label');
    });

    // IDEE-199: the journal of errors is a file of the app on the PC.
    it('offers « Copier le rapport » last, in the app on the PC only', async () => {
        const { fixture } = await render(Language.FRENCH);
        const host = fixture.nativeElement as HTMLElement;
        const row = () =>
            host.querySelector('[data-setting-id="error-report"]');
        // The input's default: a browser.
        expect(row()).toBeNull();

        fixture.componentRef.setInput('supportsErrorReport', true);
        fixture.detectChanges();

        const groups = host.querySelectorAll(':scope > section > section');
        expect(groups[groups.length - 1].contains(row())).toBe(true);
        expect(row()?.querySelector('h4')?.id).toBe('error-report-label');
        expect(
            row()?.querySelector(
                'app-settings-error-report[aria-labelledby="error-report-label"] [data-test-id="error-report-copy"]'
            )
        ).not.toBeNull();
    });

    // 3R-TEL-REGLAGES-MOTS-SOURIS-F1: a phone has no right click.
    it('says how to hide a title: the right click on the PC, the finger on a phone', async () => {
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        const said = async (phone: boolean) => {
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                value: (query: string) => ({
                    matches: phone && query === TOUCH_PHONE_MEDIA,
                    addEventListener: jest.fn(),
                    removeEventListener: jest.fn(),
                }),
            });
            TestBed.resetTestingModule();
            const { fixture } = await render(Language.FRENCH);
            return (fixture.nativeElement as HTMLElement)
                .querySelector('[data-setting-id="hidden-titles"] p')
                ?.textContent?.trim();
        };
        try {
            expect(await said(true)).toBe(
                'SETTINGS.HIDDEN_TITLES_DESCRIPTION_PHONE'
            );
            expect(await said(false)).toBe(
                'SETTINGS.HIDDEN_TITLES_DESCRIPTION'
            );
        } finally {
            if (kept) Object.defineProperty(globalThis, 'matchMedia', kept);
            else delete (globalThis as Partial<typeof globalThis>).matchMedia;
        }
    });

    // 3R-NOUVEAUTES-REGLAGE (Hugo, 7 Dec 2026 at 02:20): the « Nouveautés »
    // card's row has its own title, never the card's title said twice.
    it('titles the new-titles row apart from its card', async () => {
        const { fixture } = await render(Language.FRENCH, {
            xtreamUpdatePeriod: new FormControl('1h'),
        });
        // The app on the PC (Electron): the row is shown.
        fixture.componentRef.setInput('supportsXtreamUpdatePeriod', true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const card = host.querySelector(
            '[data-test-id="xtream-update-period-setting"]'
        );
        const h3 = card?.querySelector('h3')?.textContent?.trim();
        const h4 = card
            ?.querySelector('[data-setting-id="xtream-update-period"] h4')
            ?.textContent?.trim();

        expect(h3).toBe('SETTINGS.XTREAM_UPDATE_PERIOD');
        expect(h4).toBe('SETTINGS.XTREAM_UPDATE_PERIOD_LABEL');
    });

    // « Nouveautés » in the app on the PC only: the update runs in Electron
    // alone, so in any browser, phone or PC, the row would change nothing
    // (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
    it('shows no « Nouveautés » row outside the app on the PC', async () => {
        const { fixture } = await render(Language.FRENCH, {
            xtreamUpdatePeriod: new FormControl('1h'),
        });
        const host = fixture.nativeElement as HTMLElement;

        // The input's default: a browser.
        expect(
            host.querySelector('[data-setting-id="xtream-update-period"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-test-id="xtream-update-period-setting"]')
        ).toBeNull();

        fixture.componentRef.setInput('supportsXtreamUpdatePeriod', true);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-setting-id="xtream-update-period"]')
        ).not.toBeNull();

        fixture.componentRef.setInput('supportsXtreamUpdatePeriod', false);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-setting-id="xtream-update-period"]')
        ).toBeNull();
    });

    // The mobile app, 4.43 (Hugo, 23 Dec 2026 at 23:30: « je valide »): the
    // same row, for the phone's own choice, saying what more often costs.
    it('in the phone app, the same row edits the phone’s own choice', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn() };
        try {
            const { fixture, form } = await render(Language.FRENCH, {
                phoneUpdatePeriod: new FormControl('24h'),
            });
            fixture.componentRef.setInput('supportsXtreamUpdatePeriod', true);
            fixture.detectChanges();
            const row = (fixture.nativeElement as HTMLElement).querySelector(
                '[data-setting-id="xtream-update-period"]'
            );
            expect(row?.querySelector('p')?.textContent?.trim()).toBe(
                'SETTINGS.XTREAM_UPDATE_PERIOD_DESCRIPTION_PHONE'
            );
            const select = await TestbedHarnessEnvironment.loader(
                fixture
            ).getHarness(
                MatSelectHarness.with({
                    selector: '[data-test-id="select-xtream-update-period"]',
                })
            );
            expect(await select.getValueText()).toBe(
                'SETTINGS.XTREAM_UPDATE_PERIOD_24H'
            );
            await select.open();
            await select.clickOptions({
                text: 'SETTINGS.XTREAM_UPDATE_PERIOD_6H',
            });
            expect(form.value).toMatchObject({ phoneUpdatePeriod: '6h' });
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('offers French only to a French profile: no English to pick', async () => {
        const { labels } = await render(Language.FRENCH);
        expect(await labels()).toEqual(['Français']);
    });

    it('lets a profile still in English come back to French, then keeps both until reload', async () => {
        const { form, select, labels } = await render(Language.ENGLISH);
        expect(await labels()).toEqual(['English', 'Français']);
        await select.open();
        await select.clickOptions({ text: 'Français' });
        expect(form.value.language).toBe(Language.FRENCH);
        // The page still offers the way back until it is left (no trap mid-edit).
        expect(await labels()).toEqual(['English', 'Français']);
    });

    it('keeps French, and only the languages it was told to keep, sorted by key', () => {
        expect(offeredAppLanguages(Language, new Set())).toEqual([
            { key: 'FRENCH', value: 'fr' },
        ]);
        expect(offeredAppLanguages(Language, new Set(['de', 'en']))).toEqual([
            { key: 'ENGLISH', value: 'en' },
            { key: 'FRENCH', value: 'fr' },
        ]);
    });
});
