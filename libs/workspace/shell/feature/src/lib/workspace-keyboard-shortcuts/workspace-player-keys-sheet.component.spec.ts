import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { PlayerKeyBindings } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { WorkspacePlayerKeysSheetComponent } from './workspace-player-keys-sheet.component';

const T = 'WORKSPACE.SHORTCUTS.SHEET.';

describe('WorkspacePlayerKeysSheetComponent (« Tes touches »)', () => {
    let fixture: ComponentFixture<WorkspacePlayerKeysSheetComponent>;
    let stored: ReturnType<typeof signal<PlayerKeyBindings>>;
    let updateSettings: jest.Mock;
    let close: jest.Mock;
    let reachedDocument: jest.Mock;

    function setUp(initial: PlayerKeyBindings = {}): void {
        stored = signal<PlayerKeyBindings>(initial);
        updateSettings = jest.fn(
            async (patch: { playerKeyBindings: PlayerKeyBindings }) =>
                stored.set(patch.playerKeyBindings)
        );
        close = jest.fn();
        TestBed.configureTestingModule({
            imports: [WorkspacePlayerKeysSheetComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { playerKeyBindings: stored, updateSettings },
                },
                { provide: MatDialogRef, useValue: { close } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key}${JSON.stringify(params)}` : key,
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(WorkspacePlayerKeysSheetComponent);
        fixture.detectChanges();
    }

    beforeEach(() => {
        reachedDocument = jest.fn();
        document.addEventListener('keydown', reachedDocument);
    });

    afterEach(() => {
        document.removeEventListener('keydown', reachedDocument);
        fixture?.destroy();
        TestBed.resetTestingModule();
    });

    const el = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
    const text = (testId: string): string =>
        el(testId)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const keysOf = (rowId: string): string[] =>
        Array.from(
            el(`player-keys-sheet-row-${rowId}`)?.querySelectorAll('kbd') ?? [],
            (kbd) => kbd.textContent?.trim() ?? ''
        );
    const click = (testId: string): void => {
        el(testId)?.click();
        fixture.detectChanges();
    };
    const press = (key: string, init: KeyboardEventInit = {}): boolean => {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        });
        document.body.dispatchEvent(event);
        fixture.detectChanges();
        return event.defaultPrevented;
    };

    it('lists the five player shortcuts with their keys, in the order of the help', () => {
        setUp();

        const rows = Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-test-id^="player-keys-sheet-row-"]'
            ) as NodeListOf<HTMLElement>,
            (row) => row.dataset['testId']
        );
        expect(rows).toEqual([
            'player-keys-sheet-row-play-pause',
            'player-keys-sheet-row-toggle-fullscreen',
            'player-keys-sheet-row-seek',
            'player-keys-sheet-row-adjust-volume',
            'player-keys-sheet-row-mute-audio',
        ]);
        expect(keysOf('play-pause')).toEqual([
            'WORKSPACE.SHORTCUTS.KEY_NAMES.SPACE',
            'K',
        ]);
        expect(keysOf('seek')).toEqual(['←', '→']);
        expect(keysOf('adjust-volume')).toEqual(['↑', '↓']);
        expect(keysOf('mute-audio')).toEqual(['M']);
        expect(text('player-keys-sheet-summary')).toBe(
            `${T}SUMMARY{"count":5}`
        );
        expect(el('player-keys-sheet-changed')).toBeNull();
        expect(
            (el('player-keys-sheet-reset') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('takes the next key for a shortcut, saves it at once and marks it changed', () => {
        setUp();

        click('player-keys-sheet-change-mute-audio');
        expect(text('player-keys-sheet-wait')).toBe(`${T}PRESS_A_KEY`);
        expect(text('player-keys-sheet-change-mute-audio')).toBe(`${T}CANCEL`);

        expect(press('n')).toBe(true);
        expect(reachedDocument).not.toHaveBeenCalled();
        expect(updateSettings).toHaveBeenCalledWith({
            playerKeyBindings: { 'mute-audio': 'N' },
        });
        expect(el('player-keys-sheet-wait')).toBeNull();
        expect(keysOf('mute-audio')).toEqual(['N']);
        expect(text('player-keys-sheet-row-mute-audio')).toContain(
            `${T}CHANGED`
        );
        expect(text('player-keys-sheet-summary')).toBe(
            `${T}SUMMARY{"count":5} · ${T}CHANGED_ONE{"count":1}`
        );
    });

    it('asks for both keys of a pair, one after the other', () => {
        setUp();

        click('player-keys-sheet-change-seek');
        expect(text('player-keys-sheet-wait')).toBe(`${T}STEP.SEEK_BACK`);
        press('j');
        expect(text('player-keys-sheet-wait')).toBe(`${T}STEP.SEEK_FORWARD`);
        press('l');

        expect(el('player-keys-sheet-wait')).toBeNull();
        expect(keysOf('seek')).toEqual(['J', 'L']);
        expect(stored()).toEqual({ 'seek-back': 'J', 'seek-forward': 'L' });
        expect(text('player-keys-sheet-summary')).toContain(
            `${T}CHANGED_ONE{"count":1}`
        );
    });

    it('refuses a key with Ctrl, Alt or Cmd and the keys the app keeps, and Escape cancels', () => {
        setUp();

        click('player-keys-sheet-change-mute-audio');
        press('b', { ctrlKey: true });
        expect(text('player-keys-sheet-wait')).toBe(`${T}REFUSED_MODIFIER`);
        press('?');
        expect(text('player-keys-sheet-wait')).toBe(`${T}REFUSED_RESERVED`);
        expect(press('Escape')).toBe(true);

        expect(reachedDocument).not.toHaveBeenCalled();
        expect(el('player-keys-sheet-wait')).toBeNull();
        expect(close).not.toHaveBeenCalled();
        expect(updateSettings).not.toHaveBeenCalled();
        expect(keysOf('mute-audio')).toEqual(['M']);
    });

    it('says when a key is taken, and swaps both on « Échanger les deux »', () => {
        setUp();

        click('player-keys-sheet-change-toggle-fullscreen');
        press('m');

        expect(text('player-keys-sheet-conflict')).toContain(
            `${T}CONFLICT_TITLE{"key":"M","action":"${T}ROWS.MUTE_AUDIO"}`
        );
        expect(text('player-keys-sheet-keep')).toBe(`${T}KEEP{"key":"F"}`);
        expect(text('player-keys-sheet-wait')).toContain(`${T}PRESSED`);
        expect(updateSettings).not.toHaveBeenCalled();

        click('player-keys-sheet-swap');

        expect(el('player-keys-sheet-conflict')).toBeNull();
        expect(stored()).toEqual({
            'toggle-fullscreen': 'M',
            'mute-audio': 'F',
        });
        expect(keysOf('toggle-fullscreen')).toEqual(['M']);
        expect(keysOf('mute-audio')).toEqual(['F']);
        expect(text('player-keys-sheet-summary')).toContain(
            `${T}CHANGED_OTHER{"count":2}`
        );
    });

    it('keeps the old key on « Garder », or on Escape while it asks', () => {
        setUp();

        click('player-keys-sheet-change-toggle-fullscreen');
        press('m');
        click('player-keys-sheet-keep');
        expect(el('player-keys-sheet-conflict')).toBeNull();
        expect(el('player-keys-sheet-wait')).toBeNull();

        click('player-keys-sheet-change-toggle-fullscreen');
        press('m');
        expect(press('Escape')).toBe(true);
        expect(el('player-keys-sheet-conflict')).toBeNull();

        expect(close).not.toHaveBeenCalled();
        expect(updateSettings).not.toHaveBeenCalled();
        expect(keysOf('toggle-fullscreen')).toEqual(['F']);
    });

    it('puts the original keys back in one click', () => {
        setUp({ 'mute-audio': 'N', 'seek-back': 'J' });
        expect(keysOf('mute-audio')).toEqual(['N']);
        expect(text('player-keys-sheet-summary')).toContain(
            `${T}CHANGED_OTHER{"count":2}`
        );

        click('player-keys-sheet-reset');

        expect(updateSettings).toHaveBeenCalledWith({ playerKeyBindings: {} });
        expect(keysOf('mute-audio')).toEqual(['M']);
        expect(keysOf('seek')).toEqual(['←', '→']);
        expect(
            (el('player-keys-sheet-reset') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('closes on « Terminer », and leaves keys alone while nothing waits', () => {
        setUp();

        expect(press('m')).toBe(false);
        expect(reachedDocument).toHaveBeenCalledTimes(1);

        click('player-keys-sheet-finish');
        expect(close).toHaveBeenCalledTimes(1);
    });
});
