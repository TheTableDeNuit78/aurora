import { createStalkerRoutes } from './stalker-feature.routes';

describe('createStalkerRoutes', () => {
    const children = () => createStalkerRoutes()[0].children ?? [];

    it('sends a remembered radio address to the live TV — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28: « pour la radio,
        // ouais, si tu peux tout enlever »). An old bookmark or restored
        // workspace URL ending in /radio must not land on an empty page.
        const radio = children().find((route) => route.path === 'radio');

        expect(radio).toEqual({
            path: 'radio',
            redirectTo: 'itv',
            pathMatch: 'full',
        });
    });

    it('opens the live layout only from the itv section', () => {
        const withComponent = children().filter(
            (route) => route.loadComponent !== undefined
        );

        expect(withComponent.map((route) => route.path)).not.toContain('radio');
        expect(withComponent.map((route) => route.path)).toContain('itv');
    });
});
