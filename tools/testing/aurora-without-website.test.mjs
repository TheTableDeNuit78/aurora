// Aurora has no marketing website (choice C38, point 1, 17 Nov 2026): IPTVnator's Astro site, its deployment and its
// tests were removed. The screenshots the README and docs/screenshots.md show moved to docs/screenshots/.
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
    assert.equal(
        existsSync(path.join(root, '.github/workflows/deploy-website.yml')),
        false
    );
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

test('every image the README and the screenshots page show still exists', () => {
    for (const file of ['README.md', 'docs/screenshots.md']) {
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
