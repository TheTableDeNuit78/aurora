package fr.aurora.telephone.ui;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.Window;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A small photo in which the page reads a film's own black bars ({@code picture-bars.ts}), for « Agrandie » to cut them
 * and nothing more: of a film Android plays, alone and whole, whatever is over it or off the screen; of a place of the
 * window for a film the page plays, as the PC takes it.
 */
final class FilmPhoto {

    /** Who asked for it; null: there is none. */
    interface Taken {
        void photo(Map<String, Object> photo);
    }

    private interface Camera {
        void shoot(PixelCopy.OnPixelCopyFinishedListener done);
    }

    /** The bars are above and below nearly always: every other line of a 1080p film, and fewer columns. */
    private static final int WIDTH = 320;
    private static final int HEIGHT = 540;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private FilmPhoto() {
    }

    static void of(SurfaceView film, Taken taken) {
        Bitmap photo = blank();
        take(photo, taken, done -> PixelCopy.request(film, photo, done, MAIN));
    }

    static void of(Window window, Rect place, Taken taken) {
        Bitmap photo = blank();
        take(photo, taken, done -> PixelCopy.request(window, place, photo, done, MAIN));
    }

    private static Bitmap blank() {
        return Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888);
    }

    private static void take(Bitmap photo, Taken taken, Camera camera) {
        try {
            camera.shoot(result -> taken.photo(result == PixelCopy.SUCCESS ? said(photo) : null));
        } catch (IllegalArgumentException nothingThere) {
            // No surface: the film has no picture yet, or the window is going.
            taken.photo(null);
        }
    }

    /** One byte a dot, the strongest of its three colours: all the page looks at. */
    private static Map<String, Object> said(Bitmap photo) {
        int[] dots = new int[WIDTH * HEIGHT];
        photo.getPixels(dots, 0, WIDTH, 0, 0, WIDTH, HEIGHT);
        byte[] light = new byte[dots.length];
        for (int i = 0; i < dots.length; i++) {
            int dot = dots[i];
            light[i] = (byte) Math.max(Color.red(dot), Math.max(Color.green(dot), Color.blue(dot)));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("width", WIDTH);
        out.put("height", HEIGHT);
        out.put("light", Base64.encodeToString(light, Base64.NO_WRAP));
        return out;
    }
}
