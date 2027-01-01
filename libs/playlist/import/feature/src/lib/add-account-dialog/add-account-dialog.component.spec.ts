import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import {
    M3uPlaylistsShownService,
    StalkerPortalsShownService,
} from '@iptvnator/m3u-state';
import { WelcomeAccountComponent } from '@iptvnator/playlist/shared/ui';
import { DataService, SettingsStore } from '@iptvnator/services';
import { AddAccountDialogComponent } from './add-account-dialog.component';

// Hugo, 19 Dec 2026 at 01:17: « Et ajouter un compte? Pourquoi il faut le
// refaire? On n'avait pas créé un écran, nous? » — the box carries the
// welcome, never IPTVnator's six tiles.
describe('AddAccountDialogComponent', () => {
    let fixture: ComponentFixture<AddAccountDialogComponent>;
    const close = jest.fn();

    const element = () => fixture.nativeElement as HTMLElement;
    const welcome = () =>
        fixture.debugElement.query(By.directive(WelcomeAccountComponent))
            .componentInstance as WelcomeAccountComponent;

    beforeEach(() => {
        close.mockReset();
        TestBed.configureTestingModule({
            imports: [AddAccountDialogComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MatDialogRef, useValue: { close } },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                // « Portails Stalker » (C546 D): its link drawn here.
                {
                    provide: StalkerPortalsShownService,
                    useValue: { shown: signal(true) },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: signal(true) },
                },
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest.fn(),
                        probePlaylistUrl: jest.fn(),
                        fetchPlaylistDefinition: jest.fn(),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(true),
                        updateSettings: jest.fn(),
                        getSettings: () => ({}),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(AddAccountDialogComponent);
        fixture.detectChanges();
    });

    it('carries our own welcome under one title, the box’s', () => {
        expect(
            element().querySelector('[data-test-id="welcome-server"]')
        ).not.toBeNull();
        const titles = Array.from(element().querySelectorAll('h1, h2, h3'));
        expect(titles.map((title) => title.textContent?.trim())).toEqual([
            'WORKSPACE.SOURCES.ACCOUNT.ADD',
        ]);
    });

    it('closes with nothing more to open once the account is sent', () => {
        welcome().accountAdded.emit();
        expect(close).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledWith(undefined);
    });

    it('hands a Stalker portal or a file over to the caller', () => {
        element()
            .querySelector<HTMLElement>('[data-test-id="welcome-stalker"]')
            ?.click();
        expect(close).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledWith('stalker');
    });
});
