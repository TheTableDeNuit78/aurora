import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util';
import { PortalDetailShellComponent } from './portal-detail-shell.component';

// C263 a (Hugo, 1 Dec 2026 at 03:31: « autour de retour, il y a une petite
// bande qui est pas la bonne couleur […] tu vois la séparation entre la fiche,
// la zone retour et tout en haut »): a sheet that is the page tells the
// workspace, which runs it under the bar and its Back pill; one that is not
// (the M3U sheet, beside its player's list) keeps nothing clear at its top.

@Component({
    standalone: true,
    imports: [PortalDetailShellComponent],
    template: `
        @if (shown()) {
            <app-portal-detail-shell
                [title]="'Allen'"
                [underBar]="underBar()"
            />
        }
    `,
})
class HostComponent {
    readonly shown = signal(true);
    readonly underBar = signal(true);
}

// How every Xtream, Stalker and actor sheet places it: no `underBar` given.
@Component({
    standalone: true,
    imports: [PortalDetailShellComponent],
    template: `<app-portal-detail-shell [title]="'Allen'" />`,
})
class PlainHostComponent {}

describe('PortalDetailShellComponent — under the top bar (C263 a)', () => {
    let fixture: ComponentFixture<HostComponent>;
    const stops: jest.Mock[] = [];
    const watch = jest.fn<() => void, [object, Element]>(() => {
        const stop = jest.fn();
        stops.push(stop);
        return stop;
    });

    const shellHost = (): HTMLElement =>
        (fixture.nativeElement as HTMLElement).querySelector(
            'app-portal-detail-shell'
        ) as HTMLElement;

    beforeEach(async () => {
        watch.mockClear();
        stops.length = 0;
        await TestBed.configureTestingModule({
            imports: [HostComponent, TranslateModule.forRoot()],
            providers: [{ provide: SheetUnderBarService, useValue: { watch } }],
        }).compileComponents();
        fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        await fixture.whenStable();
    });

    it('reports itself with the mark at the top of its text, not its whole head (3R-FICHE-DEFILE)', () => {
        expect(watch).toHaveBeenCalledTimes(1);
        const [owner, mark] = watch.mock.calls[0];
        expect(owner).toBeInstanceOf(PortalDetailShellComponent);
        const hero = shellHost().querySelector('.shell__hero');
        expect(mark).toBe(shellHost().querySelector('.shell__bar-mark'));
        // Placed from the hero's top, silent for screen readers.
        expect(mark.parentElement).toBe(hero);
        expect(mark.getAttribute('aria-hidden')).toBe('true');
        // The workspace's measure reaches it: nothing forced on the host.
        expect(shellHost().style.getPropertyValue('--detail-under-bar')).toBe(
            ''
        );
    });

    it('stops when it is not the page, and keeps nothing clear at its top', async () => {
        fixture.componentInstance.underBar.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(stops[0]).toHaveBeenCalledTimes(1);
        expect(watch).toHaveBeenCalledTimes(1);
        expect(shellHost().style.getPropertyValue('--detail-under-bar')).toBe(
            '0px'
        );

        fixture.componentInstance.underBar.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(watch).toHaveBeenCalledTimes(2);
        expect(shellHost().style.getPropertyValue('--detail-under-bar')).toBe(
            ''
        );
    });

    it('is the page unless told otherwise', async () => {
        watch.mockClear();
        const plain = TestBed.createComponent(PlainHostComponent);
        plain.detectChanges();
        await plain.whenStable();
        expect(watch).toHaveBeenCalledTimes(1);
        const host = (plain.nativeElement as HTMLElement).querySelector(
            'app-portal-detail-shell'
        ) as HTMLElement;
        expect(watch.mock.calls[0][1]).toBe(
            host.querySelector('.shell__bar-mark')
        );
        expect(host.style.getPropertyValue('--detail-under-bar')).toBe('');
        plain.destroy();
    });

    it('lets the bar go when the sheet closes', async () => {
        fixture.componentInstance.shown.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(stops[0]).toHaveBeenCalledTimes(1);
    });
});
