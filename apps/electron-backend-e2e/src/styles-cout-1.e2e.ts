// THROWAWAY (window 7): one machine, see styles-cout.ts.
import { test } from './electron-test-fixtures';
import { priceStylesheets } from './styles-cout';

test('@electron the price of the stylesheets kept (1)', async ({
    dataDir,
    request,
}) => priceStylesheets(1, dataDir, request));
