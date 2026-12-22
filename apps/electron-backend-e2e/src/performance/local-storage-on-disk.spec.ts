import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { waitForLocalStorageOnDisk } from '../support/local-storage-on-disk';

it('sees the text once the journal holds it, in either encoding, and gives up at its limit', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'local-storage-on-disk-'));
    const leveldb = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    const journal = join(leveldb, '000003.log');
    try {
        mkdirSync(leveldb, { recursive: true });
        // LevelDB's own diary (`LOG`) is not the journal.
        appendFileSync(join(leveldb, 'LOG'), 'later');
        appendFileSync(journal, Buffer.from('\u0001before', 'latin1'));
        assert.equal(
            await waitForLocalStorageOnDisk(dataDir, 'later', 60),
            false
        );

        const waiting = waitForLocalStorageOnDisk(dataDir, 'later');
        appendFileSync(journal, Buffer.from('\u0001{"r":"later"}', 'latin1'));
        assert.equal(await waiting, true);

        appendFileSync(journal, Buffer.from('été wide', 'utf16le'));
        assert.equal(await waitForLocalStorageOnDisk(dataDir, 'wide', 0), true);
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
});
