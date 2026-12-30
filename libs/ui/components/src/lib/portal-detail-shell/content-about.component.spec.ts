import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { PosterTwins } from '../content-hero/poster-twins.service';
import { ContentAboutComponent } from './content-about.component';

describe('ContentAboutComponent', () => {
    let fixture: ComponentFixture<ContentAboutComponent>;

    const poster = (): HTMLImageElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector('.about__poster');

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentAboutComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(ContentAboutComponent);
        fixture.componentRef.setInput('title', 'Movie Title');
    });

    it('omits the poster without a URL, drops one that fails to load and retries a new URL', () => {
        fixture.detectChanges();
        expect(poster()).toBeNull();
        expect(fixture.nativeElement.textContent).toContain('Movie Title');

        fixture.componentRef.setInput('posterUrl', 'https://img.test/a.jpg');
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe('https://img.test/a.jpg');

        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()).toBeNull();
        expect(fixture.nativeElement.textContent).toContain('Movie Title');

        fixture.componentRef.setInput('posterUrl', 'https://img.test/b.jpg');
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe('https://img.test/b.jpg');
    });

    // 5-AFFICHES-TAILLE-A-PROPOS-F8: a 600x900 picture loaded for these 120px
    // while the film starts, when the sheet's head had just drawn it smaller.
    it('asks for the poster at the address the sheet’s head asks, then as given', () => {
        const tmdb = (size: string) =>
            `https://image.tmdb.org/t/p/${size}/ted.jpg`;
        const given = tmdb('w600_and_h900_bestv2');
        fixture.componentRef.setInput('posterUrl', given);
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe(tmdb('w342'));
        expect(TestBed.inject(PosterTwins).cardAddresses(given)[0]).toBe(
            tmdb('w342')
        );

        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe(given);

        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()).toBeNull();
    });

    it('runs its text under the poster on a phone held upright, beside it on the PC', () => {
        const { compile } = createRequire(
            resolve(process.cwd(), 'node_modules/@angular/build/package.json')
        )('sass') as { compile(path: string): { css: string } };
        const [pc, phone] = compile(
            resolve(
                process.cwd(),
                'libs/ui/components/src/lib/portal-detail-shell/content-about.component.scss'
            )
        ).css.split(
            '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {'
        );
        const rule = (css: string, name: string) =>
            css
                .slice(css.indexOf(`.about__${name} {`))
                .split('}')[0]
                .replace(/\s+/g, ' ');

        expect(rule(phone, 'body')).toContain('display: flow-root;');
        expect(rule(phone, 'poster')).toContain('float: left;');
        expect(rule(pc, 'body')).toContain('display: flex;');
        expect(pc).not.toContain('float');
    });
});
