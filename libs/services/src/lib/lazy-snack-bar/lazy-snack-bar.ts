import {
    EnvironmentInjector,
    EnvironmentProviders,
    inject,
    Injectable,
    InjectionToken,
    makeEnvironmentProviders,
    provideEnvironmentInitializer,
} from '@angular/core';
import type {
    MatSnackBar,
    MatSnackBarConfig,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';

type SnackBarModule = typeof import('@angular/material/snack-bar');

/**
 * The app's toast defaults, written on Material's root
 * `MAT_SNACK_BAR_DEFAULT_OPTIONS` once the snack-bar chunk is loaded (see
 * `provideLazySnackBarDefaults`).
 */
export const LAZY_SNACK_BAR_DEFAULTS = new InjectionToken<
    Partial<MatSnackBarConfig>
>('LAZY_SNACK_BAR_DEFAULTS');

/**
 * Resolves the root `MatSnackBar` on first use. `@angular/material/snack-bar`
 * statically imports Material's button, the icon button chunk and the CDK
 * overlay, so one static import from a service created with the app puts
 * all of them on the initial path although a toast shows only after an
 * event. Services and components that exist at startup open their toasts
 * through this helper; a component in a lazy chunk can inject `MatSnackBar`
 * directly.
 */
@Injectable({ providedIn: 'root' })
export class LazySnackBar {
    private readonly injector = inject(EnvironmentInjector);
    private readonly defaults = inject(LAZY_SNACK_BAR_DEFAULTS, {
        optional: true,
    });
    private module: Promise<SnackBarModule> | null = null;
    private snackBar: Promise<MatSnackBar> | null = null;

    /** The dynamic import; a field so specs can substitute it. */
    loadSnackBarModule: () => Promise<SnackBarModule> = () =>
        import('@angular/material/snack-bar');

    /**
     * Loads the snack-bar chunk once and writes the app's defaults on
     * Material's root options. `MatSnackBar` keeps that very object and
     * spreads it into each toast's config when the toast opens, so every
     * `MatSnackBar` of the app, a lazy chunk's included, opens with them.
     */
    loadModule(): Promise<SnackBarModule> {
        this.module ??= this.loadSnackBarModule().then((module) => {
            if (this.defaults) {
                Object.assign(
                    this.injector.get(module.MAT_SNACK_BAR_DEFAULT_OPTIONS),
                    this.defaults
                );
            }
            return module;
        });
        // A failed chunk load must not poison later attempts.
        this.module.catch(() => (this.module = null));
        return this.module;
    }

    resolve(): Promise<MatSnackBar> {
        this.snackBar ??= this.loadModule().then((module) =>
            this.injector.get(module.MatSnackBar)
        );
        // A failed chunk load must not poison later attempts.
        this.snackBar.catch(() => (this.snackBar = null));
        return this.snackBar;
    }

    /**
     * Opens a text snack-bar with `MatSnackBar.open`'s arguments once the
     * chunk is loaded. The promise settles with the snack-bar's ref, or with
     * `null` after a failed chunk load, which is logged; the message is not,
     * as it can carry a playlist URL.
     */
    async open(
        message: string,
        action?: string,
        config?: MatSnackBarConfig
    ): Promise<MatSnackBarRef<TextOnlySnackBar> | null> {
        let snackBar: MatSnackBar;
        try {
            snackBar = await this.resolve();
        } catch (error) {
            console.error('Could not open the snack-bar:', error);
            return null;
        }
        return snackBar.open(message, action, config);
    }
}

/** Starts the snack-bar chunk's load, so its defaults are written early. */
export function initLazySnackBarDefaults(): void {
    inject(LazySnackBar)
        .loadModule()
        .catch(() => undefined);
}

/**
 * The app's toast defaults without `@angular/material/snack-bar` on the
 * startup path: providing `MAT_SNACK_BAR_DEFAULT_OPTIONS` itself needs a
 * static import of the snack-bar module, which brings Material's button,
 * ripple and the CDK a11y chunks back to the initial bundle (101,108 bytes
 * measured on 27 Nov 2026). The chunk's load starts when the injector does,
 * without holding the bootstrap; a lazy chunk that injects `MatSnackBar`
 * loads after it, and `LazySnackBar` waits for it before opening.
 */
export function provideLazySnackBarDefaults(
    defaults: Partial<MatSnackBarConfig>
): EnvironmentProviders {
    return makeEnvironmentProviders([
        { provide: LAZY_SNACK_BAR_DEFAULTS, useValue: defaults },
        provideEnvironmentInitializer(initLazySnackBarDefaults),
    ]);
}
