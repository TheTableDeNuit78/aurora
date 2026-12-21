// Aurora has no marketing website (choice C38, point 1, 17 Nov 2026): IPTVnator's Astro site, its deployment and its
// tests were removed. Nothing is published either (C571, Hugo, 18 Dec 2026 at 13:48): no GitHub workflow, no release
// tooling, no advertising artwork, no Linux runtime build, none of IPTVnator's old work plans.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

test('the website project, its deployment and its scripts are gone', () => {
    assert.equal(existsSync(path.join(root, 'apps/website')), false);
    const { scripts } = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8')
    );
    const websiteScripts = Object.entries(scripts).filter(([name, command]) =>
        /website/.test(`${name} ${command}`)
    );
    assert.deepEqual(websiteScripts, []);
    const leftovers = readdirSync(path.join(root, 'tools/testing')).filter(
        (file) => file.startsWith('website-')
    );
    assert.deepEqual(leftovers, []);
});

test('the packages only the website used are gone, from the lockfile too', () => {
    const { dependencies, devDependencies } = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8')
    );
    const onlyWebsite =
        /^(@astrojs\/|astro$|html-escaper$|@tailwindcss\/typography$|@fontsource(-variable)?\/(bricolage-grotesque|ibm-plex-mono)$)/;
    assert.deepEqual(
        Object.keys({ ...dependencies, ...devDependencies }).filter((name) =>
            onlyWebsite.test(name)
        ),
        []
    );
    assert.doesNotMatch(
        readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'),
        /^ {2}'?(@astrojs\/|astro@)/m
    );
});

test('nothing that publishes the app comes back (C571)', () => {
    for (const removed of [
        '.github',
        '.coderabbit.yaml',
        'tools/release',
        'tools/embedded-mpv',
        'vendor/embedded-mpv',
        'docs/architecture/release-pipeline.md',
        'docs/screenshots.md',
        // IPTVnator's finished work plans (C571, point 3).
        '.plans',
        'docs/superpowers',
    ]) {
        assert.equal(existsSync(path.join(root, removed)), false, removed);
    }
    const { scripts } = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8')
    );
    assert.deepEqual(
        Object.entries(scripts)
            .filter(
                ([name, command]) =>
                    /^(?:release|demo|embedded-mpv):/.test(name) ||
                    /tools\/(?:release|embedded-mpv)\//.test(command)
            )
            .map(([name]) => name),
        []
    );
});

test('every image the README shows still exists', () => {
    for (const file of ['README.md']) {
        const text = readFileSync(path.join(root, file), 'utf8');
        const images = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)]
            .map((match) => match[1])
            .filter((target) => !/^https?:/.test(target));
        assert.ok(images.length > 0, `${file} shows local images`);
        for (const target of images) {
            const resolved = path.resolve(
                path.dirname(path.join(root, file)),
                target
            );
            assert.ok(
                existsSync(resolved),
                `${file} shows ${target}, which must exist`
            );
            assert.equal(
                resolved.includes(`${path.sep}website${path.sep}`),
                false,
                `${file}: ${target}`
            );
        }
    }
});
