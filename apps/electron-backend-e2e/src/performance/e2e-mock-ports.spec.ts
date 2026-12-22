import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    mockPortStepVariable,
    workerMockPort,
    workerSourceSyncPort,
} from '../e2e-mock-ports';

describe('Mock ports per Playwright worker (3R-830-ELECTRON-2-WORKERS-F4)', () => {
    it('keeps every port when no step is asked, whatever the worker', () => {
        assert.equal(workerMockPort('3210', {}), '3210');
        assert.equal(
            workerMockPort('3211', { TEST_PARALLEL_INDEX: '1' }),
            '3211'
        );
        assert.equal(
            workerMockPort('3221', {
                [mockPortStepVariable]: '0',
                TEST_PARALLEL_INDEX: '3',
            }),
            '3221'
        );
    });

    it('keeps worker 0 on the base port, so one worker runs exactly as before', () => {
        assert.equal(
            workerMockPort('3220', {
                [mockPortStepVariable]: '100',
                TEST_PARALLEL_INDEX: '0',
            }),
            '3220'
        );
        assert.equal(
            workerMockPort('3220', { [mockPortStepVariable]: '100' }),
            '3220'
        );
    });

    it('moves worker n to base + n × step', () => {
        const environment = { [mockPortStepVariable]: '100' };
        assert.equal(
            workerMockPort('3220', {
                ...environment,
                TEST_PARALLEL_INDEX: '1',
            }),
            '3320'
        );
        assert.equal(
            workerMockPort('3221', {
                ...environment,
                TEST_PARALLEL_INDEX: '2',
            }),
            '3421'
        );
    });

    it('gives two workers two different pairs, never one port twice', () => {
        const ports = ['0', '1'].flatMap((index) =>
            ['3230', '3231'].map((base) =>
                workerMockPort(base, {
                    [mockPortStepVariable]: '100',
                    TEST_PARALLEL_INDEX: index,
                })
            )
        );
        assert.deepEqual(ports, ['3230', '3231', '3330', '3331']);
        assert.equal(new Set(ports).size, ports.length);
    });

    it('refuses a step or a worker index that is not a whole number', () => {
        assert.throws(
            () =>
                workerMockPort('3210', {
                    [mockPortStepVariable]: 'cent',
                    TEST_PARALLEL_INDEX: '1',
                }),
            /AURORA_E2E_MOCK_PORT_STEP must be a whole number/
        );
        assert.throws(
            () =>
                workerMockPort('3210', {
                    [mockPortStepVariable]: '100',
                    TEST_PARALLEL_INDEX: '-1',
                }),
            /TEST_PARALLEL_INDEX must be a whole number/
        );
    });

    it('refuses to move a base port that is not a number', () => {
        assert.throws(
            () =>
                workerMockPort('localhost', {
                    [mockPortStepVariable]: '100',
                    TEST_PARALLEL_INDEX: '1',
                }),
            /the base mock port must be a whole number/
        );
    });

    it('refuses a port past 65535', () => {
        assert.throws(
            () =>
                workerMockPort('65500', {
                    [mockPortStepVariable]: '100',
                    TEST_PARALLEL_INDEX: '1',
                }),
            /past 65535/
        );
    });
});

describe('The source-sync test backend per Playwright worker (3O-2W-SYNCHRO-PORT-PAR-WORKER-F4)', () => {
    it('keeps SOURCE_SYNC_PORT, or 3347, when one worker runs', () => {
        assert.equal(workerSourceSyncPort({}), '3347');
        assert.equal(
            workerSourceSyncPort({ SOURCE_SYNC_PORT: '3400' }),
            '3400'
        );
        assert.equal(
            workerSourceSyncPort({
                [mockPortStepVariable]: '100',
                TEST_PARALLEL_INDEX: '0',
            }),
            '3347'
        );
    });

    it('gives each worker its own backend port, so two workers never share one', () => {
        const ports = ['0', '1', '2'].map((index) =>
            workerSourceSyncPort({
                [mockPortStepVariable]: '100',
                TEST_PARALLEL_INDEX: index,
            })
        );
        assert.deepEqual(ports, ['3347', '3447', '3547']);
        assert.equal(
            workerSourceSyncPort({
                SOURCE_SYNC_PORT: '3400',
                [mockPortStepVariable]: '100',
                TEST_PARALLEL_INDEX: '1',
            }),
            '3500'
        );
    });

    it('never lands on a mock port of the same workers', () => {
        const environment = { [mockPortStepVariable]: '100' };
        const used = ['0', '1', '2'].flatMap((index) =>
            ['3210', '3211', '3220', '3221', '3230', '3231'].map((base) =>
                workerMockPort(base, {
                    ...environment,
                    TEST_PARALLEL_INDEX: index,
                })
            )
        );
        for (const index of ['0', '1', '2']) {
            assert.ok(
                !used.includes(
                    workerSourceSyncPort({
                        ...environment,
                        TEST_PARALLEL_INDEX: index,
                    })
                )
            );
        }
    });
});
