import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeXtreamFailure } from './xtream-failure-description';

describe('Xtream failure description', () => {
    it('names the message and the first three frames, file name and line only', () => {
        const error = new Error('phase inventory: seen a=1');
        error.stack = [
            'Error: phase inventory: seen a=1',
            '    at drift (C:\\secret\\path\\xtream-phase-attribution.ts:205:15)',
            '    at assertInventory (/home/user/src/xtream-phase-attribution.ts:212:9)',
            '    at attribute (C:\\secret\\path\\xtream-phase-attribution.ts:124:9)',
            '    at assemble (C:\\secret\\path\\xtream-iteration-assembler.ts:88:5)',
        ].join('\n');

        const description = describeXtreamFailure(error);

        assert.equal(
            description,
            'phase inventory: seen a=1 @ xtream-phase-attribution.ts:205 < xtream-phase-attribution.ts:212 < xtream-phase-attribution.ts:124'
        );
        assert.doesNotMatch(description, /secret|home|user/u);
    });

    it('says so when it has no frame or no error', () => {
        const error = new Error('invalid');
        error.stack = 'Error: invalid';
        assert.equal(describeXtreamFailure(error), 'invalid @ ?');
        assert.equal(describeXtreamFailure('text'), 'unknown');
    });
});
