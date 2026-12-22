// A Jest transform that hands a file back exactly as it is. jest.preset.js
// routes the test environments of tools/testing through it, ahead of nx's
// ts-jest transform.
//
// Why (3R-SPECS-5S-SOUS-CHARGE-F5, 11 Dec 2026): Jest runs a test
// environment that lives outside node_modules through the project's
// transforms, and nx's preset hands every .cjs file to plain ts-jest.
// ts-jest caches its compiler per Jest config, and jest-preset-angular's
// transformer is a ts-jest transformer that reads the same cache: once plain
// ts-jest had compiled the environment, every spec of the project reused that
// compiler, which never inlines templateUrl, and every component spec failed
// with "Component 'X' is not resolved". An environment is plain CommonJS
// written for Node: it needs no compiling at all.
'use strict';

module.exports = {
    process(sourceText) {
        return { code: sourceText };
    },
};
