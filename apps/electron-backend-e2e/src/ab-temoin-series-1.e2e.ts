// THROWAWAY (window 5): one machine, see ab-temoin.ts.
import { compareWitness } from './ab-temoin';
import { test } from './electron-test-fixtures';

test('@electron Series opened again, five ways (1)', async ({
    dataDir,
    request,
}) => compareWitness(1, dataDir, request));
