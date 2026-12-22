import { Component, ElementRef, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { createLiveCatalogShowcase } from './live-catalog-showcase';

/**
 * T12 D3: the old Direct's layout — the header across the page, Films'
 * categories column under it, kept there (`fixedLead`): only the grid and
 * the column scroll (`notes/ecrans-ancien/direct.md` « Fixe / défile »).
 */
@Component({
    template: `<div #lead style="height: 190px"></div>`,
})
class HostComponent {
    readonly shown = signal(true);
    readonly tiles = signal(true);
    private readonly lead = viewChild('lead', {
        read: ElementRef<HTMLElement>,
    });
    readonly showcase = createLiveCatalogShowcase({
        shown: this.shown,
        tiles: this.tiles,
        lead: this.lead,
    });
}

describe('createLiveCatalogShowcase', () => {
    let fixture: ComponentFixture<HostComponent>;
    let layout: CatalogShowcaseLayoutService;
    const observed: { callback: () => void; target?: Element }[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;

    beforeEach(() => {
        observed.length = 0;
        // jsdom has no ResizeObserver: one that reports when told to.
        globalThis.ResizeObserver = class {
            private readonly entry: { callback: () => void; target?: Element };
            constructor(callback: () => void) {
                this.entry = { callback };
                observed.push(this.entry);
            }
            observe(target: Element) {
                this.entry.target = target;
            }
            unobserve() {
                return undefined;
            }
            disconnect() {
                this.entry.target = undefined;
            }
        } as unknown as typeof ResizeObserver;
        TestBed.configureTestingModule({ imports: [HostComponent] });
        layout = TestBed.inject(CatalogShowcaseLayoutService);
        fixture = TestBed.createComponent(HostComponent);
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalResizeObserver;
    });

    const measure = (height: number) => {
        for (const entry of observed) {
            if (!entry.target) continue;
            Object.defineProperty(entry.target, 'offsetHeight', {
                configurable: true,
                value: height,
            });
            entry.callback();
        }
    };

    // V (Hugo, 18 Nov 2026 at 14:05: « aller sur un autre écran »): the
    // router destroys Films and creates Direct with no detection between,
    // so a page that says so as it is created keeps the shell's column — it
    // was built twice at each tab (a plain column, then Films' again).
    it('tells the shell as soon as the page is created, before its first render', () => {
        expect(layout.active()).toBe(true);
        expect(layout.fixedLead()).toBe(true);
    });

    it('lays the page out as the old Direct while its grid shows, the column never rising', () => {
        fixture.detectChanges();

        expect(fixture.componentInstance.showcase.mode()).toBe(true);
        expect(layout.active()).toBe(true);
        expect(layout.fixedLead()).toBe(true);

        // The column starts under the header, wherever it ends.
        measure(190);
        expect(layout.leadHeight()).toBe(190);
        measure(212);
        expect(layout.leadHeight()).toBe(212);
    });

    it("keeps IPTVnator's layout away from the grid (a channel, a category, a load)", () => {
        fixture.componentInstance.shown.set(false);
        fixture.detectChanges();

        expect(fixture.componentInstance.showcase.mode()).toBe(false);
        expect(layout.active()).toBe(false);
        expect(layout.fixedLead()).toBe(false);
        expect(layout.leadHeight()).toBe(0);

        fixture.componentInstance.shown.set(true);
        fixture.detectChanges();
        expect(layout.active()).toBe(true);

        fixture.componentInstance.shown.set(false);
        fixture.detectChanges();
        expect(layout.active()).toBe(false);
        expect(layout.fixedLead()).toBe(false);
    });

    // 3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4: the signal alone
    // moved the column at the next detection, a frame after the page had
    // been drawn; the measure now lands on the shell's element in the
    // ResizeObserver's own callback, where the same frame lays it out.
    it("places the shell's column in the frame of the measure, before any detection", () => {
        const shell = document.createElement('div');
        const handBack = layout.attachShell(shell);
        fixture.detectChanges();

        measure(190);
        expect(shell.style.getPropertyValue('--catalog-lead-height')).toBe(
            '190px'
        );
        measure(212);
        expect(shell.style.getPropertyValue('--catalog-lead-height')).toBe(
            '212px'
        );

        // Handed back (the shell gone): a measure no longer writes on it.
        handBack();
        measure(240);
        expect(shell.style.getPropertyValue('--catalog-lead-height')).toBe(
            '212px'
        );
        expect(layout.leadHeight()).toBe(240);
    });

    it("keeps the account's warning strip in view, below the bar", () => {
        const notice = {};
        layout.showNotice(notice, true);
        fixture.detectChanges();
        expect(layout.active()).toBe(false);

        layout.showNotice(notice, false);
        fixture.detectChanges();
        expect(layout.active()).toBe(true);
    });

    // 20 Nov 2026: the old app never folded its column; folded here, the
    // grid keeps the old toolbar whole — not under an account's notice
    // (C70 A), nor once a channel plays and the tiles go.
    it('keeps the old toolbar over the tiles with the column folded', () => {
        const host = fixture.componentInstance;
        fixture.detectChanges();
        expect(host.showcase.toolbar()).toBe(true);

        host.shown.set(false);
        fixture.detectChanges();
        expect(host.showcase.mode()).toBe(false);
        expect(host.showcase.toolbar()).toBe(true);

        const notice = {};
        layout.showNotice(notice, true);
        expect(host.showcase.toolbar()).toBe(false);
        layout.showNotice(notice, false);
        expect(host.showcase.toolbar()).toBe(true);

        host.tiles.set(false);
        expect(host.showcase.toolbar()).toBe(false);
    });

    it('lets the shell go back to its layout when the page leaves', () => {
        fixture.detectChanges();
        measure(190);
        expect(layout.active()).toBe(true);

        fixture.destroy();

        expect(layout.active()).toBe(false);
        expect(layout.fixedLead()).toBe(false);
        expect(layout.leadHeight()).toBe(0);
    });
});
