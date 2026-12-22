import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { waitForLocalStorageOnDisk } from '../support/local-storage-on-disk';

it('sees the text once a journal or a table holds it, in either encoding, and fails at its limit', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'local-storage-on-disk-'));
    const leveldb = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    const journal = join(leveldb, '000003.log');
    try {
        mkdirSync(leveldb, { recursive: true });
        // LevelDB's own diary (`LOG`) is not the journal.
        appendFileSync(join(leveldb, 'LOG'), 'later');
        appendFileSync(journal, Buffer.from('\u0001before', 'latin1'));
        await assert.rejects(
            waitForLocalStorageOnDisk(dataDir, 'later', 60),
            /still lacks "later" on disk after 60 ms/
        );

        const waiting = waitForLocalStorageOnDisk(dataDir, 'later', 2000);
        appendFileSync(journal, Buffer.from('\u0001{"r":"later"}', 'latin1'));
        await waiting;

        appendFileSync(journal, Buffer.from('été wide', 'utf16le'));
        await waitForLocalStorageOnDisk(dataDir, 'wide', 0);

        // A full journal moves into a table; one that cannot be read (deleted
        // since the listing: here a folder) does not stop the search.
        mkdirSync(join(leveldb, '000001.log'));
        appendFileSync(join(leveldb, '000005.ldb'), '\u0001moved');
        await waitForLocalStorageOnDisk(dataDir, 'moved', 0);
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
});
