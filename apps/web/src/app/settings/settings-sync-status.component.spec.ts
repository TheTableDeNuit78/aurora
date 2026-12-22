import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    SettingsSyncStatusComponent,
    formatSyncMoment,
    formatSyncTime,
    syncStateTone,
} from './settings-sync-status.component';

// One list for the dot of every sync state (C474 A).
describe('the tone of a sync state', () => {
    it.each([
        ['connected', 'success'],
        ['ready', 'success'],
        ['running', 'success'],
        ['offline', 'error'],
        ['locked', 'error'],
        ['conflict', 'error'],
        ['incompatible', 'error'],
        ['error', 'error'],
        ['connecting', null],
        ['local', null],
        ['stopped', null],
    ])('%s is %s', (state, tone) => {
        expect(syncStateTone(state)).toBe(tone);
    });
});

// The phone's box (reglages.html:170, « à jour à 03:20 », C474 A): the time
// alone the same day, the day as well before it.
describe('the last sync in the phone’s box', () => {
    const now = new Date(2026, 11, 10, 9, 45).getTime();
    const at = (...parts: [number, number, number, number, number]) =>
        new Date(...parts).getTime();

    it('says its time alone the same day', () => {
        expect(formatSyncMoment(at(2026, 11, 10, 3, 20), 'fr', now)).toEqual({
            key: 'SOURCE_SYNC.PHONE_UP_TO_DATE',
            time: '03:20',
        });
        expect(formatSyncMoment(at(2026, 11, 10, 0, 0), 'fr', now).key).toBe(
            'SOURCE_SYNC.PHONE_UP_TO_DATE'
        );
    });

    it('says its day as well on any other day', () => {
        for (const other of [
            at(2026, 11, 9, 23, 59), // the day before
            at(2026, 10, 10, 3, 20), // the same day of another month
            at(2025, 11, 10, 3, 20), // the same day of another year
        ]) {
            expect(formatSyncMoment(other, 'fr', now)).toEqual({
                key: 'SOURCE_SYNC.PHONE_UP_TO_DATE_DAY',
                time: formatSyncTime(other, 'fr'),
            });
        }
        expect(formatSyncTime(at(2026, 11, 9, 23, 59), 'fr')).toMatch(
            /9 déc\. 2026.*23:59/
        );
    });

    it('reads the clock when no time is given', () => {
        expect(formatSyncMoment(Date.now(), 'fr').key).toBe(
            'SOURCE_SYNC.PHONE_UP_TO_DATE'
        );
    });
});

describe('the dot of a sync state', () => {
    afterEach(() => TestBed.resetTestingModule());

    it.each([
        ['connected', 'sync-status--success'],
        ['offline', 'sync-status--error'],
        ['connecting', null],
    ])('%s: green, red or neither', async (state, tone) => {
        await TestBed.configureTestingModule({
            imports: [SettingsSyncStatusComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const fixture = TestBed.createComponent(SettingsSyncStatusComponent);
        fixture.componentRef.setInput('state', state);
        fixture.componentRef.setInput('stateKey', `SOURCE_SYNC.STATE_${state}`);
        fixture.componentRef.setInput('testId', 'status');
        fixture.detectChanges();
        const status: HTMLElement =
            fixture.nativeElement.querySelector('.sync-status');
        for (const name of ['sync-status--success', 'sync-status--error'])
            expect(status.classList.contains(name)).toBe(name === tone);
        // The colour alone says nothing to a screen reader: the words do.
        const dot = status.querySelector('.sync-status__dot');
        expect(dot?.getAttribute('aria-hidden')).toBe('true');
        expect(status.querySelector('[role="status"]')?.textContent).toContain(
            `SOURCE_SYNC.STATE_${state}`
        );
        expect(status.querySelector('time')).toBeNull();
    });
});

describe('localized synchronization status', () => {
    it('updates a readable timestamp when the UI language changes and accepts both runtime date types', async () => {
        await TestBed.configureTestingModule({
            imports: [SettingsSyncStatusComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        for (const language of ['en', 'de'])
            translate.setTranslation(language, {
                SOURCE_SYNC: {
                    PHONE_UP_TO_DATE: '{{time}}',
                    PHONE_UP_TO_DATE_DAY: '{{time}}',
                },
            });
        translate.use('en');
        const fixture = TestBed.createComponent(SettingsSyncStatusComponent);
        const time = Date.UTC(2026, 9, 31, 15, 42);
        fixture.componentRef.setInput('state', 'connected');
        fixture.componentRef.setInput(
            'stateKey',
            'SOURCE_SYNC.STATE_connected'
        );
        fixture.componentRef.setInput('testId', 'status');
        fixture.componentRef.setInput('lastSync', time);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('time').textContent
        ).toContain('Oct 31, 2026');
        translate.use('de');
        fixture.componentRef.setInput('lastSync', new Date(time));
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('time').textContent
        ).toContain('31. Okt. 2026');
        expect(fixture.nativeElement.querySelector('time').dateTime).toBe(
            new Date(time).toISOString()
        );
        fixture.componentRef.setInput('lastSync', new Date(NaN));
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('time')).toBeNull();
        TestBed.resetTestingModule();
    });
});
