import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { encapsulateStyle } from '@angular/compiler';

/*
 * What enters after a click shows in its first frame (Hugo, 22 Dec 2026 at
 * 17:56: « Il faudrait un verrou donc sur la cause et sur le chiffre »). An
 * entrance that starts at opacity 0 draws an empty frame first: the answer to
 * the click comes one frame late. Started 16 ms in (one 60 Hz frame), on the
 * same curve, it is there at once — Direct's first paint went from 89 to
 * 55 ms (H26-5-8). Every `animation` of the app is read: sheets, components,
 * and the fades the code starts. So is every `transition` of an opacity: the
 * player's bar when the mouse moves, a card's star under it.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as template-translation-keys.spec.ts.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/styles.scss'))
    ) ?? roots[0];

/** At least this much of an entrance shows in its first frame. */
const SEEN = 0.1;
const FRAME_MS = 16;

/** Late or slow on purpose: none of them answers a click. */
const ON_PURPOSE: Record<string, string> = {
    'poster-letters': 'the letters wait 300 ms for the poster they stand for',
    'hero-second-in-a': 'the second film comes by itself, half a turn later',
    'hero-second-in-b': 'the same, every other film',
    'hero-second-image-in': 'its picture comes by itself, once decoded',
    'player-pause-screen-in': 'comes by itself over a paused picture',
};
/** The same for a transition, or a delay written alone: its file, its value. */
const LATER: Record<string, string> = {
    'dashboard-hero.component.scss opacity 1.2s var(--hero-ease)':
        'the showcase turns by itself, the last film still under the next',
    'dashboard-hero.component.scss opacity 0.6s var(--hero-ease)':
        'the same, its text',
    'dashboard-hero-showcase.scss opacity 1.2s var(--hero-ease)':
        'the same, its poster',
    'dashboard-hero-showcase.scss calc(var(--hero-rotation-ms) / 2)':
        'the second film comes by itself, half a turn later',
    'dashboard-hero-phone.component.scss opacity 600ms var(--hero-ease, ease)':
        'the same on a phone, its picture behind the bar',
    'hero-trailer-backdrop.component.scss opacity 600ms ease':
        'the trailer comes by itself, once it plays',
    'dashboard-rail.component.scss opacity 130ms cubic-bezier(0.2, 0.7, 0.3, 1) 300ms':
        'waits for the mouse to stay on the card',
    'unified-collection-page.component.scss opacity var(--collection-reload-dim-duration, 160ms) ease':
        'a list read again only dims, it never leaves',
    'unified-live-tab.component.scss opacity var(--collection-reload-dim-duration, 160ms) ease':
        'the same, beside the channels',
    'workspace-dashboard-rails.component.scss #{($i - 1) * 40 - 16}ms':
        'the rows come one after the other, the first at once',
    'workspace-dashboard-rails.component.scss 184ms':
        'the same, from the sixth row on',
    'styles.scss 0s': 'a closed menu or list leaves, at once',
    'styles.scss opacity 1s step-end':
        'a closed dialog’s veil holds until the next one’s is there',
};
/** What may move without end: it is gone once the thing is there, or over. */
const WITHOUT_END: Record<string, string> = {
    'initial-splash-spin': 'the page is not there yet',
    'startup-pass': 'the app starts',
    'startup-turn': 'the same',
    'aurora-loading-turn': 'an account is read',
    'aurora-loading-beat': 'the same',
    'workspace-loading-overlay-pass': 'the same, from the add dialog',
    'workspace-loading-overlay-beat': 'the same',
    'welcome-spin': 'the account typed is checked',
    'skeleton-shimmer': 'a list is on its way',
    'context-skeleton-shimmer': 'the categories are',
    'context-item-count-shimmer': 'their counts are',
    'grid-ghost-shimmer': 'the next cards are',
    'downloads-shimmer': 'the downloads are',
    'rail-now-placeholder-shimmer': 'what is on now is',
    'epg-timeline-shimmer': 'the guide is',
    'epg-list-shimmer': 'the same',
    'catalog-toolbar-spin': 'a catalogue is read again',
    'header-work-ring-turn': 'the same, said in the bar',
    'vod-source-spin': 'a film’s other sources are looked for',
    'speed-test-spin': 'the speed is measured',
    'download-ring-spin': 'a film is being downloaded',
    'player-download-turn': 'the same, in the player’s bar',
    'throughput-monte': 'the same, its speed',
    'play-btn-launch': 'another player starts',
};
/**
 * What may blur the page behind it: its file, its blur. Each stands once on the
 * screen, or stays still. Never a card's own tag: there is one per card.
 */
const MAY_BLUR: Record<string, string> = {
    'styles.scss blur(6px)': 'the veil behind a sheet, the page still under it',
    'styles.scss var(--app-dialog-backdrop-filter, blur(6px))':
        'the same, behind a dialog',
    'account-full-sheet.component.scss blur(5px)': 'the same, a full account',
    'workspace-shell-rail.component.scss var(--app-bar-under-filter, none)':
        'the bar, over what scrolls under it (Hugo, 23 Dec 2026: it stays)',
    'workspace-shell-rail.component.scss var(--bar-round-filter, none)':
        'its rounds, over a sheet’s image on a phone',
    'workspace-shell-header.component.scss var(--bar-round-filter, none)':
        'the same',
    '_detail-view-actions.scss blur(8px)': 'the rounds of the open sheet',
    'dashboard-hero.component.scss blur(8px)': 'the showcase’s buttons',
    'dashboard-rail.component.scss blur(12px)':
        'the arrows of the one row under the mouse',
    'series-playback-navigation-controls.component.scss blur(16px)':
        'the player’s two buttons',
};
/** The opening film plays by itself: no click before it. */
const NOT_AN_ANSWER = 'apps/web/src/app/intro/startup-intro.ts';

/** Where a keyframe named by a word stands. */
const PLACES: Record<string, number> = { from: 0, to: 100 };

const CURVES: Record<string, readonly number[]> = {
    linear: [0, 0, 1, 1],
    ease: [0.25, 0.1, 0.25, 1],
    'ease-in': [0.42, 0, 1, 1],
    'ease-out': [0, 0, 0.58, 1],
    'ease-in-out': [0.42, 0, 0.58, 1],
};

interface Entrance {
    /** Where the first step after the start stands, 0 to 1. */
    readonly step: number;
    /** The opacity it reaches there. */
    readonly opacity: number;
}

function sources(dir: string, found: Map<string, string>): Map<string, string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (/^(node_modules|dist|\..*)$/.test(entry.name)) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            sources(path, found);
        } else if (
            /\.(scss|css|ts|html)$/.test(entry.name) &&
            !/\.(spec|cases)\.ts$/.test(entry.name)
        ) {
            found.set(
                relative(root, path).split('\\').join('/'),
                readFileSync(path, 'utf8')
                    .replace(/\/\*[\s\S]*?\*\//g, '')
                    .replace(/^\s*\/\/.*$/gm, '')
            );
        }
    }
    return found;
}

/** The keyframes of a text that start at opacity 0; `null` for the others. */
function keyframesIn(text: string): Map<string, Entrance | null> {
    const found = new Map<string, Entrance | null>();
    for (const match of text.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
        let end = match.index + match[0].length;
        for (let depth = 1; depth > 0 && end < text.length; end++) {
            if (text[end] === '{') depth++;
            else if (text[end] === '}') depth--;
        }
        const stops = [
            ...text
                .slice(match.index + match[0].length, end - 1)
                .matchAll(/([^{}]+)\{([^{}]*)\}/g),
        ].flatMap(([, at, body]) =>
            at.split(',').map((one) => ({
                at: PLACES[one.trim()] ?? parseFloat(one),
                opacity: /opacity:\s*([\d.]+)/.exec(body)?.[1],
            }))
        );
        const start = stops.find(({ at }) => at === 0);
        const next = stops
            .filter(({ at }) => at > 0)
            .sort((a, b) => a.at - b.at)[0];
        found.set(
            match[1],
            Number(start?.opacity ?? 1) === 0
                ? {
                      step: (next?.at ?? 100) / 100,
                      opacity: Number(next?.opacity ?? 1),
                  }
                : null
        );
    }
    return found;
}

/** The CSS cubic-bezier easing: the output for a given time fraction. */
function eased([x1, y1, x2, y2]: readonly number[], time: number): number {
    const at = (a: number, b: number, s: number) =>
        3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 60; i++) {
        const middle = (low + high) / 2;
        if (at(x1, x2, middle) < time) low = middle;
        else high = middle;
    }
    return at(y1, y2, (low + high) / 2);
}

const milliseconds = (time: string): number =>
    parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);

const app = sources(
    join(root, 'libs'),
    sources(join(root, 'apps/web/src'), new Map())
);

/** `$ease` or `var(--ease)`: its value, this file's first. */
function valueOf(name: string, file: string): string {
    const line = new RegExp(
        `(?<![\\w-])${name.replace('$', '\\$')}:\\s*([^;]+);`
    );
    const text = [app.get(file) ?? '', ...app.values()].find((one) =>
        line.test(one)
    );
    return line.exec(text ?? '')?.[1] ?? name;
}

/** Each animation or transition of a declaration. */
const eachOf = (value: string): string[] =>
    value.split(/,(?![^(]*\))/).map((one) => one.trim().replace(/\s+/g, ' '));

/** Its words, the curves and times it names by a variable read. */
const wordsOf = (one: string, file: string): string[] =>
    one
        .replace(/var\(--[\w-]+\)|(?<!\{)\$[\w-]+/g, (word) =>
            valueOf(word.replace(/^var\(|\)$/g, ''), file)
        )
        .split(/\s+(?![^(]*\))/);

/** How far its first frame is, 0 to 1; `step`: where its first step stands. */
function firstFrame(words: readonly string[], step = 1): number {
    const [length = 0, wait = 0] = words
        .filter((word) => /^-?[\d.]+m?s$/.test(word))
        .map(milliseconds);
    // More than a frame in would cut the entrance short.
    if (wait >= 0 || -wait > FRAME_MS) return 0;
    const curve =
        /cubic-bezier\(([^)]+)\)/
            .exec(words.join(' '))?.[1]
            .split(',')
            .map(Number) ??
        CURVES[words.find((word) => word in CURVES) ?? 'ease'];
    return eased(curve, Math.min(-wait / (length * step), 1));
}

describe('what enters after a click', () => {
    it('shows in its first frame, never an empty one', () => {
        const everywhere = new Map<string, Entrance | null>();
        const perFile = new Map<string, Map<string, Entrance | null>>();
        for (const [file, text] of app) {
            const own = keyframesIn(text);
            perFile.set(file, own);
            for (const [name, entrance] of own) {
                everywhere.set(name, everywhere.get(name) ?? entrance);
            }
        }

        const empty: string[] = [];
        const met = new Set<string>();
        let entrances = 0;
        for (const [file, text] of app) {
            for (const [, value] of text.matchAll(
                /\banimation(?:-name)?:\s*([^;]+);/g
            )) {
                for (const one of eachOf(value)) {
                    const words = wordsOf(one, file);
                    // A name the sheet builds (`#{$name}`) counts as empty.
                    const name = words.find(
                        (word) => everywhere.has(word) || word.startsWith('#{')
                    );
                    if (!name || words.includes('infinite')) continue;
                    const entrance = name.startsWith('#{')
                        ? { step: 1, opacity: 1 }
                        : perFile.get(file)?.has(name)
                          ? perFile.get(file)?.get(name)
                          : everywhere.get(name);
                    if (!entrance) continue;
                    entrances++;
                    if (name in ON_PURPOSE) {
                        met.add(name);
                        continue;
                    }
                    const shown =
                        entrance.opacity * firstFrame(words, entrance.step);
                    if (shown <= SEEN) empty.push(`${file}: ${one}`);
                }
            }
            if (
                file !== NOT_AN_ANSWER &&
                /\.animate\(/.test(text) &&
                /\{\s*opacity:\s*0\s*[,}]/.test(text)
            ) {
                entrances++;
                if (!text.includes(`delay: -${FRAME_MS},`)) {
                    empty.push(`${file}: .animate() from opacity 0`);
                }
            }
        }

        expect(empty).toEqual([]);
        // It did read the app, and no exception outlives its animation.
        expect(entrances).toBeGreaterThan(30);
        expect([...met].sort()).toEqual(Object.keys(ON_PURPOSE).sort());
    });

    it('shows in its first frame when a transition brings it, or a delay written alone', () => {
        const empty: string[] = [];
        const met = new Set<string>();
        let fades = 0;
        for (const [file, text] of app) {
            for (const [, property, value] of text.matchAll(
                /(?<![\w-])(transition(?:-property|-delay)?|animation-delay):\s*([^;]+);/g
            )) {
                const alone = property.endsWith('-delay');
                for (const one of eachOf(value)) {
                    if (!alone && !/^opacity\b/.test(one)) continue;
                    fades++;
                    const later = `${file.split('/').pop()} ${one}`;
                    if (later in LATER) {
                        met.add(later);
                        continue;
                    }
                    const wait = milliseconds(one);
                    const shown = alone
                        ? wait < 0 && -wait <= FRAME_MS
                        : firstFrame(wordsOf(one, file)) > SEEN;
                    if (!shown) empty.push(`${file}: ${property}: ${one}`);
                }
            }
        }

        expect(empty).toEqual([]);
        expect(fades).toBeGreaterThan(50);
        expect([...met].sort()).toEqual(Object.keys(LATER).sort());
    });
});

/*
 * Nothing draws while nothing happens (the phone app, 3.20): one small dot
 * that beats without end keeps the whole screen drawing, and a phone from
 * slowing its own down. « Live », an account's dot, an empty page's star beat
 * a few times, then stay as they are.
 */
describe('what moves without end', () => {
    it('is only what loads, starts or comes in, and goes with it', () => {
        const others: string[] = [];
        const met = new Set<string>();
        for (const [file, text] of app) {
            for (const [, value] of text.matchAll(/\banimation:\s*([^;]+);/g)) {
                for (const one of eachOf(value)) {
                    const words = one.split(' ');
                    if (!words.includes('infinite')) continue;
                    const name = words.find((word) => word in WITHOUT_END);
                    if (name) met.add(name);
                    else others.push(`${file}: ${one}`);
                }
            }
            for (const [found] of text.matchAll(
                /\banimation-iteration-count:[^;]*\binfinite\b|\biterations:\s*Infinity\b/g
            )) {
                others.push(`${file}: ${found}`);
            }
        }

        expect(others).toEqual([]);
        // It did read them, and no exception outlives its animation.
        expect([...met].sort()).toEqual(Object.keys(WITHOUT_END).sort());
    });
});

/*
 * A blur is made again at each image that moves under it. A card's « 4K »,
 * « VF » or watched tag had one, under a ground that hides it: a full grid
 * made dozens of them again at each image of a scroll.
 */
describe('what blurs the page behind it', () => {
    it('stands once on the screen, never on each card', () => {
        const others: string[] = [];
        const met = new Set<string>();
        for (const [file, text] of app) {
            for (const [, value] of text.matchAll(
                /(?<![\w-])(?:-webkit-)?backdrop-filter:\s*([^;]+);/g
            )) {
                if (/^none\b/.test(value)) continue;
                const blur = `${file.split('/').pop()} ${value.replace(/\s+/g, ' ')}`;
                if (blur in MAY_BLUR) met.add(blur);
                else others.push(`${file}: ${value}`);
            }
            // Set by the code: none today.
            if (/\bbackdropFilter\b/.test(text)) others.push(file);
        }

        expect(others).toEqual([]);
        // It did read them, and no exception outlives its blur.
        expect([...met].sort()).toEqual(Object.keys(MAY_BLUR).sort());
    });
});

/*
 * The mouse stays where it is over a list on the move: each card that passed
 * under it lifted its poster, then put it back, over 220 ms, the wide shadow
 * painted at every image — at the wheel, Films lost 195 ms for 1,000 px on
 * cards already seen, 35 without the motions. The box that scrolls wears
 * `is-scrolling` (`scrolling-boxes.ts`), and there the cards answer at once;
 * then none lights up on the way at all (`_hover-at-rest.scss`): 118 ms lost
 * for 1,000 px as it was, 37 without the motions, 14 without the light.
 */
describe('what the mouse lights on a card', () => {
    const GRID = 'libs/portal/shared/ui/src/lib/components/grid-list/';
    const CARD = 'libs/portal/shared/ui/src/lib/components/content-card/';
    const ROWS = 'libs/workspace/dashboard/feature/src/lib/rails/';
    /** Each card's sheets, in the order its component loads them. */
    const CARDS: Record<string, readonly string[]> = {
        'Films, Series, Direct': [
            `${GRID}grid-list.component.scss`,
            `${GRID}grid-list-aurora.scss`,
            `${GRID}grid-list-tiles.scss`,
            `${GRID}grid-list-rows.scss`,
        ],
        'Favourites, search': [
            `${CARD}content-card.component.scss`,
            `${CARD}content-card-aurora.scss`,
        ],
        'the home page': [
            `${ROWS}dashboard-rail.component.scss`,
            `${ROWS}dashboard-rail-star.scss`,
        ],
    };
    /**
     * What comes on a card by itself. Each poster that faded in had a layer of
     * its own, and the list was laid out in layers again at both ends of the
     * fade: Films' first way down cost a seventh more for it
     * (5-MOLETTE-AFFICHES-SANS-FONDU-EN-ROUTE-F8).
     */
    const COMES: Record<string, readonly string[]> = {
        'Films, Series, Direct': ['stream-icon', 'grid-poster-initials'],
    };
    /** A row of the home page slides in its card's own sheet, too. */
    const SLIDES = 'the home page';
    const HOVERED =
        /(?:mat-card|\.content-card|\.rail__(?:card|viewport))[^ ]*:hover/;

    const { compile } = createRequire(
        resolve(root, 'node_modules/@angular/build/package.json')
    )('sass') as {
        compile(
            path: string,
            options: { loadPaths: string[]; quietDeps: boolean }
        ): { css: string };
    };
    /** The list at rest: the hovered part named, never `*` (its whole list
     * would be styled again at each start and each stop). It weighs nothing. */
    const AT_REST = /:not\(:where\(\.is-scrolling \.[\w-]+\)\)/g;
    /** Every selector of a card and what it declares, as the app gets them. */
    const rulesOf = (sheets: readonly string[]) =>
        sheets
            .flatMap((sheet) => [
                ...encapsulateStyle(
                    compile(join(root, sheet), {
                        loadPaths: [root, join(root, 'node_modules')],
                        quietDeps: true,
                    }).css,
                    'c0'
                ).matchAll(/([^{}]+)\{([^{}]*)\}/g),
            ])
            .flatMap(([, selectors, body], at) =>
                eachOf(selectors).map((whole) => ({
                    whole,
                    selector: whole.replace(AT_REST, ''),
                    body,
                    at,
                }))
            );
    /** The part a selector is for: its tag, else its class, unmodified. */
    const partOf = (selector: string): string => {
        const last = selector.split(' ').pop() ?? '';
        const [, name] =
            /^\.?([\w-]+?)(?:--[\w-]+)?(?=[.:[]|$)/.exec(last) ?? [];
        return `${name}${/::[\w-]+$/.exec(last)?.[0] ?? ''}`;
    };
    /** How much a selector weighs: its classes, then its tags. */
    const weightOf = (selector: string): number => {
        const count = (what: RegExp) => (selector.match(what) ?? []).length;
        return (
            1000 * count(/\.[\w-]+|\[[^\]]+\]|(?<!:):(?!not|is|has|:)[\w-]+/g) +
            count(/(?<=^|[\s>(])[a-z][\w-]*|::[\w-]+/g)
        );
    };

    it.each(Object.entries(CARDS))(
        'lights at once while its list scrolls: %s',
        (page, sheets) => {
            const rules = rulesOf(sheets);
            const lit = new Set([
                ...(COMES[page] ?? []),
                ...rules
                    .filter(({ selector }) => HOVERED.test(selector))
                    .map(({ selector }) => partOf(selector)),
            ]);
            const moves = rules.filter(
                ({ selector, body }) =>
                    lit.has(partOf(selector)) &&
                    /(?<![\w-])transition:(?!\s*none)/.test(body)
            );
            const stops = rules.filter(
                ({ selector, body }) =>
                    selector.includes('.is-scrolling') &&
                    /(?<![\w-])transition:\s*none/.test(body)
            );
            // The box around the card's component; the row inside it.
            const boxes = ['.is-scrolling '];
            if (page === SLIDES) boxes.push('.is-scrolling[_ngcontent-c0] ');
            const still = ({ selector, at }: (typeof rules)[number]) =>
                boxes.every((box) =>
                    stops.some((stop) => {
                        const more =
                            weightOf(stop.selector) - weightOf(selector);
                        return (
                            stop.selector.startsWith(box) &&
                            partOf(stop.selector) === partOf(selector) &&
                            (more > 0 || (more === 0 && stop.at > at))
                        );
                    })
                );

            expect(
                moves
                    .filter((move) => !still(move))
                    .map(({ selector }) => selector)
            ).toEqual([]);
            // It did read them.
            expect(moves.length).toBeGreaterThan(3);
        }
    );

    // The lock of the cause (5-MOLETTE-AUCUN-SURVOL-EN-ROUTE-F8).
    it.each(Object.entries(CARDS))(
        'is lit by a mouse over a list at rest, never on the way: %s',
        (_page, sheets) => {
            /** In the same sheets, beside the cards. */
            const BESIDE =
                /\.rail__(?:see-all|clear-all)|-scrollbar-|\.grid-list__tail/;
            const hovered = rulesOf(sheets).filter(
                ({ selector }) =>
                    selector.includes(':hover') && !BESIDE.test(selector)
            );

            expect(
                hovered
                    .map(({ whole }) => whole.replace(AT_REST, '@rest'))
                    .filter((told) => !told.includes(':hover@rest'))
            ).toEqual([]);
            // It did read them.
            expect(hovered.length).toBeGreaterThan(3);
        }
    );
});
