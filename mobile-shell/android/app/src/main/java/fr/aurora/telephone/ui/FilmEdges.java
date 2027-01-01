package fr.aurora.telephone.ui;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.View;

/**
 * Behind the picture of a small player, that same picture with its edges drawn out (APK-MOBILE.md, 4.26). The page and
 * the picture are not drawn by the same hand: under a finger, the hole in the page is ahead by what the finger does in
 * one drawing, and black showed there. Its nearest colours show instead, for as long as it takes the picture to come.
 * Not drawn at rest: they would be seen wherever the page is not, as when the keyboard comes and goes.
 */
final class FilmEdges extends View {
    /** Only its edges are seen, for one drawing, a few dots wide. */
    private static final int WIDTH = 96;
    private static final int HEIGHT = 54;
    /** The film goes on under the finger: its colours are read again. */
    private static final long FRESH_MS = 200;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private final SurfaceView film;
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final Rect picture = new Rect();
    /** The picture goes to the sides of the hole, to its top and its bottom; if not, its own black bars do. */
    private boolean across;
    private boolean down;
    private BitmapShader colours;
    private boolean reading;
    private boolean wanted;
    private long readAt;

    FilmEdges(Context app, SurfaceView film) {
        super(app);
        this.film = film;
        setVisibility(GONE);
    }

    /** The picture is seen through a hole: its colours are kept, for a finger that would move before they are read. */
    void ready() {
        wanted = true;
        read();
    }

    /** The picture is there now, seen through a hole that a finger drags. */
    void behind(Rect place, boolean across, boolean down) {
        picture.set(place);
        this.across = across;
        this.down = down;
        setVisibility(VISIBLE);
        invalidate();
        ready();
    }

    /** No finger any more. */
    void rest() {
        setVisibility(GONE);
    }

    /** No hole any more: nothing of the film is kept. */
    void leave() {
        wanted = false;
        setVisibility(GONE);
        paint.setShader(null);
        colours = null;
        readAt = 0;
    }

    private void read() {
        long now = SystemClock.uptimeMillis();
        if (reading || now - readAt < FRESH_MS) return;
        Bitmap small = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888);
        reading = true;
        readAt = now;
        try {
            PixelCopy.request(film, small, result -> {
                reading = false;
                if (result != PixelCopy.SUCCESS || !wanted) return;
                colours = new BitmapShader(small, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                invalidate();
            }, MAIN);
        } catch (IllegalArgumentException nothingThere) {
            reading = false; // no picture yet: the page's own colour, as before
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (colours == null) return;
        Matrix over = new Matrix();
        over.setRectToRect(new RectF(0, 0, WIDTH, HEIGHT), new RectF(picture), Matrix.ScaleToFit.FILL);
        colours.setLocalMatrix(over);
        paint.setShader(colours);
        // As far as itself on each side: no finger goes further in one drawing.
        int wide = across ? picture.width() : 0;
        int high = down ? picture.height() : 0;
        canvas.drawRect(picture.left - wide, picture.top - high, picture.right + wide, picture.bottom + high, paint);
    }
}
