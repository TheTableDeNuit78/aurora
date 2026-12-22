import {
    ChangeDetectionStrategy,
    Component,
    input,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { injectByteSizeText } from './byte-size-text';

const UNITS = (b: string, kb: string, mb: string, gb: string, tb: string) => ({
    DOWNLOADS: { THROUGHPUT: { UNIT: { B: b, KB: kb, MB: mb, GB: gb, TB: tb } } },
});

@Component({
    selector: 'app-byte-size-host',
    template: '<span>{{ size(bytes()) }}</span>',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class ByteSizeHostComponent {
    readonly bytes = input<number | undefined>(undefined);
    readonly size = injectByteSizeText();
}

/**
 * Défaut croisé #19 (fenêtre 1, 19 nov. 2026) : the recordings, the series
 * dialog and the offline detail wrote « 1.5 MB » on a French screen.
 */
describe('injectByteSizeText', () => {
    let translate: TranslateService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [ByteSizeHostComponent, TranslateModule.forRoot()],
        });
        translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', UNITS('o', 'Ko', 'Mo', 'Go', 'To'));
        translate.setTranslation('en', UNITS('B', 'KB', 'MB', 'GB', 'TB'));
        translate.use('fr');
    });

    const render = (bytes: number | undefined) => {
        const fixture = TestBed.createComponent(ByteSizeHostComponent);
        fixture.componentRef.setInput('bytes', bytes);
        fixture.detectChanges();
        return fixture;
    };

    it.each([
        [1.5 * 1024 ** 2, '1,5\u00a0Mo'],
        [1.4 * 1024 ** 3, '1,4\u00a0Go'],
        [64 * 1024 ** 2, '64\u00a0Mo'],
        [1024, '1\u00a0Ko'],
        [undefined, '0\u00a0o'],
    ])('writes %p bytes « %s » on a French screen', (bytes, expected) => {
        expect(render(bytes).nativeElement.textContent).toBe(expected);
    });

    it('follows a language change on a screen already drawn', () => {
        const fixture = render(1.5 * 1024 ** 2);
        expect(fixture.nativeElement.textContent).toBe('1,5\u00a0Mo');
        translate.use('en');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toBe('1.5\u00a0MB');
    });
});
