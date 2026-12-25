// THROWAWAY (window 5): one machine, see ab-temoin.ts.
import { compareWitness } from './ab-temoin';
import { test } from './electron-test-fixtures';

test('@electron Series opened again, five ways (2)', async ({
    dataDir,
    request,
}) => compareWitness(2, dataDir, request));
