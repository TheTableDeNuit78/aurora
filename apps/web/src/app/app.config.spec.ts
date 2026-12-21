import {
    ANIMATION_MODULE_TYPE,
    ENVIRONMENT_INITIALIZER,
    RendererFactory2,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { MAT_SNACK_BAR_DEFAULT_OPTIONS } from '@angular/material/snack-bar';
import {
    initLazySnackBarDefaults,
    LAZY_SNACK_BAR_DEFAULTS,
} from '@iptvnator/services';
import { initAuroraIcons, LUCIDE_ICON_BODIES } from '@iptvnator/ui/icons';
import { firstValueFrom } from 'rxjs';

type ProviderEntry = { provide?: unknown; useValue?: unknown };

function flattenProviders(providers: readonly unknown[]): ProviderEntry[] {
    return providers.flatMap((provider) => {
        if (Array.isArray(provider)) {
            return flattenProviders(provider);
        }
        // makeEnvironmentProviders() wraps its list in ɵproviders.
        const wrapped = (provider as { ɵproviders?: unknown[] } | null)
            ?.ɵproviders;
        return wrapped
            ? flattenProviders(wrapped)
            : [provider as ProviderEntry];
    });
}

describe('appConfig', () => {
    // The @angular/animations renderer queues every DOM removal until the
    // end of the next change detection, while the router inserts a routed
    // page at once: leaving a portal for the dashboard laid out both pages
    // until the coalesced tick and scored the swap as a layout shift.
    it('keeps the default DOM renderer, so routed pages swap in one task', async () => {
        const { appConfig } = await import('./app.config');
        const tokens = flattenProviders(appConfig.providers).map(
            (provider) => provider?.provide
        );

        expect(tokens).not.toContain(RendererFactory2);
        expect(tokens).not.toContain(ANIMATION_MODULE_TYPE);
    });

    // The old Aurora's toasts stood in the window's bottom right corner.
    // Providing MAT_SNACK_BAR_DEFAULT_OPTIONS here needs a static import of
    // @angular/material/snack-bar, which put Material's snack-bar, button
    // and ripple back on the startup path (101,108 bytes, 5-R5): LazySnackBar
    // writes the defaults once its chunk is loaded, started at the injector's
    // start.
    it('opens every toast at the bottom right, without the snack-bar on the startup path', async () => {
        const { appConfig } = await import('./app.config');
        const providers = flattenProviders(appConfig.providers);

        expect(
            providers.filter(
                (provider) =>
                    provider?.provide === MAT_SNACK_BAR_DEFAULT_OPTIONS
            )
        ).toEqual([]);
        expect(
            providers.filter(
                (provider) => provider?.provide === LAZY_SNACK_BAR_DEFAULTS
            )
        ).toEqual([
            {
                provide: LAZY_SNACK_BAR_DEFAULTS,
                useValue: { horizontalPosition: 'end' },
            },
        ]);
        expect(
            providers.filter(
                (provider) =>
                    provider?.provide === ENVIRONMENT_INITIALIZER &&
                    provider.useValue === initLazySnackBarDefaults
            )
        ).toHaveLength(1);
    });

    // C82 C (Hugo, 19 Nov 2026; C85 B): the app draws lucide's icons through
    // Material's registry, filled once when the app starts.
    it("fills Material's icon registry with the lucide icons when the app starts", async () => {
        const { appConfig } = await import('./app.config');
        const initializers = flattenProviders(appConfig.providers).filter(
            (provider) =>
                provider?.provide === ENVIRONMENT_INITIALIZER &&
                provider.useValue === initAuroraIcons
        );
        expect(initializers).toHaveLength(1);

        TestBed.runInInjectionContext(initializers[0].useValue as () => void);
        const svg = await firstValueFrom(
            TestBed.inject(MatIconRegistry).getNamedSvgIcon('close')
        );
        const lucideX = document.createElement('div');
        lucideX.innerHTML = `<svg>${LUCIDE_ICON_BODIES.x}</svg>`;
        expect(svg.innerHTML).toBe(
            (lucideX.firstElementChild as Element).innerHTML
        );
    });
});
