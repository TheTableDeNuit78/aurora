import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    dashboardBrowseMoviesLink,
    isDashboardHomeEmpty,
    type DashboardHomeEmptyState,
} from './dashboard-home-empty';

// The old Home page with nothing to show (HomePage.tsx:525-534, 965-975;
// accueil.md 84, 588-589, 651): « Explore les Films, Séries ou le Live pour
// peupler ton accueil. », its `home` icon and « Parcourir les films ».
describe('the Home page with nothing to show', () => {
    const no = () => false;
    const yes = () => true;
    const empty = (
        overrides: Partial<DashboardHomeEmptyState> = {}
    ): DashboardHomeEmptyState => ({
        ready: true,
        hasPlaylists: true,
        railsShown: [no, no, no],
        skeletonsShown: [no, no],
        heroCanFeature: no,
        ...overrides,
    });

    it('says so once loaded, with an account and nothing on screen', () => {
        expect(isDashboardHomeEmpty(empty())).toBe(true);
    });

    it.each<[string, Partial<DashboardHomeEmptyState>]>([
        ['still loading', { ready: false }],
        [
            'without an account (the welcome screen says it)',
            { hasPlaylists: false },
        ],
        ['with a row on screen', { railsShown: [no, yes, no] }],
        ['with a row still loading', { skeletonsShown: [no, yes] }],
        ['with a title for the showcase', { heroCanFeature: yes }],
    ])('says nothing %s', (_, overrides) => {
        expect(isDashboardHomeEmpty(empty(overrides))).toBe(false);
    });

    it('reads nothing while the page is still loading', () => {
        const row = jest.fn(no);
        const skeleton = jest.fn(no);
        const hero = jest.fn(no);
        isDashboardHomeEmpty(
            empty({
                ready: false,
                railsShown: [row],
                skeletonsShown: [skeleton],
                heroCanFeature: hero,
            })
        );
        expect(row).not.toHaveBeenCalled();
        expect(skeleton).not.toHaveBeenCalled();
        expect(hero).not.toHaveBeenCalled();
    });

    it('opens Films of the account used last that has films', () => {
        expect(
            dashboardBrowseMoviesLink([
                { _id: 'm3u' },
                { _id: 'stb', macAddress: '00:1A:79:00:00:01' },
                { _id: 'xt', serverUrl: 'http://xt.test' },
            ])
        ).toEqual(['/workspace', 'stalker', 'stb', 'vod']);
        expect(
            dashboardBrowseMoviesLink([
                { _id: 'xt', serverUrl: 'http://xt.test' },
            ])
        ).toEqual(['/workspace', 'xtreams', 'xt', 'vod']);
    });

    it('offers no button with M3U playlists alone (no Films page)', () => {
        expect(dashboardBrowseMoviesLink([{ _id: 'm3u' }])).toBeNull();
        expect(dashboardBrowseMoviesLink([])).toBeNull();
    });

    describe('as drawn', () => {
        const read = (file: string) =>
            readFileSync(resolve(__dirname, file), 'utf8');
        const html = read('workspace-dashboard-rails.component.html');
        const scss = read('workspace-dashboard-rails.component.scss');
        const i18n = (lang: string) =>
            JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        `../../../../../../../apps/web/src/assets/i18n/${lang}.json`
                    ),
                    'utf8'
                )
            ).WORKSPACE.DASHBOARD;

        it('sits under the showcase: the home icon, the line, the button', () => {
            const block =
                /@if \(homeIsEmpty\(\)\) \{([\s\S]*?)\n {8}\}/.exec(
                    html
                )?.[1] ?? '';
            expect(html.indexOf('@if (homeIsEmpty())')).toBeGreaterThan(
                html.indexOf('<lib-dashboard-hero />')
            );
            expect(html.indexOf('@if (homeIsEmpty())')).toBeLessThan(
                html.indexOf('<lib-dashboard-rail')
            );
            expect(block).toContain('data-test-id="dashboard-home-empty"');
            expect(block).toContain('role="status"');
            expect(block).toContain('<mat-icon svgIcon="home"');
            expect(block).toContain("'WORKSPACE.DASHBOARD.HOME_EMPTY'");
            expect(block).toContain('[routerLink]="link"');
            expect(block).toContain("'WORKSPACE.DASHBOARD.HOME_EMPTY_BROWSE'");
        });

        it('is the old `.state.muted` and its `.btn.primary`', () => {
            const state =
                /\n\.rails-empty \{([\s\S]*?)\n\}/.exec(scss)?.[1] ?? '';
            expect(state).toMatch(/min-height: 220px;/);
            expect(state).toMatch(/gap: 12px;/);
            expect(state).toMatch(/text-align: center;/);
            expect(state).toMatch(
                /mat-icon \{\s*width: 22px;\s*height: 22px;\s*font-size: 22px;/
            );
            expect(state).toMatch(/max-width: 380px;/);
            const button =
                /\n\.rails-empty__browse \{([\s\S]*?)\n\}/.exec(scss)?.[1] ??
                '';
            expect(button).toMatch(/padding: 8px 13px;/);
            expect(button).toMatch(/border-radius: 9px;/);
            expect(button).toMatch(/background: var\(--app-toolbar-on-bg/);
            expect(button).toMatch(/font-size: 14px;/);
        });

        it('speaks as the old one did, and in English', () => {
            expect(i18n('fr').HOME_EMPTY).toBe(
                'Explore les Films, Séries ou le Live pour peupler ton accueil.'
            );
            expect(i18n('fr').HOME_EMPTY_BROWSE).toBe('Parcourir les films');
            expect(i18n('en').HOME_EMPTY).toBe(
                'Explore Movies, Series or Live to fill your Home.'
            );
            expect(i18n('en').HOME_EMPTY_BROWSE).toBe('Browse movies');
        });
    });
});
