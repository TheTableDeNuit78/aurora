import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsOverview } from './settings-overview';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import { SettingsPageHeadComponent } from './settings-page-head.component';
import { SettingsSearchFacade } from './settings-search.facade';

/**
 * A section's head on a phone held upright (3R-TEL-REGLAGES-F5; the phone's
 * mock-up, notes/maquettes-appareils/maquettes/reglages.html:114-166,
 * `.sec-tete` and `.sec-sous`): the square of its icon (« Connexion au PC »
 * drawn as a PC and a phone), its name, what changed there, then its line —
 * no « Réglages », field nor pills (the bar's « ‹ » leads back to the
 * summary). The PC, and a section the summary does not offer, keep theirs.
 */
describe('SettingsPageHeadComponent on a phone held upright', () => {
    const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    const listeners = new Set<() => void>();
    let phone = true;
    let fixture: ComponentFixture<SettingsPageHeadComponent>;
    const activeSection = signal('general');
    const isOverview = signal(false);

    const OVERVIEW: SettingsOverview = {
        settings: 15,
        sections: 4,
        changed: 3,
        cards: [
            {
                id: 'general',
                label: 'SETTINGS.GENERAL',
                icon: 'desktop_windows',
                size: 2,
                changed: 0,
            },
            {
                id: 'playback',
                label: 'SETTINGS.PLAYBACK',
                icon: 'play_circle',
                size: 10,
                changed: 2,
            },
            {
                id: 'server',
                label: 'SETTINGS.SERVER',
                icon: 'refresh',
                size: 1,
                changed: 1,
            },
            {
                id: 'tmdb',
                label: 'SETTINGS.TMDB',
                icon: 'movie',
                size: 2,
                changed: 0,
            },
        ],
    };

    beforeEach(() => {
        phone = true;
        activeSection.set('general');
        isOverview.set(false);
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                get matches() {
                    return phone && query === TOUCH_PHONE_MEDIA;
                },
                addEventListener: (_type: string, listener: () => void) =>
                    listeners.add(listener),
                removeEventListener: (_type: string, listener: () => void) =>
                    listeners.delete(listener),
            }),
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fixture?.nativeElement.remove();
        listeners.clear();
        TestBed.resetTestingModule();
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
    });

    function render(): HTMLElement {
        TestBed.configureTestingModule({
            imports: [SettingsPageHeadComponent, TranslateModule.forRoot()],
            providers: [
                SettingsContextService,
                {
                    provide: SettingsSearchFacade,
                    useValue: {
                        query: signal(''),
                        setQuery: jest.fn(),
                        openBestMatch: jest.fn(),
                    },
                },
                {
                    provide: SettingsNavigationFacade,
                    useValue: {
                        activeSection,
                        isOverview,
                        sectionNav: [
                            { id: 'general', label: 'SETTINGS.GENERAL' },
                            { id: 'playback', label: 'SETTINGS.PLAYBACK' },
                        ],
                        openSection: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: false },
                },
            ],
        });
        fixture = TestBed.createComponent(SettingsPageHeadComponent);
        fixture.componentRef.setInput('overview', OVERVIEW);
        // In the document first: a field takes the focus only there.
        document.body.append(fixture.nativeElement);
        fixture.detectChanges();
        return fixture.nativeElement;
    }

    const q = (host: HTMLElement, id: string) =>
        host.querySelector(`[data-test-id="${id}"]`);
    const icon = (host: HTMLElement) =>
        host
            .querySelector('.settings-phone-head__icon mat-icon')
            ?.getAttribute('data-mat-icon-name');

    it('heads a section with its icon, its name and its line, without the PC’s title, field nor pills', () => {
        const host = render();

        expect(q(host, 'settings-phone-head')).not.toBeNull();
        expect(q(host, 'settings-page-header')?.textContent?.trim()).toBe(
            'SETTINGS.GENERAL'
        );
        expect(icon(host)).toBe('desktop_windows');
        expect(q(host, 'settings-phone-head-sub')?.textContent?.trim()).toBe(
            'SETTINGS.GENERAL_SUBTITLE'
        );
        // Nothing changed on General: no badge.
        expect(q(host, 'settings-phone-head-changed')).toBeNull();
        expect(q(host, 'settings-page-search')).toBeNull();
        expect(q(host, 'settings-open-overview')).toBeNull();
        expect(host.querySelector('.settings-pills')).toBeNull();
    });

    it('says what changed there, and draws « Connexion au PC » as a PC and a phone, with its line; a section without one has none', () => {
        activeSection.set('playback');
        let host = render();
        expect(
            q(host, 'settings-phone-head-changed')?.textContent?.trim()
        ).toBe('SETTINGS.OVERVIEW_CHANGED_COUNT');
        expect(q(host, 'settings-phone-head-sub')?.textContent?.trim()).toBe(
            'SETTINGS.PLAYBACK_SUBTITLE'
        );

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        activeSection.set('server');
        host = render();
        expect(icon(host)).toBe('devices');
        expect(
            q(host, 'settings-phone-head-changed')?.textContent?.trim()
        ).toBe('SETTINGS.OVERVIEW_CHANGED_ONE');
        // « Ce téléphone passe par le serveur d’Aurora sur ton PC. »
        // (reglages.html:167).
        expect(q(host, 'settings-phone-head-sub')?.textContent?.trim()).toBe(
            'SETTINGS.SERVER_PHONE_SUBTITLE'
        );

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        activeSection.set('tmdb');
        host = render();
        expect(q(host, 'settings-phone-head')).not.toBeNull();
        expect(q(host, 'settings-phone-head-sub')).toBeNull();
    });

    it('keeps the PC’s head for a section the summary does not offer, and on the PC', () => {
        activeSection.set('backup');
        let host = render();
        expect(q(host, 'settings-phone-head')).toBeNull();
        expect(q(host, 'settings-open-overview')).not.toBeNull();

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        phone = false;
        activeSection.set('general');
        host = render();
        expect(q(host, 'settings-phone-head')).toBeNull();
        expect(q(host, 'settings-page-search')).not.toBeNull();
        expect(host.querySelector('.settings-pills')).not.toBeNull();
    });

    // The PC's summary takes the cursor at once (« le curseur déjà dedans »),
    // without scrolling the page to it (jsdom never scrolls: the option is
    // read off the call); a phone's waits for a touch, its keyboard closed
    // (reglages.html:67-70).
    // Its hint was cut there, and more in the phone's larger letters (3.36).
    it('leaves the summary’s field to a touch on a phone, its hint shorter, and focuses it on the PC', () => {
        const focus = jest.spyOn(HTMLInputElement.prototype, 'focus');
        isOverview.set(true);
        let host = render();
        TestBed.tick();
        const field = () =>
            host.querySelector<HTMLInputElement>(
                '[data-test-id="settings-page-search"]'
            );
        expect(field()).not.toBeNull();
        expect(document.activeElement).not.toBe(field());
        expect(focus).not.toHaveBeenCalled();
        expect(field()?.placeholder).toBe(
            'SETTINGS.OVERVIEW_SEARCH_PLACEHOLDER_PHONE'
        );

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        phone = false;
        host = render();
        TestBed.tick();
        expect(field()).not.toBeNull();
        expect(document.activeElement).toBe(field());
        expect(focus).toHaveBeenCalledTimes(1);
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        expect(field()?.placeholder).toBe(
            'SETTINGS.OVERVIEW_SEARCH_PLACEHOLDER'
        );
    });

    it('follows the phone when it turns', () => {
        const host = render();
        expect(q(host, 'settings-phone-head')).not.toBeNull();

        phone = false;
        listeners.forEach((listener) => listener());
        fixture.detectChanges();
        expect(q(host, 'settings-phone-head')).toBeNull();
        expect(host.querySelector('.settings-pills')).not.toBeNull();
    });
});
