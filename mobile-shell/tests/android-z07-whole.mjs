/** What the long tests of this machine wrote, whole, one piece of it (window 8, 1 Jan 2027): never committed to master. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const file = join(tmpdir(), 'aurora-a55-entier.txt');
if (!existsSync(file)) throw new Error('Nothing was kept by the tests before.');
const text = readFileSync(file);
const packed = brotliCompressSync(text).toString('base64');
const pieces = Math.ceil(packed.length / 3500);
const id = createHash('sha256').update(text).digest('hex').slice(0, 8);
console.log(`SEEN paquet ${id} 4/${pieces} : ${packed.slice(10500, 14000) || 'rien'}`);
if (4 === 7 && pieces > 7) throw new Error(`${pieces} pieces, and only 7 places.`);
