package fr.aurora.telephone.ui;

import android.util.Log;

import fr.aurora.telephone.ShellApp;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * A copy of what the page keeps (its accounts, its settings, its lists), out of the page's storage
 * (APK-MOBILE.md, 3.25): Android may empty that one without a word when the phone runs out of room, and
 * always refuses a page of an app the right to be spared. The page makes it each time the app is hidden,
 * and asks for it when it opens without what it had (phone-copy.ts). One file, out of every backup: it
 * holds the accounts' passwords, and {@link Vault} seals it (4.4). The page's own storage holds them too, in
 * clear, where no other app can read.
 */
final class SettingsCopy extends PhonePart {
    private static final String FILE = "page-copy";

    SettingsCopy(MainActivity app) {
        super(app);
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        switch (order) {
            case "askCopy":
                File folder = app.getNoBackupFilesDir();
                Reopen.DISK.execute(() -> {
                    String copy = read(folder);
                    app.runOnUiThread(() -> app.tell("copy", copy));
                });
                return true;
            case "keepCopy":
                Object made = args.isEmpty() ? null : args.get(0);
                // On another port, for this time only: that page is not the one opened next.
                if (made instanceof String && !ShellApp.onFallbackPort()) write((String) made);
                return true;
            default:
                return false;
        }
    }

    /** « Effacer les données »: nothing must bring them back. */
    void forget() {
        write(null);
    }

    private void write(String copy) {
        File folder = app.getNoBackupFilesDir();
        Reopen.DISK.execute(() ->
            Reopen.write(folder, FILE, copy == null ? null : sealed(copy.getBytes(StandardCharsets.UTF_8))));
    }

    /** As it is where the phone's vault does not work: without a copy, an emptied page would lose the accounts. */
    private static byte[] sealed(byte[] copy) {
        byte[] sealed = Vault.seal(copy);
        return sealed == null ? copy : sealed;
    }

    /**
     * Null: none was ever made, or the phone lost the key of this one, and the page makes another. Empty, which
     * the page takes for a failure: there is one, not readable now.
     */
    private static String read(File folder) {
        try {
            byte[] kept = Reopen.file(folder, FILE).readFully();
            // Made by an app older than the vault, it is not sealed.
            byte[] copy = Vault.isSealed(kept) ? Vault.open(kept) : kept;
            return copy == null ? null : new String(copy, StandardCharsets.UTF_8);
        } catch (FileNotFoundException e) {
            return null;
        } catch (IOException e) {
            Log.w(ShellApp.TAG, "the page's copy cannot be read", e);
            return "";
        }
    }
}
