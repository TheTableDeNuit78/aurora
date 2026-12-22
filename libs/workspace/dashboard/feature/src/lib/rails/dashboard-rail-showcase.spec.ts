import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The old Aurora's home rows (Hugo, 17 Nov 2026 at 13:46: "le visuel à
// 100%"; `notes/ecrans-ancien/accueil.md`, « Les rangées », « Les cartes de
// l'Accueil »), not the September mock-ups' Films-B.
describe('dashboard rail cards, as the old Aurora drew its home rows', () => {
    const read = (file: string) =>
        readFileSync(resolve(__dirname, file), 'utf8');
    const rail = read('dashboard-rail.component.scss');
    const geometry = read('_dashboard-rail-geometry.scss');
    const page = read('workspace-dashboard-rails.component.html');
    const railHtml = read('dashboard-rail.component.html');
    const palettes = readFileSync(
        resolve(
            __dirname,
            '../../../../../../../apps/web/src/_theme-palettes.scss'
        ),
        'utf8'
    );
    const px = (source: string, pattern: RegExp) =>
        Number(pattern.exec(source)?.[1] ?? NaN);
    /** The declarations of `selector { … }` up to its first nested block. */
    const rule = (source: string, selector: string) =>
        new RegExp(
            `\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)`
        ).exec(source)?.[1] ?? '';

    it('lays out 132px posters 18px apart, the title 15px above them', () => {
        // 132px at the cover-size setting's default (172px), scaled with it.
        expect(geometry).toMatch(
            /--rail-card-width: calc\(var\(--cover-rail-width, 172px\) \* 132 \/ 172\);/
        );
        expect(geometry).toMatch(/--rail-gap: 18px;/);
        expect(px(geometry, /\$stack-gap: (\d+)px;/)).toBe(15);
        expect(px(geometry, /--rail-radius: (\d+)px;/)).toBe(14);
        // "See all ›" sits 11px after the title, not at the right edge.
        expect(geometry).toMatch(/justify-content: flex-start;\s*gap: 11px;/);
        // Every head, and the skeleton's, is as tall as that button.
        expect(geometry).toMatch(
            /\$header-min-height: 13px \* 1\.5 \+ 2 \* 5px;/
        );
    });

    // What to resume comes first, channels included, right under the
    // showcase (Hugo, 17 Nov 2026 at 20:22: « les trucs reprendre(direct ,
    // film et series ) il faudrait le smettres tout en haut »); the skeleton
    // that waits for them holds their place, not one further down.
    it("puts the rows in the old Aurora's order, everything to resume first", () => {
        const at = (testId: string) => page.indexOf(`'${testId}'`);
        const order = [
            'dashboard-continue-watching-rail',
            'dashboard-recent-live-rail',
            'dashboard-live-favorites-rail',
            'dashboard-favorite-vod-rail',
            'dashboard-xtream-recently-added-rail',
            'dashboard-recent-sources-rail',
            'dashboard-tmdb-recommendations-rail',
        ].map(at);
        expect(order.every((index) => index > 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        const skeleton = page.indexOf(
            'testId="dashboard-recent-content-rail-skeleton"'
        );
        expect(skeleton).toBeGreaterThan(at('dashboard-recent-live-rail'));
        expect(skeleton).toBeLessThan(at('dashboard-live-favorites-rail'));
    });

    it('fades each row in, one after the other, unless motion is reduced', () => {
        const styles = read('workspace-dashboard-rails.component.scss');
        // 16 ms in, as the showcase: the first row's first frame is not an
        // empty one, and the rows keep their 40 ms between each other.
        expect(styles).toMatch(
            /animation: rails-fade-up 220ms cubic-bezier\(0\.2, 0\.7, 0\.3, 1\)\s+-16ms\s+backwards;/
        );
        expect(styles).toMatch(
            /&:nth-child\(#\{\$i \+ 3\}\) \{\s*animation-delay: #\{\(\$i - 1\) \* 40 - 16\}ms;/
        );
        expect(styles).toMatch(
            /&:nth-child\(n \+ 9\) \{\s*animation-delay: 184ms;/
        );
        // The rows' places count the heading, the showcase and the
        // provider's strip (4-2), always there before the first row.
        const children = [
            'data-test-id="dashboard-page-heading"',
            '<lib-dashboard-hero />',
            '<lib-dashboard-provider-notice />',
            '<lib-dashboard-rail',
        ].map((tag) => page.indexOf(tag));
        expect(children.every((index) => index > 0)).toBe(true);
        expect([...children].sort((a, b) => a - b)).toEqual(children);
        expect(styles).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{\s*animation: none;/
        );
        expect(styles).toMatch(/transform: translateY\(6px\);/);
    });

    it('grows the poster by 5% on hover while the card stays put', () => {
        const card = /\n\.rail__card \{([\s\S]*?)\n\}/.exec(rail)?.[1] ?? '';
        expect(card).toMatch(/transform: scale\(1\.05\);/);
        expect(card).not.toMatch(/translateY/);
        // Nothing that moves the neighbours.
        expect(card).not.toMatch(/\b(top|margin|width|height):/);
        // The focus ring (2px outline + 3px offset) and the growth (5% of a
        // 198px poster, about 5px) both fit in the track's bleed.
        const bleed = px(geometry, /--rail-bleed: (\d+)px;/);
        expect(bleed).toBeGreaterThanOrEqual(2 + 3);
        expect(bleed).toBeGreaterThanOrEqual(Math.ceil((198 * 0.05) / 2));
    });

    // The old « Vider » and « Tout voir » (`.btn` icons, accueil.md 142-143).
    it("draws « Vider »'s bin at 14px, as « Tout voir »'s chevron", () => {
        const clear =
            /\n\.rail__clear-all \{([\s\S]*?)\n\}/.exec(rail)?.[1] ?? '';
        expect(clear).toMatch(
            /mat-icon \{\s*font-size: 14px;\s*width: 14px;\s*height: 14px;/
        );
    });

    // `.cardTags` and `.qTag` (accueil.md 433-438), under the 30px ⋮.
    it('draws the quality tags as the old `.qTag`, under the ⋮', () => {
        const tags = rule(rail, '.rail__art-tags');
        expect(tags).toMatch(/top: 6px;\s*right: 6px;/);
        expect(tags).toMatch(/flex-direction: column;/);
        expect(tags).toMatch(/gap: 3px;/);
        expect(rail).toMatch(
            /&\.rail__art-tags--under-actions \{\s*top: 40px;/
        );
        const tag = rule(rail, '.rail__art-tag');
        expect(tag).toMatch(/padding: 2px 5px;/);
        expect(tag).toMatch(/border-radius: 4px;/);
        expect(tag).toMatch(/background: rgba\(0, 0, 0, 0\.66\);/);
        expect(tag).toMatch(/font-size: 9\.5px;/);
        expect(tag).toMatch(/font-weight: 700;/);
        expect(rule(rail, '.rail__art-tag--4k')).toMatch(
            /linear-gradient\(120deg, #6a5cff, #ff6cab\)/
        );
        expect(rule(rail, '.rail__art-tag--hdr')).toMatch(
            /linear-gradient\(120deg, #f0902c, #ffca5c\);\s*color: #1a1400;/
        );
    });

    it('titles a row in 19px and a card in 13px on two lines', () => {
        expect(rule(rail, '.rail__title')).toMatch(/font-size: 19px;/);
        expect(rule(rail, '.rail__title')).toMatch(
            /letter-spacing: -0\.015em;/
        );
        const title = rule(rail, '.rail__card-title');
        expect(title).toMatch(/-webkit-line-clamp: 2;/);
        expect(title).toMatch(/font-weight: 400;/);
        expect(px(geometry, /\$card-title-font-size: (\d+)px;/)).toBe(13);
        // The old rows had no count beside their title.
        expect(rule(rail, '.rail__count')).toMatch(/display: none;/);
    });

    it('says "See all" in a 13px ghost button, without a count', () => {
        const seeAll = rule(rail, '.rail__see-all');
        expect(seeAll).toMatch(/font-size: 13px;/);
        expect(seeAll).toMatch(/padding: 5px 9px;/);
        expect(seeAll).toMatch(/gap: 6px;/);
        expect(railHtml).not.toContain('SEE_ALL_COUNT');
    });

    it('scrolls a row with a visible 16px scrollbar, not hidden', () => {
        const track = /\n\.rail__track \{([\s\S]*?)\n\}/.exec(rail)?.[1] ?? '';
        expect(track).not.toMatch(/scrollbar-width: none/);
        expect(track).toMatch(/scrollbar-color: auto;/);
        expect(px(geometry, /\$scrollbar-size: (\d+)px;/)).toBe(16);
        expect(geometry).toMatch(
            /&::-webkit-scrollbar \{\s*width: \$scrollbar-size;\s*height: \$scrollbar-size;/
        );
        expect(track).toMatch(/border: 3px solid transparent;/);
        expect(track).toMatch(/scroll-snap-type: x proximity;/);
    });

    // Shown only when a row overflowed, the scrollbar made a full row 16px
    // taller than its skeleton (e2e skeleton-geometry): its room is kept by
    // every row and by the skeleton alike.
    it("keeps the scrollbar's room under every row and its skeleton", () => {
        const track = /\n\.rail__track \{([\s\S]*?)\n\}/.exec(rail)?.[1] ?? '';
        expect(track).toMatch(
            /@include geometry\.track-box;[^@]*@include geometry\.scrollbar-room;/
        );
        expect(track).not.toMatch(/overflow-x: auto;/);
        const skeleton = read('dashboard-rail-skeleton.component.scss');
        expect(rule(skeleton, '.rail-skeleton__track')).toMatch(
            /@include geometry\.track-box;\s*@include geometry\.scrollbar-room\(\$stand-in: true\);/
        );
        const room =
            /@mixin scrollbar-room\(\$stand-in: false\) \{([\s\S]*?)\n\}/.exec(
                geometry
            )?.[1] ?? '';
        // The stand-in is exactly the scrollbar's height under the bleed.
        expect(room).toMatch(
            /@if \$stand-in \{\s*padding-bottom: calc\(var\(--rail-bleed\) \+ #\{\$scrollbar-size\}\);\s*\} @else \{\s*overflow-x: scroll;/
        );
    });

    it('draws a channel as a 224px filled card on one row', () => {
        expect(geometry).toMatch(
            /@mixin channel-track-tokens \{\s*--rail-card-width: 224px;/
        );
        expect(geometry).toMatch(
            /@mixin channel-card-box \{\s*padding: 12px 14px;\s*border: 0;/
        );
        expect(rule(rail, '.rail__channel-progress-row')).toMatch(
            /display: none;/
        );
    });

    it('makes "Continue watching" 254px wide 16:9 cards with a resume pill', () => {
        const resume =
            /<lib-dashboard-rail[^>]*?'dashboard-continue-watching-rail'[^>]*>/.exec(
                page
            )?.[0] ?? '';
        expect(resume).toContain('aspectRatio="16 / 9"');
        expect(resume).toContain('[resume]="true"');
        expect(rail).toMatch(/\.rail--resume \{\s*--rail-card-width: 254px;/);
        expect(rail).toMatch(/object-position: center 12%;/);
        expect(railHtml).toContain("'XTREAM.RESUME' | translate");
    });

    it("keeps the theme's fill on the watched bar of other cards", () => {
        expect(rail).toMatch(
            /background: var\(--app-progress-fill, var\(--app-progress-color\)\);/
        );
        const aurora =
            /@mixin aurora\(\) \{([\s\S]*?)\n\}/.exec(palettes)?.[1] ?? '';
        expect(aurora).toMatch(
            /--app-progress-fill: linear-gradient\(90deg, #6a5cff, #ff6cab\);/
        );
        // Every other theme keeps its solid progress colour.
        expect(palettes.match(/--app-progress-fill:/g)).toHaveLength(1);
    });

    it("titles the rows with the old Aurora's words in French", () => {
        // `rangees-accueil.ts:18-27` of the old app.
        const fr = JSON.parse(
            readFileSync(
                resolve(
                    __dirname,
                    '../../../../../../../apps/web/src/assets/i18n/fr.json'
                ),
                'utf8'
            )
        ).WORKSPACE.DASHBOARD;
        expect(fr).toMatchObject({
            CONTINUE_WATCHING: 'Reprendre',
            LIVE_FAVORITES: 'Chaînes favorites',
            FAVORITE_MOVIES_AND_SERIES: 'Mes favoris',
            // The films-only row says so (Hugo, 17 Nov 2026 at 21:09: « c'est
            // ecrit nouvautes mais faudrait ecrit nouveaux films »), beside
            // « Nouvelles séries », as « New Movies » / « New Series ».
            XTREAM_RECENTLY_ADDED: 'Nouveaux films',
            XTREAM_RECENT_SERIES: 'Nouvelles séries',
            RECENTLY_WATCHED_LIVE_TV: 'En direct',
            SEE_ALL: 'Tout voir',
        });
    });
});
