import { normalizeAgeRatingCountry } from '@iptvnator/shared/interfaces/age-rating';
import {
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormControl, FormGroup } from '@angular/forms';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    announceContentLanguageChange,
    DEFAULT_SETTINGS,
    EpgSourceReconciliationError,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    type BarScreenKey,
    CoverSize,
    type DashboardRailKey,
    DEFAULT_APP_LANGUAGE,
    EpgViewMode,
    normalizeBarOrder,
    normalizeDashboardRailOrder,
    normalizeXtreamUpdatePeriod,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { FrenchOnlySwitchService } from './french-only-switch';
import {
    FrenchOnlyPhoneSwitch,
    type PhoneSwitchShown,
} from './french-only-switch-phone';
import { SettingsSnackbarService } from './settings-snackbar.service';
import { SettingsStore } from '../services/settings-store.service';
import { AppDateLocaleService } from '../app-date-locales';
import {
    diffSettingsValues,
    sameOrder,
    SETTINGS_RESTART_CONTROLS,
} from './settings-change-tracking';
import { SettingsLaunchValuesService } from './settings-launch-values.service';
import {
    applyEpgUrlsToFormArray,
    createEpgUrlControl,
    createSettingsForm,
    createSettingsFromFormValue,
    SettingsForm,
} from './settings-form.utils';

/**
 * « Nouveautés » (3R-NOUVEAUTES-REGLAGE, C369 1 d) beside
 * `createSettingsForm`'s controls: staged, discarded, counted and saved like
 * them (`save`). Outside that form's type, which the page and its sections
 * share: read by its name.
 */
function withXtreamUpdatePeriod(form: SettingsForm): SettingsForm {
    (form as FormGroup).addControl(
        'xtreamUpdatePeriod',
        new FormControl<XtreamUpdatePeriod>('1h', { nonNullable: true }),
        { emitEvent: false }
    );
    return form;
}

type SettingsFormPatch = Parameters<SettingsForm['patchValue']>[0];

/** The Appearance settings a trial stages (T20 R3), as last saved. */
export interface SettingsLook {
    coverSize: CoverSize;
    showCoverTitles: boolean;
}

function lookOf(
    snapshot: ReturnType<SettingsForm['getRawValue']>
): SettingsLook {
    return {
        coverSize: snapshot.coverSize ?? 'medium',
        showCoverTitles: snapshot.showCoverTitles !== false,
    };
}

export class SettingsRuntimeUpdateError extends Error {
    constructor(readonly cause: unknown) {
        super('SETTINGS.SETTINGS_RUNTIME_UPDATE_FAILED');
    }
}

/**
 * Owns the settings form: creation, hydration from the store, the small
 * mutations the section components trigger, and persisting on submit.
 */
@Injectable()
export class SettingsFormFacade {
    private readonly dateLocales = inject(AppDateLocaleService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly formBuilder = inject(FormBuilder);
    private readonly frenchSwitch = inject(FrenchOnlySwitchService);
    private readonly phoneSwitch = inject(FrenchOnlyPhoneSwitch);
    private readonly launchValues = inject(SettingsLaunchValuesService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsSnackbar = inject(SettingsSnackbarService);
    private readonly settingsStore = inject(SettingsStore);
    /** What the last save's French-only switch showed (C414 A). */
    private shownBySwitch: number[] = [];

    /** XMLTV sources: the source list, its actions and the Xtream preference. */
    readonly supportsEpg =
        this.epgBridge.supportsImport && this.epgBridge.supportsDataManagement;

    /**
     * The EPG page's display settings (view mode, offset). They shape every
     * guide on screen, so they show wherever one exists: XMLTV, or a
     * portal's own guide (the browser PWA).
     */
    readonly supportsEpgDisplay =
        this.supportsEpg ||
        this.runtime.supportsEpg ||
        this.runtime.supportsProviderEpg;

    /** Settings form object */
    readonly form = withXtreamUpdatePeriod(
        createSettingsForm(
            this.formBuilder,
            this.supportsEpg,
            this.supportsEpgDisplay
        )
    );

    /**
     * Form array with epg sources — absent without XMLTV sources (the
     * browser PWA)
     */
    readonly epgUrl = this.form.get('epgUrl') as FormArray;

    /**
     * Dotted paths of the staged values that differ from the saved ones.
     * Drives the save bar's change count and the dirty marks in the nav;
     * the form's own `dirty` flag stays what the save/leave guards read.
     */
    readonly changedPaths = signal<readonly string[]>([]);

    /** Controls whose saved value differs from what the running app uses. */
    readonly restartPendingControls = signal<readonly string[]>([]);

    /**
     * Dotted paths of the staged values that differ from their default: the
     * settings summary's « N changés » (mock-up `reglages.html`, frame 1).
     */
    readonly defaultChangedPaths = signal<readonly string[]>([]);

    private savedSnapshot = this.form.getRawValue();
    private saveRevision = 0;
    /**
     * Something is left to save though no value differs: a save under way or
     * failed (the store may hold its values), or a source removed with its
     * address (its guide may be in the library, the save cleans it).
     */
    private saveOwed = false;

    /**
     * The look as last saved — what Discard brings back, so what the
     * Appearance trial names (« Revenir à Moyenne »). Read from the snapshot
     * `changedPaths` compares, never from the store.
     */
    readonly savedLook = signal<SettingsLook>(lookOf(this.savedSnapshot));

    /**
     * The defaults as this form holds them: a second form, built with the
     * same capabilities, filled the way `hydrateFromStore` fills this one —
     * so both sides have the same controls (no EPG sources in the browser)
     * and the same normalized values.
     */
    private readonly defaultsSnapshot = this.snapshotOfDefaults();

    constructor() {
        this.form.valueChanges
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.refreshChangedPaths();
                this.settleWhenPutBack();
            });
        effect(() => {
            const key = this.settingsStore.savedTmdbApiKey();
            if (key !== undefined) untracked(() => this.syncSavedTmdbKey(key));
        });
    }

    /** Trimmed, non-empty EPG source URLs currently in the form */
    get epgUrls(): string[] {
        return ((this.epgUrl?.value as string[] | undefined) ?? [])
            .map((url) => url?.trim())
            .filter((url): url is string => Boolean(url));
    }

    /** Waits for the persisted settings to be available */
    async loadSettings(): Promise<void> {
        await this.settingsStore.loadSettings();

        if (this.settingsStore.storageFailure() === 'load') {
            // The form is about to show defaults that are not the user's saved
            // values — say so instead of letting them look genuine.
            this.settingsSnackbar.storageFailure('load');
        }
    }

    /**
     * Sets saved settings from the indexed db store
     */
    hydrateFromStore(): void {
        const currentSettings = this.settingsStore.getSettings();
        this.form.patchValue({
            ...currentSettings,
            ageRatingCountry: normalizeAgeRatingCountry(
                currentSettings.ageRatingCountry
            ),
            barOrder: normalizeBarOrder(currentSettings.barOrder),
            dashboardRailOrder: normalizeDashboardRailOrder(
                currentSettings.dashboardRailOrder
            ),
        });
        this.syncDashboardControlsEnabledState(
            currentSettings.showDashboard ?? true
        );

        if (this.supportsEpg && currentSettings.epgUrl) {
            this.epgUrl.clear();
            this.setEpgUrls(currentSettings.epgUrl);
        }
        this.takeSavedSnapshot();
        // The app launched with the stored values; recorded once per app run,
        // not per settings visit, so a later visit compares against launch.
        this.launchValues.captureOnce(
            (control) => this.form.get(control)?.value
        );
        this.refreshRestartPending();
    }

    bindDashboardControlsEnabledState(): void {
        this.form
            .get('showDashboard')
            ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((showDashboard) =>
                this.syncDashboardControlsEnabledState(showDashboard ?? true)
            );
    }

    /**
     * Staged like every other control — the write happens on Save. These two
     * used to persist eagerly, which made Discard a lie: `hydrateFromStore()`
     * would faithfully reload the just-persisted edit and the unsaved bar
     * disappeared without anything being reverted.
     */
    selectCoverSize(coverSize: CoverSize): void {
        if (this.form.value.coverSize === coverSize) {
            return;
        }

        this.patchAndMarkDirty({ coverSize }, 'coverSize');
    }

    /**
     * The top bar's order (idea 4, 4-20), staged like the others: the bar
     * follows at Save, Discard puts the saved one back.
     */
    selectBarOrder(order: readonly BarScreenKey[]): void {
        const barOrder = normalizeBarOrder(order);
        if (!sameOrder(barOrder, normalizeBarOrder(this.form.value.barOrder)))
            this.patchAndMarkDirty({ barOrder }, 'barOrder');
    }

    /** The order of Home's rails (idea 195), staged the same way. */
    selectDashboardRailOrder(order: readonly DashboardRailKey[]): void {
        const dashboardRailOrder = normalizeDashboardRailOrder(order);
        const staged = normalizeDashboardRailOrder(
            this.form.value.dashboardRailOrder
        );
        if (sameOrder(dashboardRailOrder, staged)) {
            return;
        }

        this.patchAndMarkDirty({ dashboardRailOrder }, 'dashboardRailOrder');
    }

    selectEpgViewMode(epgViewMode: EpgViewMode): void {
        if (this.form.value.epgViewMode === epgViewMode) {
            return;
        }

        this.patchAndMarkDirty({ epgViewMode }, 'epgViewMode');
    }

    /**
     * Sets the epg urls to the form array
     * @param epgUrls urls of the EPG sources
     */
    setEpgUrls(epgUrls: string[] | string): void {
        applyEpgUrlsToFormArray(this.epgUrl, epgUrls);
    }

    /**
     * Initializes new entry in form array for EPG URL
     */
    addEpgSource(): void {
        this.epgUrl.insert(this.epgUrl.length, createEpgUrlControl());
    }

    /**
     * Removes entry from form array for EPG URL
     * @param index index of the item to remove
     */
    removeEpgSource(index: number): void {
        if (this.epgUrl.at(index)?.value) this.saveOwed = true;
        this.epgUrl.markAsDirty();
        this.form.markAsDirty();
        this.epgUrl.removeAt(index);
    }

    /**
     * Persists the form to the settings store and mirrors the result to the
     * desktop backend.
     * @param onSaved runs after persistence and the desktop backend update
     * succeed, so runtime failures keep the form available for retry.
     */
    async save(onSaved: () => void): Promise<void> {
        const saveRevision = ++this.saveRevision;
        this.saveOwed = true;
        // A save that threw after its switch never confirms it later.
        this.shownBySwitch = [];
        const submittedSnapshot = this.form.getRawValue();
        const settings = {
            ...createSettingsFromFormValue(
                this.form,
                this.settingsStore.getSettings()
            ),
            xtreamUpdatePeriod: normalizeXtreamUpdatePeriod(
                this.form.get('xtreamUpdatePeriod')?.value
            ),
        };
        const frenchOnlyChanged =
            (settings.showFrenchContentOnly !== false) !==
            (this.settingsStore.getSettings().showFrenchContentOnly !== false);
        if (
            settings.tmdb?.apiKey ===
            (this.savedSnapshot.tmdb.apiKey?.trim() ?? '')
        )
            delete settings.tmdb.apiKey;
        let cleanupError: EpgSourceReconciliationError | undefined;
        try {
            await this.settingsStore.updateSettings(settings, {
                retryEpgCleanup: this.epgUrl?.dirty ?? false,
            });
        } catch (error) {
            if (saveRevision !== this.saveRevision) return;
            if (!(error instanceof EpgSourceReconciliationError)) throw error;
            // This error follows a successful settings write. Mirror the
            // committed values, but retain the dirty form for cleanup retry.
            cleanupError = error;
        }
        if (saveRevision !== this.saveRevision) return;
        if (window.electron) {
            try {
                await window.electron.updateSettings({
                    ...settings,
                    tmdb: this.settingsStore.getSettings().tmdb,
                });
            } catch (error) {
                if (saveRevision !== this.saveRevision) return;
                throw new SettingsRuntimeUpdateError(error);
            }
            if (saveRevision !== this.saveRevision) return;
            // The database worker filters from now on: lists read before are
            // read again (Hugo, 17 Nov 2026: « Français seul »). First, the
            // hidden categories the option now keeps show again (C414 A).
            if (frenchOnlyChanged) {
                const shown = await this.frenchSwitch.show(
                    settings.showFrenchContentOnly !== false
                );
                if (saveRevision === this.saveRevision) {
                    this.shownBySwitch = shown;
                }
                announceContentLanguageChange();
                if (saveRevision !== this.saveRevision) return;
            }
        } else if (frenchOnlyChanged) {
            // A phone its PC feeds (3R-FR-SEUL-TELEPHONE-F5): the PC shows
            // them, which takes seconds; the save never waits for it.
            void this.phoneSwitch
                .show(settings.showFrenchContentOnly !== false)
                .then((shown) => this.confirmPhoneSwitch(shown));
        }
        if (cleanupError) throw cleanupError;
        this.takeSavedSnapshot(submittedSnapshot);
        const savedTmdbKey = this.settingsStore.savedTmdbApiKey();
        if (savedTmdbKey !== undefined) this.syncSavedTmdbKey(savedTmdbKey);
        onSaved();
        this.refreshRestartPending();
    }

    /**
     * The save's confirmation, when its French-only switch showed hidden
     * categories (C414 A): how many, with « Annuler ». Once; false when
     * there was none, and the usual confirmation follows.
     */
    confirmLanguageSwitch(): boolean {
        const shown = this.shownBySwitch;
        this.shownBySwitch = [];
        if (shown.length === 0) return false;
        this.settingsSnackbar.languageSwitchShown(
            shown.length,
            () => void this.undoLanguageSwitch(shown)
        );
        return true;
    }

    /** « Annuler »: hides them again, then the lists are read again. */
    private async undoLanguageSwitch(ids: readonly number[]): Promise<void> {
        if (await this.frenchSwitch.hideAgain(ids)) {
            announceContentLanguageChange();
        } else {
            this.settingsSnackbar.languageSwitchUndoFailed();
        }
    }

    /** The phone's switch, once its PC answered: what it showed, or why not. */
    private confirmPhoneSwitch(shown: PhoneSwitchShown): void {
        if (shown.count > 0) {
            this.settingsSnackbar.languageSwitchShown(shown.count, () => {
                void shown.hideAgain().then((hidden) => {
                    if (!hidden)
                        this.settingsSnackbar.languageSwitchUndoFailed();
                });
            });
        } else if (shown.pcAway) {
            this.settingsSnackbar.languageSwitchPcAway();
        }
    }

    /** Later: the reminder stays away until one of those settings changes. */
    dismissRestartNotice(): void {
        const saved = (this.savedSnapshot ?? {}) as Record<string, unknown>;
        for (const control of this.restartPendingControls()) {
            this.launchValues.dismiss(control, saved[control]);
        }
        this.restartPendingControls.set([]);
    }

    /** A key saved in another tab: the open form takes it, unless it is being edited. */
    private syncSavedTmdbKey(apiKey: string): void {
        const control = this.form.controls.tmdb.controls.apiKey;
        const hasDraft = control.value !== this.savedSnapshot.tmdb.apiKey;
        this.savedSnapshot = {
            ...this.savedSnapshot,
            tmdb: { ...this.savedSnapshot.tmdb, apiKey },
        };
        if (!hasDraft) control.setValue(apiKey);
        else this.refreshChangedPaths();
    }

    /**
     * Applies saved values while keeping edits made during Save available.
     * @returns resolves once the saved language is active
     */
    applySavedSettings(): Promise<void> {
        if (this.changedPaths().length) this.form.markAsDirty();
        else this.form.markAsPristine();
        // The switch re-renders every date with the new locale; its data is
        // a lazy chunk that must be registered first, and a newer choice
        // must win over an older one whose data arrives later.
        return this.dateLocales.use(
            this.savedSnapshot.language ?? DEFAULT_APP_LANGUAGE
        );
    }

    /**
     * Restart controls whose SAVED value the running app does not use yet.
     * Compares the last saved snapshot, never the draft form: a staged but
     * unsaved edit must not raise or clear the reminder. Called from an
     * effect (the engine probe), so the current list is read untracked and
     * only a changed list is written: a fresh array on every run would
     * re-trigger that effect for ever.
     */
    private refreshRestartPending(): void {
        const running = this.launchValues.get();
        const saved = (this.savedSnapshot ?? {}) as Record<string, unknown>;
        const pending = Object.keys(SETTINGS_RESTART_CONTROLS).filter(
            (control) =>
                control in running &&
                saved[control] !== running[control] &&
                !this.launchValues.isDismissed(control, saved[control])
        );
        const current = untracked(this.restartPendingControls);
        if (
            current.length !== pending.length ||
            current.some((control, index) => control !== pending[index])
        ) {
            this.restartPendingControls.set(pending);
        }
    }

    private takeSavedSnapshot(snapshot = this.form.getRawValue()): void {
        this.savedSnapshot = snapshot;
        this.saveOwed = false;
        this.savedLook.set(lookOf(snapshot));
        this.refreshChangedPaths();
    }

    private refreshChangedPaths(): void {
        const staged = this.form.getRawValue();
        this.changedPaths.set(diffSettingsValues(staged, this.savedSnapshot));
        this.defaultChangedPaths.set(
            diffSettingsValues(staged, this.defaultsSnapshot)
        );
    }

    /**
     * Every value back as saved: nothing is left to save, so the save bar and
     * the question asked on leaving go. An edit marks the form before it
     * changes a value, else its mark would come back after this.
     */
    private settleWhenPutBack(): void {
        if (
            this.form.dirty &&
            !this.saveOwed &&
            this.changedPaths().length === 0
        ) {
            this.form.markAsPristine();
        }
    }

    private snapshotOfDefaults(): ReturnType<SettingsForm['getRawValue']> {
        const defaults = withXtreamUpdatePeriod(
            createSettingsForm(
                this.formBuilder,
                this.supportsEpg,
                this.supportsEpgDisplay
            )
        );
        defaults.patchValue({
            ...DEFAULT_SETTINGS,
            ageRatingCountry: normalizeAgeRatingCountry(
                DEFAULT_SETTINGS.ageRatingCountry
            ),
        });
        return defaults.getRawValue();
    }

    private patchAndMarkDirty(
        value: SettingsFormPatch,
        controlName: string
    ): void {
        this.form.get(controlName)?.markAsDirty();
        this.form.markAsDirty();
        this.form.patchValue(value);
    }

    private syncDashboardControlsEnabledState(showDashboard: boolean): void {
        const dashboardRails = this.form.get('dashboardRails');
        if (!dashboardRails) {
            return;
        }

        if (showDashboard) {
            dashboardRails.enable({ emitEvent: false });
        } else {
            dashboardRails.disable({ emitEvent: false });
        }
    }
}
