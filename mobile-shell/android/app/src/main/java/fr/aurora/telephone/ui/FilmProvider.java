package fr.aurora.telephone.ui;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.ParcelFileDescriptor;
import android.os.ProxyFileDescriptorCallback;
import android.os.storage.StorageManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.system.ErrnoException;
import android.system.OsConstants;
import android.util.Log;
import android.webkit.WebSettings;

import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.DiagnosticRedactor;
import fr.aurora.telephone.backend.ResumedFilm;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Locale;
import java.util.Set;

/**
 * A film for a player that reads no place it is told ({@link ExternalPlayer}): one that begins there by itself
 * ({@link ResumedFilm}), read as a file. Android keeps Aurora alive for as long as that player has it open. Closed
 * meanwhile, Aurora finds the film again by what its address says; and only that player may read it.
 */
public final class FilmProvider extends ContentProvider {
    /** Longer, and the film goes by its own address: from its beginning, rather than nothing on the screen. */
    private static final int PREPARE_MS = 5_000;
    /** Nobody opened it: the account's place goes back. */
    private static final int UNUSED_MS = 10_000;

    private static Handler reading;
    private static Uri given;
    private static ResumedFilm film;
    /** How many times it is open now. */
    private static int open;

    /**
     * @param lateMp4 the player plays an .mp4 that begins late ({@link ExternalPlayer#playsLateMp4}).
     * @return null when it cannot begin there by itself, or not soon enough. Never on the main thread.
     */
    static Uri prepare(Context context, String url, String title, double startSeconds, boolean lateMp4) {
        ResumedFilm made = make(context, url, startSeconds);
        if (made == null) return null;
        if (!lateMp4 && made.type().endsWith("mp4")) {
            made.close();
            return null;
        }
        String name = (title == null || title.isEmpty() ? "Aurora" : title) + (made.type().endsWith("mp4") ? ".mp4" : ".mkv");
        Uri address = new Uri.Builder().scheme("content").authority(context.getPackageName() + ".film").appendPath(name)
            .appendQueryParameter("url", url).appendQueryParameter("from", String.valueOf(startSeconds)).build();
        keep(address, made);
        reading().postDelayed(() -> {
            if (!isOpen()) made.rest();
        }, UNUSED_MS);
        return address;
    }

    /** Lets the account go, until the film is read. */
    public static void rest() {
        ResumedFilm last = kept(null);
        if (last != null) reading().post(last::rest);
    }

    private static ResumedFilm make(Context context, String url, double startSeconds) {
        ResumedFilm made = new ResumedFilm(url, startSeconds, WebSettings.getDefaultUserAgent(context));
        try {
            if (made.prepare(PREPARE_MS) && isHeard(made.sounds())) return made;
            Log.i(ShellApp.TAG, "film: this one cannot begin at a place");
        } catch (IOException | RuntimeException e) {
            Log.w(ShellApp.TAG, "film: " + DiagnosticRedactor.redact(e.toString()));
        }
        made.close();
        return null;
    }

    /**
     * A player takes its time from the sound. With none, or none this phone decodes, it counts from the film's start, on a
     * picture that waits for its place: 0:21 after 25 s, seen in Photos (31 Dec 2026).
     */
    private static boolean isHeard(Set<String> sounds) {
        for (MediaCodecInfo codec : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (codec.isEncoder()) continue;
            for (String type : codec.getSupportedTypes()) if (sounds.contains(type.toLowerCase(Locale.ROOT))) return true;
        }
        return false;
    }

    private static synchronized void keep(Uri address, ResumedFilm made) {
        if (film != null) film.close();
        given = address;
        film = made;
        open = 0;
    }

    private static synchronized ResumedFilm kept(Uri address) {
        return address == null || address.equals(given) ? film : null;
    }

    private static synchronized boolean isOpen() {
        return open > 0;
    }

    private static synchronized void opened(ResumedFilm one, int more) {
        if (one != film) return;
        open += more;
        if (open == 0) one.rest();
    }

    /** One thread reads the film, for every hand of the player. */
    private static synchronized Handler reading() {
        if (reading == null) {
            HandlerThread thread = new HandlerThread("film-read");
            thread.start();
            reading = new Handler(thread.getLooper());
        }
        return reading;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri address, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        ResumedFilm kept = kept(address);
        if (kept == null) {
            try {
                kept = make(getContext(), address.getQueryParameter("url"), Double.parseDouble(address.getQueryParameter("from")));
            } catch (RuntimeException notOurs) {
                kept = null;
            }
            if (kept == null) throw new FileNotFoundException("This film cannot be read again");
            keep(address, kept);
        }
        ResumedFilm one = kept;
        opened(one, 1);
        try {
            return getContext().getSystemService(StorageManager.class).openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, new ProxyFileDescriptorCallback() {
                @Override
                public long onGetSize() {
                    return one.size();
                }

                @Override
                public int onRead(long offset, int size, byte[] data) throws ErrnoException {
                    try {
                        return one.read(offset, data, size);
                    } catch (IOException | RuntimeException e) {
                        Log.w(ShellApp.TAG, "film: " + DiagnosticRedactor.redact(e.toString()));
                        throw new ErrnoException("read", OsConstants.EIO);
                    }
                }

                @Override
                public void onRelease() {
                    opened(one, -1);
                }
            }, reading());
        } catch (IOException e) {
            opened(one, -1);
            throw new FileNotFoundException(e.getMessage());
        }
    }

    @Override
    public String getType(Uri address) {
        String name = address.getLastPathSegment();
        return name != null && name.endsWith(".mp4") ? "video/mp4" : "video/x-matroska";
    }

    @Override
    public Cursor query(Uri address, String[] asked, String selection, String[] selectionArgs, String sortOrder) {
        MatrixCursor said = new MatrixCursor(asked == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : asked, 1);
        ResumedFilm kept = kept(address);
        said.newRow().add(OpenableColumns.DISPLAY_NAME, address.getLastPathSegment()).add(OpenableColumns.SIZE, kept == null ? null : kept.size())
            .add(MediaStore.MediaColumns.MIME_TYPE, getType(address));
        return said;
    }

    @Override
    public Uri insert(Uri address, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri address, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri address, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
