import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { EpgSourceReconciliationError } from '@iptvnator/services';
import { Subject } from 'rxjs';
import { FrenchOnlySwitchService } from './french-only-switch';
import { SettingsComponent } from './settings.component';
import {
    configureSettingsComponentTestBed,
    createElectronStub,
    createEpgBridgeStub,
    DEFAULT_SETTINGS,
    MatSnackBarStub,
    MockSettingsStore,
    stubSettingsSideEffects,
} from './test-stubs/settings-test-harness.stub';
import { SettingsStore } from '../services/settings-store.service';

const EVENT = 'aurora-content-language-changed';

/**
 * C414 A (3R-FR-SEUL-DEFAUTS-F5; Hugo, 8 Dec 2026 at 19:40: « quand je
 * decoche pour film j'ai que du fracnais et pas toutes les langues donc
 * defuats , pour serie tout sauf le francais donc defaut » ; 21:12: « si
 * j'active ou si je desactive ca montre ou se cache et je cache jamais de
 * categori »): saving a switch of "Show French content only" shows the
 * hidden categories the option now keeps, says how many, and « Annuler »
 * hides exactly them again.
 */
describe('SettingsComponent — the French-only switch', () => {
    let component: SettingsComponent;
    let fixture: ComponentFixture<SettingsComponent>;
    let snackBar: MatSnackBarStub;
    let frenchSwitch: FrenchOnlySwitchService;
    let undo: Subject<void>;
    let order: string[];
    let epgBridge: Partial<EpgRuntimeBridgeService>;
    const originalElectron = window.electron;
    const announced = () => order.push('announced');

    beforeEach(waitForAsync(() => {
        epgBridge = createEpgBridgeStub();
        configureSettingsComponentTestBed(epgBridge);
    }));

    beforeEach(() => {
        window.electron = createElectronStub();
        order = [];
        window.addEventListener(EVENT, announced);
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
        frenchSwitch = TestBed.inject(FrenchOnlySwitchService);
        component = fixture.componentInstance;
        stubSettingsSideEffects(component);
        fixture.detectChanges();
    });

    afterEach(() => {
        window.removeEventListener(EVENT, announced);
        window.electron = originalElectron;
    });

    async function saveFrenchOnly(value: boolean): Promise<void> {
        component.settingsForm.get('showFrenchContentOnly')?.setValue(value);
        component.settingsForm.markAsDirty();
        await component.form.save(() => void component.applyChangedSettings());
        // The confirmation waits for the saved language.
        await new Promise((resolve) => setTimeout(resolve));
    }

    it('unticked: shows them before the lists are read again, then offers « Annuler »', async () => {
        const show = jest
            .spyOn(frenchSwitch, 'show')
            .mockImplementation(async () => {
                order.push('switch');
                return [11, 12, 13];
            });
        await saveFrenchOnly(false);

        expect(show).toHaveBeenCalledTimes(1);
        expect(show).toHaveBeenCalledWith(false);
        expect(order).toEqual(['switch', 'announced']);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_MANY',
            'SETTINGS.FRENCH_SWITCH_UNDO',
            expect.objectContaining({ duration: 8000 })
        );
        expect(snackBar.open).not.toHaveBeenCalledWith(
            'SETTINGS.SETTINGS_SAVED',
            undefined,
            expect.anything()
        );
    });

    it('ticked again: shows what French-only keeps', async () => {
        const show = jest.spyOn(frenchSwitch, 'show').mockResolvedValue([]);
        await saveFrenchOnly(false);
        await saveFrenchOnly(true);
        expect(show.mock.calls).toEqual([[false], [true]]);
    });

    it('one category: says it in the singular', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([7]);
        await saveFrenchOnly(false);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_ONE',
            'SETTINGS.FRENCH_SWITCH_UNDO',
            expect.objectContaining({ duration: 8000 })
        );
    });

    it('« Annuler » hides exactly them again and reads the lists again', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([11, 12]);
        const hideAgain = jest
            .spyOn(frenchSwitch, 'hideAgain')
            .mockResolvedValue(true);
        await saveFrenchOnly(false);
        order = [];

        undo.next();
        await Promise.resolve();
        await Promise.resolve();

        expect(hideAgain).toHaveBeenCalledWith([11, 12]);
        expect(order).toEqual(['announced']);
    });

    it('« Annuler » refused: says so, and nothing is read again', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([11]);
        jest.spyOn(frenchSwitch, 'hideAgain').mockResolvedValue(false);
        await saveFrenchOnly(false);
        order = [];

        undo.next();
        await Promise.resolve();
        await Promise.resolve();

        expect(order).toEqual([]);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_UNDO_FAILED',
            'CLOSE',
            expect.objectContaining({ duration: 10000 })
        );
    });

    it('nothing shown: the save confirms as before', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([]);
        await saveFrenchOnly(false);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.SETTINGS_SAVED',
            undefined,
            expect.objectContaining({ duration: 2000 })
        );
    });

    it('another setting saved: no switch', async () => {
        const show = jest.spyOn(frenchSwitch, 'show').mockResolvedValue([1]);
        const captions = component.settingsForm.controls.showCaptions;
        captions.setValue(!captions.value);
        captions.markAsDirty();
        await component.form.save(() => void component.applyChangedSettings());
        expect(show).not.toHaveBeenCalled();
        expect(order).toEqual([]);
    });

    it('the switch shows its categories only once: a later save confirms as before', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([11]);
        await saveFrenchOnly(false);
        const captions = component.settingsForm.controls.showCaptions;
        captions.setValue(!captions.value);
        await component.form.save(() => void component.applyChangedSettings());
        await new Promise((resolve) => setTimeout(resolve));
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.SETTINGS_SAVED',
            undefined,
            expect.objectContaining({ duration: 2000 })
        );
    });

    it('a save that fails after its switch never confirms it on a later save', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([11]);
        const settingsStore = TestBed.inject(
            SettingsStore
        ) as unknown as MockSettingsStore;
        // Written, then the EPG cleanup fails: the save throws after the switch.
        settingsStore.updateSettings.mockImplementationOnce(
            async (settings: Partial<typeof DEFAULT_SETTINGS>) => {
                settingsStore._setSettings(settings);
                throw new EpgSourceReconciliationError();
            }
        );
        await expect(saveFrenchOnly(false)).rejects.toBeInstanceOf(
            EpgSourceReconciliationError
        );
        const captions = component.settingsForm.controls.showCaptions;
        captions.setValue(!captions.value);
        await component.form.save(() => void component.applyChangedSettings());
        await new Promise((resolve) => setTimeout(resolve));
        expect(snackBar.open).not.toHaveBeenCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_ONE',
            expect.anything(),
            expect.anything()
        );
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.SETTINGS_SAVED',
            undefined,
            expect.objectContaining({ duration: 2000 })
        );
    });

    it('says it once: asked again, there is nothing more to confirm', async () => {
        jest.spyOn(frenchSwitch, 'show').mockResolvedValue([11]);
        await saveFrenchOnly(false);
        expect(snackBar.open).toHaveBeenLastCalledWith(
            'SETTINGS.FRENCH_SWITCH_SHOWN_ONE',
            'SETTINGS.FRENCH_SWITCH_UNDO',
            expect.anything()
        );
        expect(component.form.confirmLanguageSwitch()).toBe(false);
    });

    it('a save overtaken during its switch neither confirms it nor finishes', async () => {
        let release: (ids: number[]) => void = () => undefined;
        const show = jest
            .spyOn(frenchSwitch, 'show')
            .mockResolvedValue([])
            .mockImplementationOnce(
                () =>
                    new Promise<number[]>((resolve) => {
                        release = resolve;
                    })
            );
        component.settingsForm.get('showFrenchContentOnly')?.setValue(false);
        component.settingsForm.markAsDirty();
        const firstSaved = jest.fn();
        const first = component.form.save(firstSaved);
        await new Promise((resolve) => setTimeout(resolve));
        expect(show).toHaveBeenCalledTimes(1);

        // A second save overtakes it while its switch is still running.
        const captions = component.settingsForm.controls.showCaptions;
        captions.setValue(!captions.value);
        await component.form.save(() => void component.applyChangedSettings());
        release([11]);
        await first;

        expect(firstSaved).not.toHaveBeenCalled();
        expect(component.form.confirmLanguageSwitch()).toBe(false);
        // The lists are read again all the same: the categories did show.
        expect(order).toEqual(['announced']);
    });
});
