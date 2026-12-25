// THROWAWAY (window 7): one machine, see styles-cout.ts.
import { test } from './electron-test-fixtures';
import { priceStylesheets } from './styles-cout';

test('@electron the price of the stylesheets kept (3)', async ({
    dataDir,
    request,
}) => priceStylesheets(3, dataDir, request));
