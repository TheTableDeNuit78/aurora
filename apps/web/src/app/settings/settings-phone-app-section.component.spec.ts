import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SettingsPhoneAppSectionComponent } from './settings-phone-app-section.component';

const FR = JSON.parse(
    readFileSync(
        resolve(process.cwd(), 'apps/web/src/assets/i18n/fr.json'),
        'utf8'
    )
);

/** What AppPage.java answers to « askApp ». */
const STATE = {
    version: 'Aurora 1.0 (12)',
    openedAt: new Date(2026, 11, 23, 0, 2).getTime(),
    memory: 150_000_000,
    diagnostics: 'WebView : 143\nDernière fermeture : 22/12, une panne',
    appBytes: 42_000_000,
    dataBytes: 80_000_000,
    imageBytes: 20_000_000,
    wifiBytes: 3_000_000_000,
    mobileBytes: 0,
    wifiHiddenBytes: 5_000_000,
    mobileHiddenBytes: 0,
    smallWindow: true,
    otherPlayer: true,
    wifiOnly: true,
    webDebug: false,
    player: '',
    players: [{ id: 'org.videolan.vlc', label: 'VLC' }],
};

describe('SettingsPhoneAppSectionComponent (APK-MOBILE.md, 3.16)', () => {
    const app = globalThis as { AuroraPhone?: unknown };
    let told: unknown[][];
    let fixture: ComponentFixture<SettingsPhoneAppSectionComponent>;
    let host: HTMLElement;

    const say = (order: string, ...args: unknown[]) => {
        window.dispatchEvent(
            new CustomEvent('aurora:app', { detail: { order, args } })
        );
        fixture.detectChanges();
    };
    const find = (id: string) =>
        host.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
    const words = (element: Element | null | undefined) =>
        element?.textContent?.replace(/\s+/g, ' ').trim();
    const lines = (id: string) =>
        [...(find(id)?.querySelectorAll('div.sync-block__line') ?? [])].map(
            words
        );
    const flip = (id: string) =>
        find(id)?.querySelector<HTMLElement>('button[role="switch"]')?.click();

    beforeEach(() => {
        told = [];
        app.AuroraPhone = { tell: (...order: unknown[]) => told.push(order) };
        TestBed.configureTestingModule({
            imports: [
                SettingsPhoneAppSectionComponent,
                MatIconTestingModule,
                TranslateModule.forRoot(),
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        fixture = TestBed.createComponent(SettingsPhoneAppSectionComponent);
        fixture.detectChanges();
        host = fixture.nativeElement;
    });

    afterEach(() => {
        delete app.AuroraPhone;
        jest.useRealTimers();
    });

    it('asks the app, then says what it takes and how it is doing', () => {
        expect(told).toEqual([['askApp']]);
        expect(words(host)).toBe('');

        say('appState', STATE);

        expect(lines('phone-space')).toEqual([
            expect.stringMatching(/^L’app elle-même ?4\d(,\d+)? Mo$/),
            expect.stringMatching(/réglages ?[78]\d(,\d+)? Mo$/),
            expect.stringMatching(/^Les images ?(19|20)(,\d+)? Mo$/),
        ]);
        const log = lines('phone-log');
        expect(log).toHaveLength(7);
        expect(log[0]).toMatch(/Aurora 1\.0 \(12\)$/);
        expect(log[1]).toMatch(/23 décembre.*00:02$/);
        expect(log[3]).toMatch(/^Wi-Fi.*Go$/);
        // Nothing taken is an answer: its line stays.
        expect(log[5]).toMatch(/^4G et 5G, ce mois-ci.*0/);
        // A hidden work that eats the plan shows, apart from the films.
        expect(log[4]).toMatch(/^Wi-Fi, app cachée.*[45](,\d+)? Mo$/);
        expect(log[6]).toMatch(/^4G et 5G, app cachée.*0/);
        expect(find('phone-diagnostics')?.children).toHaveLength(2);
    });

    it('has no line for what Android did not tell', () => {
        const { version, openedAt, memory, diagnostics } = STATE;
        const { smallWindow, otherPlayer, wifiOnly, webDebug } = STATE;
        say('appState', {
            ...{ version, openedAt, memory, diagnostics },
            ...{ smallWindow, otherPlayer, wifiOnly, webDebug },
            ...{ player: '', players: [] },
        });

        expect(lines('phone-space')).toEqual([]);
        expect(find('phone-clear-images')).not.toBeNull();
        expect(lines('phone-log')).toHaveLength(3);
        expect(find('phone-page-before')).toBeNull();
        expect(find('phone-battery')).toBeNull();
        expect(find('phone-players')).toBeNull();
        expect(words(host)).toContain('Aucun autre lecteur installé.');
    });

    it('tells the app each setting at once, and shows it', () => {
        say('appState', STATE);
        told.length = 0;

        flip('phone-small-window');
        flip('phone-other-player');
        flip('phone-wifi-only');
        flip('phone-web-debug');
        const [ask, vlc] = [
            ...(find('phone-players')?.querySelectorAll('button') ?? []),
        ];
        expect(ask.getAttribute('aria-checked')).toBe('true');
        vlc.click();
        fixture.detectChanges();

        expect(told).toEqual([
            ['smallWindowAuto', false],
            ['setApp', 'otherPlayer', false],
            ['wifiOnly', false],
            ['setApp', 'webDebug', true],
            ['setApp', 'player', 'org.videolan.vlc'],
        ]);
        expect(ask.getAttribute('aria-checked')).toBe('false');
        expect(vlc.getAttribute('aria-checked')).toBe('true');
        ask.click();
        expect(told.at(-1)).toEqual(['setApp', 'player', '']);
    });

    it('hands the report and the erasing over, and counts again once the images are gone', () => {
        jest.useFakeTimers();
        say('appState', { ...STATE, pageBefore: true, heldBack: true });
        told.length = 0;

        // 6.8: only while the phone holds the app back.
        expect(words(find('phone-battery'))).toMatch(
            /^Ton téléphone empêche Aurora .* jamais en veille/
        );
        find('phone-battery')?.click();
        expect(told.splice(0)).toEqual([['openBattery']]);
        say('appState', { ...STATE, pageBefore: true, heldBack: false });
        expect(find('phone-battery')).toBeNull();

        expect(words(find('phone-page-before'))).toMatch(
            /^Revenir à la version d’avant .*la prochaine mise à jour/
        );
        find('phone-page-before')?.click();
        expect(told.splice(0)).toEqual([['pageBefore']]);
        find('phone-share-report')?.click();
        find('phone-clear-data')?.click();
        find('phone-clear-images')?.click();
        expect(told).toEqual([['shareReport'], ['clearData'], ['clearImages']]);

        jest.advanceTimersByTime(1500);
        expect(told.at(-1)).toEqual(['askApp']);
    });

    it('asks again when the user comes back to Aurora, no more once left', () => {
        say('appState', STATE);
        say('back');
        expect(told).toEqual([['askApp'], ['askApp']]);

        find('phone-clear-images')?.click();
        fixture.destroy();
        told.length = 0;
        window.dispatchEvent(
            new CustomEvent('aurora:app', {
                detail: { order: 'back', args: [] },
            })
        );
        expect(told).toEqual([]);
    });
});
