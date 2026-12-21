// node --test tools/aurora-speed/code-du-clic.test.cjs (window 4, 27 Nov 2026, 4-R5)
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { codeEntre, estUnScript, nomDe } = require('./code-du-clic.cjs');

const CLIC = 1_764_230_000_000.25;
const req = (url, ms, type) => ({ url, epochMs: CLIC + ms, type });

test('keeps the chunk a sheet asked between the click and its address (the trace of 27 Nov: asked 2.7 ms after)', () => {
    assert.deepEqual(
        codeEntre(
            [
                req('file:///C:/app/browser/chunk-CCqS93uL.js', 2.7, 'Script'),
                req('file:///C:/app/browser/assets/poster.jpg', 3, 'Image'),
            ],
            CLIC,
            6
        ),
        [{ nom: 'chunk-CCqS93uL.js', ms: 2.7 }]
    );
});

test('keeps nothing asked before the click, nor after the moment', () => {
    assert.deepEqual(
        codeEntre(
            [
                req('file:///app/chunk-avant.js', -40, 'Script'),
                req('file:///app/chunk-apres.js', 6.5, 'Script'),
            ],
            CLIC,
            6
        ),
        []
    );
});

test('takes 1 ms before the click: the two clocks are read apart', () => {
    assert.deepEqual(
        codeEntre([req('file:///app/chunk-a.js', -0.6, 'Script')], CLIC, 6),
        [{ nom: 'chunk-a.js', ms: -0.6 }]
    );
});

test('counts a script asked twice once, at its first request, sorted by time', () => {
    assert.deepEqual(
        codeEntre(
            [
                req('file:///app/chunk-b.js', 4, 'Script'),
                req('file:///app/chunk-a.js', 3, 'Script'),
                req('file:///app/chunk-b.js', 2, 'Script'),
            ],
            CLIC,
            6
        ),
        [
            { nom: 'chunk-b.js', ms: 2 },
            { nom: 'chunk-a.js', ms: 3 },
        ]
    );
});

test('keeps nothing when the moment was never reached', () => {
    const one = [req('file:///app/chunk-a.js', 2, 'Script')];
    assert.deepEqual(codeEntre(one, CLIC, null), []);
    assert.deepEqual(codeEntre(one, CLIC, undefined), []);
    assert.deepEqual(codeEntre(one, Number.NaN, 6), []);
});

test('a script is its type, or its extension when the type is missing', () => {
    assert.equal(estUnScript({ url: 'file:///a/x.bin', type: 'Script' }), true);
    assert.equal(estUnScript({ url: 'file:///a/chunk.mjs?v=2' }), true);
    assert.equal(
        estUnScript({ url: 'file:///a/x.css', type: 'Stylesheet' }),
        false
    );
    assert.equal(
        nomDe('file:///C:/app/chunk-Q42YUHCR.js?x#y'),
        'chunk-Q42YUHCR.js'
    );
});
