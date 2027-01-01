package io.github.rph.androidfull;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

/** A bounded background window, independent of the lifetime of the host request. */
public final class TurnKeepAliveService extends Service {
    private static final String TAG = "RPHTurnKeepAlive";
    private static final String CHANNEL_ID = "rph_turn_keepalive";
    private static final int NOTIFICATION_ID = 2701;
    private static final long MAX_WAKE_LOCK_MS = 180_000L;

    public static final String ACTION_START = "io.github.rph.androidfull.ACTION_TURN_START";
    public static final String ACTION_STOP = "io.github.rph.androidfull.ACTION_TURN_STOP";
    // Leave headroom before the Android shortService deadline; older releases have no onTimeout.
    private static final long STOP_AFTER_MS = 170_000L;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable deadline = this::stopKeepAlive;
    private boolean started;

    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (!ACTION_START.equals(action)) {
            stopKeepAlive();
            return START_NOT_STICKY;
        }
        if (started) return START_NOT_STICKY;
        started = true;
        handler.postDelayed(deadline, STOP_AFTER_MS);
        try {
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            acquireWakeLock();
        } catch (RuntimeException error) {
            Log.e(TAG, "TURN_KEEPALIVE_START_FAILED", error);
            stopKeepAlive();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId) {
        Log.w(TAG, "TURN_KEEPALIVE_TIMEOUT startId=" + startId);
        stopKeepAlive();
    }

    public void onTimeout(int startId, int fgsType) {
        Log.w(TAG, "TURN_KEEPALIVE_TIMEOUT startId=" + startId + " fgsType=" + fgsType);
        stopKeepAlive();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(deadline);
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "剧情生成临时保活",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("仅在模型生成剧情回复期间短暂保活，回复完成后自动关闭。");
        channel.setShowBadge(false);
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        return builder
            .setContentTitle("Roleplay Harness")
            .setContentText("正在生成剧情回复…")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rph:TurnKeepAlive");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(MAX_WAKE_LOCK_MS);
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "WAKE_LOCK_ACQUIRE_FAILED", error);
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "WAKE_LOCK_RELEASE_FAILED", error);
        }
    }

    private void stopKeepAlive() {
        handler.removeCallbacks(deadline);
        releaseWakeLock();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (RuntimeException ignored) {
        }
        stopSelf();
    }
}
