import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Subject } from 'rxjs';
import { FrenchOnlySwitchService } from './french-only-switch';
import {
    FrenchOnlyPhoneSwitch,
    type PhoneSwitchShown,
} from './french-only-switch-phone';
import { SettingsComponent } from './settings.component';
import {
    configureSettingsComponentTestBed,
    createEpgBridgeStub,
    DEFAULT_SETTINGS,
    MatSnackBarStub,
    MockSettingsStore,
} from './test-stubs/settings-test-harness.stub';
import { SettingsStore } from '../services/settings-store.service';

/**
 * 3R-FR-SEUL-TELEPHONE-F5 (Hugo, 8 Dec 2026 at 22:29: « fait le mtn pour que
 * dufrancais »): on the phone (no Electron), saving a switch of "Show French
 * content only" has its PC show the hidden categories the option keeps. The
 * save never waits for the PC; its message comes once the PC wrote them.
 */
describe('SettingsComponent — the French-only switch on a phone', () => {
    let component: SettingsComponent;
    let fixture: ComponentFixture<SettingsComponent>;
    let snackBar: MatSnackBarStub;
    let phoneSwitch: FrenchOnlyPhoneSwitch;
    let pcSwitch: FrenchOnlySwitchService;
    let undo: Subject<void>;
    let answer: (shown: PhoneSwitchShown) => void;
    let hideAgain: jest.Mock<Promise<boolean>, []>;
    const originalElectron = window.electron;

    const shown = (count: number, pcAway = false): PhoneSwitchShown => ({
        count,
        pcAway,
        hideAgain,
    });
    const flush = () => new Promise((resolve) => setTimeout(resolve));

    beforeEach(waitForAsync(() => {
        configureSettingsComponentTestBed(createEpgBridgeStub());
    }));

    beforeEach(() => {
        window.electron = undefined as unknown as typeof window.electron;
        fixture = TestBed.createComponent(SettingsComponent);
        snackBar = TestBed.inject(MatSnackBar) as unknown as MatSnackBarStub;
        // The store keeps what is saved, so the next save compares to it.
        const settingsStore = TestBed.inject(
            SettingsStore
        ) as unknown as MockSettingsStore;
        settingsStore.updateSettings.mockImplementation(
            async (settings: Partial<typeof DEFAULT_SETTINGS>) =>
                settingsStore._setSettings(settings)
        );
        undo = new Subject<void>();
        snackBar.open.mockReturnValue({ onAction: () => undo });
        hideAgain = jest.fn<Promise<boolean>, []>().mockResolvedValue(true);
        phoneSwitch = TestBed.inject(FrenchOnlyPhoneSwitch);
        jest.spyOn(phoneSwitch, 'show').mockImplementation(
            () =>
                new Promise<PhoneSwitchShown>((resolve) => {
                    answer = resolve;
                })
        );
        pcSwitch = TestBed.inject(FrenchOnlySwitchService);
        jest.spyOn(pcSwitch, 'show');
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    async function saveFrenchOnly(value: boolean): Promise<void> {
        component.settingsForm.get('showFrenchContentOnly')?.setValue(value);
        component.settingsForm.markAsDirty();
        await component.form.save(() => void component.applyChangedSettings());
        await flush();
    }

    it('the save confirms at once, the PC answers later: then how many, with « Annuler »', async () => {
        await saveFrenchOnly(false);

        expect(phoneSwitch.show).toHaveBeenCalledWith(false);
        // The PC has not answered: the save is done and says so.
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.SETTINGS_SAVED',
            undefined,
            expect.anything()
        );
        answer(shown(3));
        await flush();

        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_MANY',
            'SETTINGS.FRENCH_SWITCH_UNDO',
            expect.objectContaining({ duration: 8000 })
        );
        // The PC's own switch never runs on a phone.
        expect(pcSwitch.show).not.toHaveBeenCalled();
    });

    it('ticked: asks for what French-only keeps; one: says it in the singular', async () => {
        await saveFrenchOnly(false);
        answer(shown(0));
        await saveFrenchOnly(true);
        answer(shown(1));
        await flush();

        expect((phoneSwitch.show as jest.Mock).mock.calls).toEqual([
            [false],
            [true],
        ]);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_ONE',
            'SETTINGS.FRENCH_SWITCH_UNDO',
            expect.objectContaining({ duration: 8000 })
        );
    });

    it('« Annuler » hides them again on the PC; nothing more said when it did', async () => {
        await saveFrenchOnly(false);
        answer(shown(2));
        await flush();
        snackBar.open.mockClear();

        undo.next();
        await flush();

        expect(hideAgain).toHaveBeenCalledTimes(1);
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('« Annuler » the PC did not write: says it cannot hide them again', async () => {
        hideAgain.mockResolvedValue(false);
        await saveFrenchOnly(false);
        answer(shown(2));
        await flush();

        undo.next();
        await flush();

        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_UNDO_FAILED',
            'CLOSE',
            expect.objectContaining({ duration: 10000 })
        );
    });

    it('the PC away: says the hidden categories stay hidden', async () => {
        await saveFrenchOnly(false);
        answer(shown(0, true));
        await flush();

        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_PC_AWAY',
            'CLOSE',
            expect.objectContaining({ duration: 10000 })
        );

        // The phone app has no PC: where to show them by hand instead (4.53).
        await saveFrenchOnly(true);
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn() };
        try {
            answer(shown(0, true));
            await flush();
        } finally {
            delete app.AuroraPhone;
        }
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_NOT_SHOWN',
            'CLOSE',
            expect.objectContaining({ duration: 10000 })
        );
    });

    it('nothing was hidden: only the save is confirmed', async () => {
        await saveFrenchOnly(false);
        snackBar.open.mockClear();
        answer(shown(0));
        await flush();

        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('a save that does not switch it asks nothing of the PC', async () => {
        component.settingsForm.get('showCaptions')?.setValue(true);
        component.settingsForm.markAsDirty();
        await component.form.save(() => void component.applyChangedSettings());
        await flush();

        expect(phoneSwitch.show).not.toHaveBeenCalled();
    });
});
