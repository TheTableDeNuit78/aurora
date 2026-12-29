import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/*
 * What enters after a click shows in its first frame (Hugo, 22 Dec 2026 at
 * 17:56: « Il faudrait un verrou donc sur la cause et sur le chiffre »). An
 * entrance that starts at opacity 0 draws an empty frame first: the answer to
 * the click comes one frame late. Started 16 ms in (one 60 Hz frame), on the
 * same curve, it is there at once — Direct's first paint went from 89 to
 * 55 ms (H26-5-8). Every `animation` of the app is read: sheets, components,
 * and the fades the code starts.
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
    'grid-poster-letters': 'the same, on the cards',
    'hero-second-in-a': 'the second film comes by itself, half a turn later',
    'hero-second-in-b': 'the same, every other film',
    'hero-second-image-in': 'its picture comes by itself, once decoded',
    'player-pause-screen-in': 'comes by itself over a paused picture',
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

describe('what enters after a click', () => {
    it('shows in its first frame, never an empty one', () => {
        const app = new Map<string, string>();
        sources(join(root, 'apps/web/src'), app);
        sources(join(root, 'libs'), app);

        const everywhere = new Map<string, Entrance | null>();
        const perFile = new Map<string, Map<string, Entrance | null>>();
        for (const [file, text] of app) {
            const own = keyframesIn(text);
            perFile.set(file, own);
            for (const [name, entrance] of own) {
                everywhere.set(name, everywhere.get(name) ?? entrance);
            }
        }
        /** `$ease` or `var(--ease)`: its value, this file's first. */
        const valueOf = (name: string, file: string): string => {
            const line = new RegExp(
                `(?<![\\w-])${name.replace('$', '\\$')}:\\s*([^;]+);`
            );
            const text = [app.get(file) ?? '', ...app.values()].find((one) =>
                line.test(one)
            );
            return line.exec(text ?? '')?.[1] ?? name;
        };

        const empty: string[] = [];
        const met = new Set<string>();
        let entrances = 0;
        for (const [file, text] of app) {
            for (const [, property, value] of text.matchAll(
                /\banimation(-name)?:\s*([^;]+);/g
            )) {
                for (const one of value.split(/,(?![^(]*\))/)) {
                    const words = one
                        .trim()
                        .replace(/var\(--[\w-]+\)|(?<!\{)\$[\w-]+/g, (word) =>
                            valueOf(word.replace(/^var\(|\)$/g, ''), file)
                        )
                        .split(/\s+(?![^(]*\))/);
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
                    const [length = 0, wait = 0] = words
                        .filter((word) => /^-?[\d.]+m?s$/.test(word))
                        .map(milliseconds);
                    const curve =
                        /cubic-bezier\(([^)]+)\)/
                            .exec(words.join(' '))?.[1]
                            .split(',')
                            .map(Number) ??
                        CURVES[words.find((word) => word in CURVES) ?? 'ease'];
                    const shown =
                        property || wait >= 0
                            ? 0
                            : entrance.opacity *
                              eased(
                                  curve,
                                  Math.min(-wait / (length * entrance.step), 1)
                              );
                    // More than a frame in would cut the entrance short.
                    if (shown <= SEEN || -wait > FRAME_MS) {
                        empty.push(`${file}: ${one.trim()}`);
                    }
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
});
