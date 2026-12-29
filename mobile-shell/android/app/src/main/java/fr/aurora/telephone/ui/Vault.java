package fr.aurora.telephone.ui;

import android.os.SystemClock;
import android.security.KeyStoreException;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

import fr.aurora.telephone.ShellApp;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Android's vault (APK-MOBILE.md, 4.3): what opens the user's Firebase backup again without its password,
 * which is never kept (phone-vault.ts). One file, sealed by a key that Android holds and never gives, not even
 * to this app: copied elsewhere, the file opens nowhere. On a few phones that key gets lost, by the maker's
 * fault: the page is told there is nothing, and asks for the password again.
 *
 * Android's key only ever seals another one, of 32 bytes, made for that file: in the phone's safe chip, 4 MB
 * take 2.5 s (measured on a Pixel 8, arXiv 2507.07927, table 5), and the app is hidden by then.
 */
final class Vault extends PhonePart {
    private static final String FILE = "vault";
    private static final String STORE = "AndroidKeyStore";
    private static final String KEY = "aurora-vault";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;
    /** First in all that is sealed; no text begins with it. */
    private static final byte SEALED = 1;
    /** Where what it seals begins, after the file's own key. */
    private static final int BOX_AT = 1 + IV_BYTES + KEY_BYTES + TAG_BYTES;
    /** The page waits 3 s for an answer (phone-ask.ts). */
    private static final long PAUSE_MS = 400;

    Vault(MainActivity app) {
        super(app);
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        File folder = app.getNoBackupFilesDir();
        switch (order) {
            case "askVault":
                Reopen.DISK.execute(() -> {
                    try {
                        String held = read(folder);
                        app.runOnUiThread(() -> app.tell("vault", held));
                    } catch (IOException e) {
                        // No answer: the page asks again later, and nothing is taken for lost.
                        Log.w(ShellApp.TAG, "the vault cannot be read now", e);
                    }
                });
                return true;
            case "keepVault":
                Object secret = args.isEmpty() ? null : args.get(0);
                // On another port, for this time only: that page is not the one opened next.
                boolean lasting = !ShellApp.onFallbackPort();
                Reopen.DISK.execute(() -> {
                    boolean kept = lasting && keep(folder, secret instanceof String ? (String) secret : null);
                    app.runOnUiThread(() -> app.tell("vaultKept", kept));
                });
                return true;
            default:
                return false;
        }
    }

    /** « Effacer les données »: nothing must bring it back. */
    void forget() {
        File folder = app.getNoBackupFilesDir();
        Reopen.DISK.execute(() -> {
            Reopen.write(folder, FILE, null);
            dropKey();
        });
    }

    /** True once it reads back as it was given: a vault that fails says so now, not at the next opening. */
    private static boolean keep(File folder, String secret) {
        byte[] sealed = secret == null ? null : seal(secret.getBytes(StandardCharsets.UTF_8));
        Reopen.write(folder, FILE, sealed);
        try {
            return sealed != null && secret.equals(read(folder));
        } catch (IOException e) {
            return false;
        }
    }

    /** Null: nothing in it, or nothing that opens any more. */
    private static String read(File folder) throws IOException {
        try {
            byte[] plain = open(Reopen.file(folder, FILE).readFully());
            return plain == null ? null : new String(plain, StandardCharsets.UTF_8);
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    // ---------------------------------------------------- never on the screen's thread
    static boolean isSealed(byte[] content) {
        return content.length > BOX_AT && content[0] == SEALED;
    }

    /** Null when Android's key does not work, a new one included. */
    static byte[] seal(byte[] plain) {
        byte[] own = new byte[KEY_BYTES];
        new SecureRandom().nextBytes(own);
        for (int attempt = 1; ; attempt++) {
            try {
                byte[] key = encrypt(androidKey(true), own);
                byte[] box = encrypt(new SecretKeySpec(own, "AES"), plain);
                return ByteBuffer.allocate(1 + key.length + box.length).put(SEALED).put(key).put(box).array();
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                Log.w(ShellApp.TAG, "the vault does not close, attempt " + attempt, e);
                if (attempt == 3) return null;
                // Broken twice, another key takes its place; what the one before sealed is lost with it.
                if (attempt == 2 && !passes(e)) dropKey();
                SystemClock.sleep(PAUSE_MS);
            }
        }
    }

    /** Null: the key that sealed it is gone. It throws when Android only cannot open it now. */
    static byte[] open(byte[] sealed) throws IOException {
        if (!isSealed(sealed)) return null;
        for (int attempt = 1; ; attempt++) {
            try {
                Key key = androidKey(false);
                if (key == null) return null;
                byte[] own = decrypt(key, sealed, 1, BOX_AT);
                return decrypt(new SecretKeySpec(own, "AES"), sealed, BOX_AT, sealed.length);
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                Log.w(ShellApp.TAG, "the vault does not open, attempt " + attempt, e);
                if (attempt == 3) {
                    if (passes(e)) throw new IOException("the phone's keys are busy", e);
                    return null;
                }
                SystemClock.sleep(PAUSE_MS);
            }
        }
    }

    /** Android is busy, or has no room left: its key is still good. */
    private static boolean passes(Throwable e) {
        for (; e != null; e = e.getCause()) {
            if (e instanceof KeyStoreException) return ((KeyStoreException) e).isTransientFailure();
        }
        return false;
    }

    /** A new number each time, put first: the cipher draws it. */
    private static byte[] encrypt(Key key, byte[] plain) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] box = cipher.doFinal(plain);
        return ByteBuffer.allocate(IV_BYTES + box.length).put(cipher.getIV()).put(box).array();
    }

    private static byte[] decrypt(Key key, byte[] sealed, int from, int to) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BYTES * 8, sealed, from, IV_BYTES));
        return cipher.doFinal(sealed, from + IV_BYTES, to - from - IV_BYTES);
    }

    private static Key androidKey(boolean make) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        Key key = store.getKey(KEY, null);
        if (key != null || !make) return key;
        KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        maker.init(new KeyGenParameterSpec.Builder(KEY,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(KEY_BYTES * 8)
            .build());
        return maker.generateKey();
    }

    private static void dropKey() {
        try {
            KeyStore store = KeyStore.getInstance(STORE);
            store.load(null);
            store.deleteEntry(KEY);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            Log.w(ShellApp.TAG, "the vault's key stays", e);
        }
    }
}
