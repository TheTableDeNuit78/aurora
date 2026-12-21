import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { ContentHeroComponent } from './content-hero.component';
import { PosterFlight } from './poster-flight.service';

/**
 * D604 without its flight (C150 c), on the sheet's side: what the hero does
 * with the poster a film card handed over.
 */
describe('ContentHeroComponent — the poster a film card hands over', () => {
    let fixture: ComponentFixture<ContentHeroComponent>;
    let flight: PosterFlight;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentHeroComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(ContentHeroComponent);
        flight = TestBed.inject(PosterFlight);
    });

    const host = () => fixture.nativeElement as HTMLElement;
    const render = (loading: boolean) => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'sheet.jpg');
        fixture.componentRef.setInput('isLoading', loading);
        fixture.detectChanges();
    };

    it('shows the handed poster in the loading sheet, where the shimmer was', () => {
        flight.arrival.set({ src: 'card.jpg' });
        render(true);
        const poster = host().querySelector(
            '[data-test-id="hero-skeleton"] .poster'
        );
        expect(
            poster?.querySelector('img.poster__image')?.getAttribute('src')
        ).toBe('card.jpg');
        expect(poster?.querySelector('.skeleton--poster')).toBeNull();
    });

    it('keeps the shimmer when nothing was handed: a card without a poster, or a sheet opened otherwise', () => {
        render(true);
        expect(host().querySelector('.skeleton--poster')).not.toBeNull();
        flight.arrival.set({ src: null });
        fixture.detectChanges();
        expect(host().querySelector('.skeleton--poster')).not.toBeNull();
        expect(host().querySelector('img.poster__image')).toBeNull();
    });

    it('never hides its poster, loading or loaded: nothing flies to it (C150 c)', () => {
        flight.arrival.set({ src: 'card.jpg' });
        render(true);
        expect(host().querySelector('.poster')?.classList).not.toContain(
            'poster--awaiting'
        );
        fixture.componentRef.setInput('isLoading', false);
        fixture.detectChanges();
        expect(host().querySelector('.poster')?.classList).not.toContain(
            'poster--awaiting'
        );
        expect(host().querySelector('.poster img')?.getAttribute('src')).toBe(
            'sheet.jpg'
        );
        // The service has no flight left for a sheet to wait on.
        expect('landing' in flight).toBe(false);
    });

    it('enters without its rise when a card opened it, and with it otherwise', () => {
        render(false);
        const content = () => host().querySelector('.hero__content');
        expect(content()?.classList).not.toContain('hero__content--flown');
        flight.arrival.set({ src: 'card.jpg' });
        fixture.detectChanges();
        expect(content()?.classList).toContain('hero__content--flown');
    });
});
