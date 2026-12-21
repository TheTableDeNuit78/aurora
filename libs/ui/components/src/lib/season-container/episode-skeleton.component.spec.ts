import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { EpisodeSkeletonComponent } from './episode-skeleton.component';

// The episodes' waiting rows: a list row is the old sheet's (the still, then
// « E01 »'s place and two lines, fiche-serie.md § 2.9), a grid card stays
// IPTVnator's.

describe('EpisodeSkeletonComponent', () => {
    const render = (layout: 'list' | 'grid', count: number | null = null) => {
        const fixture = TestBed.createComponent(EpisodeSkeletonComponent);
        fixture.componentRef.setInput('layout', layout);
        fixture.componentRef.setInput('count', count);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };
    const classesOf = (element: Element) =>
        Array.from(element.children, (child) => child.className);

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [EpisodeSkeletonComponent],
        }).compileComponents();
    });

    it('waits with the old sheet’s six rows when the count is unknown: the still, then « E01 »’s place and two lines', () => {
        const host = render('list');
        const rows = host.querySelectorAll('[data-testid="episode-skeleton"]');

        expect(rows).toHaveLength(6);
        expect(classesOf(rows[0])).toEqual([
            'episode-skeleton__thumb',
            'episode-skeleton__main',
            'episode-skeleton__actions',
        ]);
        const main = rows[0].querySelector('.episode-skeleton__main');
        expect(classesOf(main as Element)).toEqual([
            'episode-skeleton__number',
            'episode-skeleton__text',
        ]);
        expect(
            main?.querySelectorAll(
                '.episode-skeleton__text > .episode-skeleton__line'
            )
        ).toHaveLength(2);
        expect(host.querySelector('.episode-skeleton__title-row')).toBeNull();
        expect(host.getAttribute('aria-hidden')).toBe('true');
    });

    it('keeps one row per known episode', () => {
        const host = render('list', 3);

        expect(
            host.querySelectorAll('[data-testid="episode-skeleton"]')
        ).toHaveLength(3);
    });

    it('keeps IPTVnator’s grid card: the artwork, then a title line and two lines', () => {
        const host = render('grid', 3);
        const cards = host.querySelectorAll('.episode-skeleton--card');

        expect(cards).toHaveLength(3);
        expect(classesOf(cards[0])).toEqual([
            'episode-skeleton__thumb',
            'episode-skeleton__text',
        ]);
        expect(
            cards[0].querySelector('.episode-skeleton__title-row')
        ).not.toBeNull();
        expect(host.querySelector('.episode-skeleton__number')).toBeNull();
        expect(host.querySelector('.episode-skeleton__actions')).toBeNull();
    });

    // 4.4 point 10 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
    // the old `.epAttente` ignored the mouse as a whole (fiche-serie.md:336;
    // CSS:4946-4948), in the list's wait and the Xtream page's. From the
    // workspace root: the ESM runner has no `__dirname`.
    it('lets the mouse through, as the old waiting block', () => {
        const sheet = readFileSync(
            resolve(
                process.cwd(),
                'libs/ui/components/src/lib/season-container/episode-skeleton.component.scss'
            ),
            'utf8'
        );
        const host = sheet.slice(sheet.indexOf('\n:host {'));
        expect(host.slice(0, host.indexOf('}'))).toMatch(
            /pointer-events:\s*none;/
        );
    });
});
