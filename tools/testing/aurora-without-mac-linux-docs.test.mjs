/**
 * The PC app is built for Windows only (C571 A, Hugo, 18 Dec 2026 at 13:48):
 * the pages that only helped on macOS and Linux left the documentation
 * (3R-DOCS-MAC-LINUX-MORTES-F4), and no page may point at a file that is gone.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Dated records: they describe the repository of their day, links included. */
const DATED = new Set([
    'docs/architecture/idle-work-audit-2026-09.md',
    'docs/maintenance/agent-guidance-migration.md',
]);
/** The TV's pages are on hold (Hugo): their links to `docker/` wait for it. */
const ON_HOLD = /^docs\/(architecture|development)\/tv-/;

function markdownBelow(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) return markdownBelow(path);
        return entry.name.endsWith('.md') ? [path] : [];
    });
}

const pages = [
    join(root, 'README.md'),
    join(root, 'apps/web/PRODUCT.md'),
    ...markdownBelow(join(root, 'docs')),
]
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((page) => !DATED.has(page) && !ON_HOLD.test(page));

const read = (page) => readFileSync(join(root, page), 'utf8');

/** The files a page links or shows, code blocks aside, without their anchor. */
function linkedFiles(text) {
    const prose = text.replace(/^( *)(```|~~~)[\s\S]*?^\1\2/gm, '');
    return [...prose.matchAll(/\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)]
        .map(([, target]) => target)
        .filter((target) => !/^(?:[a-z][a-z+.-]*:|#|\/)/i.test(target))
        .map((target) => decodeURIComponent(target.split('#')[0]));
}

describe('the documentation of an app for Windows', () => {
    test('links only to files that exist', () => {
        const broken = pages.flatMap((page) =>
            linkedFiles(read(page))
                .filter(
                    (target) =>
                        !existsSync(resolve(root, dirname(page), target))
                )
                .map((target) => `${page} → ${target}`)
        );
        assert.deepEqual(broken, []);
        // The check reads links at all.
        assert.ok(pages.flatMap((page) => linkedFiles(read(page))).length > 50);
    });

    test('has no page left for macOS and Linux installs', () => {
        for (const page of ['docs/troubleshooting.md', 'docs/installation.md'])
            assert.equal(existsSync(join(root, page)), false, page);
    });

    test('offers no other system in its entry pages', () => {
        const other =
            /\b(?:linux|appimage|homebrew|snap|flatpak|wayland|gentoo|docker)\b/i;
        for (const page of [
            'README.md',
            'apps/web/PRODUCT.md',
            'docs/features.md',
            'docs/keyboard-shortcuts.md',
        ])
            assert.doesNotMatch(read(page), other, page);
    });

    test('names Aurora on its front page, and IPTVnator only as its origin', () => {
        const readme = read('README.md');
        assert.match(readme, /^# Aurora\r?\n/);
        assert.doesNotMatch(readme, /iptvnator\/(?:download|releases|guides)/);
        assert.match(readme, /\]\(LICENSE\.md\)/);
        assert.match(readme, /\]\(TRADEMARK\.md\)/);
    });
});
