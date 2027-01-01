package io.github.rph.androidfull;

import android.app.Activity;
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.IOException;

/** One foreground launch. All transitions, including media callbacks, run on the UI thread. */
final class OpeningFilm implements TextureView.SurfaceTextureListener {
    private final Activity activity;
    private final FrameLayout root;
    private final FrameLayout layer;
    private final TextureView image;
    private final Button skip;
    private final TextView waiting;
    private final AudioManager audio;
    private final AudioAttributes soundtrack = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build();
    private final Runnable dismissed;
    private MediaPlayer player;
    private AudioFocusRequest focus;
    private boolean prepared, started, finished, ready, closed;
    private int videoWidth, videoHeight;

    OpeningFilm(Activity activity, FrameLayout root, int background, Runnable dismissed) {
        this.activity = activity;
        this.root = root;
        this.dismissed = dismissed;
        audio = activity.getSystemService(AudioManager.class);
        layer = new FrameLayout(activity);
        layer.setBackgroundColor(background);
        layer.setClickable(true);
        layer.setFocusableInTouchMode(true);
        image = new TextureView(activity);
        image.setOpaque(false);
        image.setSurfaceTextureListener(this);
        layer.addView(image, new FrameLayout.LayoutParams(-1, -1));
        skip = new Button(activity);
        skip.setText("跳过");
        skip.setTextColor(Color.WHITE);
        skip.setTextSize(15);
        skip.setPadding(dp(20), 0, dp(20), 0);
        skip.setMinHeight(dp(48));
        skip.setMinWidth(dp(72));
        skip.setBackground(filmCaption());
        skip.setVisibility(View.GONE);
        skip.setEnabled(false);
        skip.setOnClickListener(v -> { if (ready) close(); });
        layer.addView(skip, new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.RIGHT));
        waiting = new TextView(activity);
        waiting.setText("正在准备书架…");
        waiting.setTextColor(Color.WHITE);
        waiting.setTextSize(14);
        waiting.setPadding(dp(16), dp(8), dp(16), dp(8));
        waiting.setBackground(filmCaption());
        waiting.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        waiting.setVisibility(View.GONE);
        layer.addView(waiting, new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL));
    }

    private GradientDrawable filmCaption() {
        GradientDrawable pill = new GradientDrawable();
        pill.setColor(0xb51a202b);
        pill.setCornerRadius(dp(32));
        pill.setStroke(dp(1), 0x80ffffff);
        return pill;
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    void attach() {
        try (AssetFileDescriptor film = activity.getAssets().openFd("opening/film.mp4")) {
            player = new MediaPlayer();
            player.setAudioAttributes(soundtrack);
            player.setDataSource(film.getFileDescriptor(), film.getStartOffset(), film.getLength());
            player.setOnErrorListener((mp, what, extra) -> { close(); return true; });
            player.setOnPreparedListener(mp -> {
                if (mp != player) return;
                videoWidth = mp.getVideoWidth();
                videoHeight = mp.getVideoHeight();
                if (videoWidth <= 0 || videoHeight <= 0) { close(); return; }
                fitVideo();
                prepared = true;
                startWhenFocused();
            });
            player.setOnCompletionListener(mp -> {
                if (mp != player) return;
                finished = true;
                // Keep the TextureView and its last latched frame, not the decoder or audio focus.
                releaseMedia();
                if (ready) close();
                else waiting.setVisibility(View.VISIBLE);
            });
            root.addView(layer, new FrameLayout.LayoutParams(-1, -1));
            layer.requestFocus();
        } catch (IOException | RuntimeException unavailable) {
            close(); // Media is optional; the existing launch and recovery UI remains underneath.
        }
    }

    void insets(int[] bars) {
        FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) skip.getLayoutParams();
        p.topMargin = bars[0] + dp(12);
        p.rightMargin = bars[1] + dp(16);
        skip.setLayoutParams(p);
        FrameLayout.LayoutParams note = (FrameLayout.LayoutParams) waiting.getLayoutParams();
        note.bottomMargin = bars[2] + dp(24);
        waiting.setLayoutParams(note);
    }

    void libraryReady() {
        if (closed || ready) return;
        ready = true;
        if (finished) { close(); return; }
        skip.setEnabled(true);
        skip.setVisibility(View.VISIBLE);
    }

    void startWhenFocused() {
        if (!prepared || started || closed || player == null || !activity.hasWindowFocus()) return;
        if (audio == null) { close(); return; }
        try {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(soundtrack)
                .setOnAudioFocusChangeListener(change -> { if (change < 0 && !finished) close(); }).build();
            if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { close(); return; }
            started = true;
            player.start(); // A new MediaPlayer plays the original audio at 1x, once.
        } catch (RuntimeException unavailable) { close(); }
    }

    private void fitVideo() {
        int width = image.getWidth(), height = image.getHeight();
        if (videoWidth <= 0 || videoHeight <= 0 || width == 0 || height == 0) return;
        float scale = Math.min((float) width / videoWidth, (float) height / videoHeight);
        Matrix matrix = new Matrix();
        matrix.setScale(scale * videoWidth / width, scale * videoHeight / height, width / 2f, height / 2f);
        image.setTransform(matrix);
    }

    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) {
        if (player == null) return;
        try {
            Surface surface = new Surface(texture);
            try { player.setSurface(surface); } finally { surface.release(); }
            player.prepareAsync();
        } catch (RuntimeException unavailable) { close(); }
    }

    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) { fitVideo(); }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
        releaseMedia();
        root.post(this::close);
        return true;
    }

    private void releaseMedia() {
        if (player != null) {
            player.release();
            player = null;
        }
        if (focus != null) {
            audio.abandonAudioFocusRequest(focus);
            focus = null;
        }
    }

    void close() {
        if (closed) return;
        closed = true;
        skip.setEnabled(false);
        image.setSurfaceTextureListener(null);
        releaseMedia();
        root.removeView(layer);
        dismissed.run();
    }
}
