import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { M3uEmptyComponent } from './m3u-empty.component';

describe('M3uEmptyComponent', () => {
    const render = () => {
        TestBed.configureTestingModule({
            imports: [M3uEmptyComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(M3uEmptyComponent);
        fixture.detectChanges();
        return fixture;
    };

    it('draws the halo, the title, the phrase and the two gestures', () => {
        const element = render().nativeElement as HTMLElement;
        expect(element.querySelector('.m3u-empty__halo mat-icon')).not.toBeNull();
        expect(element.querySelector('h2')?.textContent?.trim()).toBe(
            'WORKSPACE.SOURCES.M3U_EMPTY.TITLE'
        );
        expect(
            element.querySelector('.m3u-empty__lead')?.textContent?.trim()
        ).toBe('WORKSPACE.SOURCES.M3U_EMPTY.LEAD');
        const cards = Array.from(
            element.querySelectorAll<HTMLButtonElement>('.m3u-empty__card')
        );
        expect(cards.map((card) => card.type)).toEqual(['button', 'button']);
        expect(
            cards.map((card) =>
                card.querySelector('.m3u-empty__card-title')?.textContent?.trim()
            )
        ).toEqual([
            'WORKSPACE.SOURCES.M3U_EMPTY.PASTE_TITLE',
            'WORKSPACE.SOURCES.M3U_EMPTY.FILE_TITLE',
        ]);
        // The address in the live tint, the file in the films' one.
        expect(cards[0].querySelector('.m3u-empty__pip--live')).not.toBeNull();
        expect(cards[1].querySelector('.m3u-empty__pip--vod')).not.toBeNull();
    });

    it('asks for an address, or for a file', () => {
        const fixture = render();
        const asked: string[] = [];
        fixture.componentInstance.pasteUrl.subscribe(() => asked.push('url'));
        fixture.componentInstance.openFile.subscribe(() => asked.push('file'));
        const element = fixture.nativeElement as HTMLElement;
        element
            .querySelector<HTMLButtonElement>('[data-test-id="m3u-empty-paste"]')
            ?.click();
        element
            .querySelector<HTMLButtonElement>('[data-test-id="m3u-empty-file"]')
            ?.click();
        expect(asked).toEqual(['url', 'file']);
    });
});
