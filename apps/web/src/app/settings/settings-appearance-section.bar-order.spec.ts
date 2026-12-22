import { FormControl, FormGroup } from '@angular/forms';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    BAR_SCREEN_DEFAULT_ORDER,
    type BarScreenKey,
} from '@iptvnator/shared/interfaces';
import { FINGER_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { SettingsAppearanceSectionComponent } from './settings-appearance-section.component';

/**
 * 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »): the
 * card « Ordre des écrans en haut » of Settings ▸ Appearance.
 */
describe('SettingsAppearanceSectionComponent — the top bar order (4-20)', () => {
    const realMatchMedia = globalThis.matchMedia;

    afterEach(() => {
        globalThis.matchMedia = realMatchMedia;
    });

    async function render(
        order: readonly BarScreenKey[] = BAR_SCREEN_DEFAULT_ORDER,
        { downloads = true, phone = false, stylus = false } = {}
    ) {
        globalThis.matchMedia = ((media: string) => ({
            matches: phone && !(stylus && media === FINGER_PHONE_MEDIA),
            media,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as unknown as typeof globalThis.matchMedia;
        await TestBed.configureTestingModule({
            imports: [
                SettingsAppearanceSectionComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
            providers: [
                provideNoopAnimations(),
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDownloads: downloads },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            SETTINGS: {
                BAR_ORDER_UP: 'Monter {{screen}}',
                BAR_ORDER_DOWN: 'Descendre {{screen}}',
                BAR_ORDER_MOVED:
                    '{{screen}} est maintenant en position {{place}}',
            },
            WORKSPACE: {
                SHELL: {
                    BAR: {
                        HOME: 'Accueil',
                        MOVIES: 'Films',
                        SERIES: 'Séries',
                        LIVE: 'Direct',
                        FAVORITES: 'Favoris',
                        DOWNLOADS: 'Téléchargements',
                        HISTORY: 'Historique',
                    },
                },
            },
        });
        translate.use('fr');
        const form = new FormGroup({
            coverSize: new FormControl('medium'),
            showCoverTitles: new FormControl(true),
            barOrder: new FormControl<BarScreenKey[]>([...order], {
                nonNullable: true,
            }),
        });
        const fixture = TestBed.createComponent(
            SettingsAppearanceSectionComponent
        );
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('coverSizeOptions', []);
        const emitted: BarScreenKey[][] = [];
        // The facade's part (`selectBarOrder`): the order goes in the form.
        fixture.componentInstance.barOrderChange.subscribe((next) => {
            emitted.push(next);
            form.controls.barOrder.setValue(next);
        });
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const names = () =>
            [...host.querySelectorAll('[data-test-id="bar-order-item"]')].map(
                (item) => item.querySelector('.bar-order__name')?.textContent
            );
        const button = (id: string) =>
            host.querySelector<HTMLButtonElement>(`[data-test-id="${id}"]`);
        const click = (id: string) => {
            button(id)?.click();
            fixture.detectChanges();
        };
        return { fixture, form, host, names, button, click, emitted };
    }

    it('lists the seven screens in the saved order, by their bar names', async () => {
        const { names, button } = await render([
            'live',
            'home',
            'movies',
            'series',
            'favorites',
            'downloads',
            'history',
        ]);
        expect(names()).toEqual([
            'Direct',
            'Accueil',
            'Films',
            'Séries',
            'Favoris',
            'Téléchargements',
            'Historique',
        ]);
        // The ends: no way up from the first, nor down from the last.
        expect(button('bar-order-up-live')?.disabled).toBe(true);
        expect(button('bar-order-down-live')?.disabled).toBe(false);
        expect(button('bar-order-down-history')?.disabled).toBe(true);
        // Each arrow says what it moves (clavier, lecteur d'écran).
        expect(
            button('bar-order-down-movies')?.getAttribute('aria-label')
        ).toBe('Descendre Films');
        expect(button('bar-order-up-movies')?.getAttribute('aria-label')).toBe(
            'Monter Films'
        );
    });

    it('moves a screen by one place, and says where it went', async () => {
        const { names, click, emitted, host } = await render();
        click('bar-order-down-home');
        expect(emitted).toEqual([
            [
                'movies',
                'home',
                'series',
                'live',
                'favorites',
                'downloads',
                'history',
            ],
        ]);
        expect(names().slice(0, 2)).toEqual(['Films', 'Accueil']);
        expect(
            host.querySelector('[aria-live="polite"]')?.textContent?.trim()
        ).toBe('Accueil est maintenant en position 2');
        click('bar-order-up-live');
        expect(names().slice(2, 4)).toEqual(['Direct', 'Séries']);
    });

    it('keeps the keyboard on the moved screen, on the other arrow at an end', async () => {
        const { fixture, button, click } = await render();
        click('bar-order-up-movies');
        await fixture.whenStable();
        fixture.detectChanges();
        // « Films » is first now: its « Monter » is off, « Descendre » has it.
        expect(document.activeElement).toBe(button('bar-order-down-movies'));
    });

    it('lists no « Téléchargements » off the PC, and moves past it', async () => {
        const { names, click, emitted } = await render(
            BAR_SCREEN_DEFAULT_ORDER,
            { downloads: false }
        );
        expect(names()).toEqual([
            'Accueil',
            'Films',
            'Séries',
            'Direct',
            'Favoris',
            'Historique',
        ]);
        click('bar-order-down-favorites');
        // « Favoris » and « Historique » swap; « Téléchargements », hidden
        // here, keeps its place for the PC.
        expect(emitted[emitted.length - 1]).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'history',
            'downloads',
            'favorites',
        ]);
    });

    it('puts the order of origin back, offered only when it changed', async () => {
        const { button, click, emitted } = await render();
        expect(button('bar-order-reset')?.disabled).toBe(true);
        click('bar-order-down-home');
        expect(button('bar-order-reset')?.disabled).toBe(false);
        click('bar-order-reset');
        expect(emitted[emitted.length - 1]).toEqual([
            ...BAR_SCREEN_DEFAULT_ORDER,
        ]);
        expect(button('bar-order-reset')?.disabled).toBe(true);
    });

    it('shows no order on a phone held upright (its bottom bar is fixed)', async () => {
        const { host } = await render(BAR_SCREEN_DEFAULT_ORDER, {
            phone: true,
        });
        expect(host.querySelector('[data-setting-id="bar-order"]')).toBeNull();
        expect(
            host.querySelector('[data-setting-id="cover-size"]')
        ).not.toBeNull();
    });

    // 3R-TEL-REGLAGES-MOTS-SOURIS-F1 (C395 c): under the finger alone, the
    // titles always stay under the covers, whatever the switch says.
    it('shows the titles switch on a phone only when a stylus hovers', async () => {
        const row = '[data-setting-id="cover-titles"]';
        const finger = await render(BAR_SCREEN_DEFAULT_ORDER, { phone: true });
        expect(finger.host.querySelector(row)).toBeNull();

        TestBed.resetTestingModule();
        const stylus = await render(BAR_SCREEN_DEFAULT_ORDER, {
            phone: true,
            stylus: true,
        });
        expect(stylus.host.querySelector(row)).not.toBeNull();

        TestBed.resetTestingModule();
        const pc = await render();
        expect(pc.host.querySelector(row)).not.toBeNull();
    });
});
