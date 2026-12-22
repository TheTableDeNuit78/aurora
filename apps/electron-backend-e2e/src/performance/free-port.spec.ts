import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:net';
import { describe, it } from 'node:test';
import { mockPortStepVariable, workerSourceSyncPort } from '../e2e-mock-ports';
import {
    REMOTE_CONTROL_PORT_OFFSETS,
    reserveFreePort,
} from '../support/free-port';

// 3R-E2E-TROIS-INSTABLES-A-6-F4: the remote-control port of an e2e is one of
// its worker's own, never an ephemeral one another worker could take.
const block = (base: number) =>
    REMOTE_CONTROL_PORT_OFFSETS.map((offset) => base + offset);

function hold(port: number): Promise<Server> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(port, () => resolve(server));
    });
}
const release = (servers: Server[]) =>
    Promise.all(
        servers.map((server) => new Promise((resolve) => server.close(resolve)))
    );

describe('The remote-control port of an e2e (3R-E2E-TROIS-INSTABLES-A-6-F4)', () => {
    it('takes it next to the Stalker mock, IPTVnator default (3210) when no port is set', async () => {
        const port = await reserveFreePort({});
        assert.ok(block(3210).includes(port), `${port}`);
    });

    it('moves it with the worker, like the mocks', async () => {
        const port = await reserveFreePort({
            MOCK_PORT: '3240',
            [mockPortStepVariable]: '100',
            TEST_PARALLEL_INDEX: '2',
        });
        assert.ok(block(3440).includes(port), `${port}`);
    });

    it('never hands out an ephemeral port (Windows 49152-65535), whatever the worker', async () => {
        for (const index of ['0', '1', '5', '9']) {
            const port = await reserveFreePort({
                MOCK_PORT: '3250',
                [mockPortStepVariable]: '100',
                TEST_PARALLEL_INDEX: index,
            });
            assert.ok(port < 49152, `${port}`);
        }
    });

    it('never gives two workers of two windows the same ports', () => {
        const all = ['3220', '3230', '3240', '3250'].flatMap((base) =>
            ['0', '1', '2', '3', '4', '5'].flatMap((index) =>
                block(Number(base) + Number(index) * 100)
            )
        );
        assert.equal(new Set(all).size, all.length);
        // nor a web e2e backend of a copy, a TV e2e server, or the source-sync
        // backend left on its default port (3347, + 100 per worker)
        const taken = [
            3343,
            3344,
            3345,
            3353,
            3354,
            3355,
            3363,
            3364,
            3365,
            3373,
            3374,
            3375,
            3420,
            3421,
            3433,
            3434,
            ...['0', '1', '2', '3', '4', '5'].map((index) =>
                Number(
                    workerSourceSyncPort({
                        [mockPortStepVariable]: '100',
                        TEST_PARALLEL_INDEX: index,
                    })
                )
            ),
        ];
        assert.ok(taken.includes(3347) && taken.includes(3847));
        for (const port of taken) {
            assert.ok(!all.includes(port), `${port}`);
        }
    });

    it('turns round: two tests in a row never get the same port', async () => {
        const environment = { MOCK_PORT: '3910' };
        const first = await reserveFreePort(environment);
        const second = await reserveFreePort(environment);
        assert.notEqual(first, second);
        assert.ok(block(3910).includes(first) && block(3910).includes(second));
    });

    it('skips a port something already listens on', async () => {
        const ports = block(3920);
        const free = ports[ports.length - 1];
        const held = await Promise.all(ports.slice(0, -1).map(hold));
        try {
            for (let k = 0; k < ports.length; k++) {
                assert.equal(
                    await reserveFreePort({ MOCK_PORT: '3920' }),
                    free
                );
            }
        } finally {
            await release(held);
        }
    });

    it('says which ports are taken when the whole block is', async () => {
        const ports = block(3930);
        const held = await Promise.all(ports.map(hold));
        try {
            await assert.rejects(
                reserveFreePort({ MOCK_PORT: '3930' }),
                new RegExp(`${ports.join(', ')} are all taken`)
            );
        } finally {
            await release(held);
        }
    });
});
