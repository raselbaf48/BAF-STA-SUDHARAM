package baf.stasudharam.app;

import android.Manifest;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.media.AudioAttributes;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.Locale;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.io.OutputStream;

/**
 * BAF STATION SUDHARAM Android shell.
 *
 * The WebView cannot save blob: downloads by itself, so this activity
 * exposes a bridge, `window.OfficeMateDownloader`, to the web app:
 *
 *   saveBase64File(base64, filename, mimeType)
 *       Writes an exported file into the device's public Downloads folder
 *       through MediaStore, confirms with a toast, and posts a
 *       "Download complete" notification (tap to open the file).
 *
 *   getVersionCode()
 *       Returns the installed app's versionCode so the web app can compare
 *       it with the latest version published on the website.
 *
 *   downloadUpdate(apkUrl)
 *       Downloads the new APK with the system DownloadManager (progress
 *       shows in the notification bar) and opens the installer when the
 *       download finishes — in-app version updates.
 *
 *   setLauncherOffice(office)
 *       Kept for bridge compatibility with the shared web code;
 *       this is a single-office app, so it is a no-op and the
 *       launcher identity always stays "BAF STATION SUDHARAM".
 *
 *   getDistributionChannel()
 *       "play" for the Google Play build (Play updates the app itself,
 *       so the web app skips its own update prompt), "direct" otherwise.
 */
public class MainActivity extends BridgeActivity {

    // Set to true only for the Google Play (AAB) build. The Play build
    // also drops the REQUEST_INSTALL_PACKAGES permission from the
    // manifest — Play does not allow it for this kind of app, and Play
    // delivers updates automatically.
    private static final boolean PLAY_BUILD = false;

    private static final String CHANNEL_ID = "baf_sta_sudharam_downloads";
    private static final String PREFS = "baf_sta_sudharam_updater";
    private static final String KEY_UPDATE_DL_ID = "update_download_id";

    // Native text-to-speech for Live Match voice announcements. WebView
    // speechSynthesis is silent on many Android devices, so the web app
    // calls window.OfficeMateDownloader.speak(text) instead.
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile String pendingSpeak = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new DownloaderBridge(), "OfficeMateDownloader");
            // No visible side scrollbar (CSS alone cannot hide the
            // Android WebView overlay scrollbar).
            getBridge().getWebView().setVerticalScrollBarEnabled(false);
            getBridge().getWebView().setHorizontalScrollBarEnabled(false);
            getBridge().getWebView().setScrollbarFadingEnabled(true);
        }
        requestStartupPermissions();
        try {
            tts = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    int r = tts.setLanguage(Locale.US);
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        tts.setLanguage(Locale.ENGLISH);
                    }
                    // Slow, clear announcements over the media stream
                    // (full speaker volume, not the quieter notification
                    // stream some engines default to).
                    tts.setSpeechRate(0.85f);
                    tts.setPitch(0.8f);
                    try {
                        tts.setAudioAttributes(
                            new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        );
                    } catch (Exception ignored2) {
                    }
                    // Prefer the highest-quality offline English voice.
                    try {
                        Voice best = null;
                        for (Voice v : tts.getVoices()) {
                            if (v.getLocale() != null
                                && Locale.ENGLISH.getLanguage().equals(v.getLocale().getLanguage())
                                && !v.isNetworkConnectionRequired()
                                && (best == null || v.getQuality() > best.getQuality())) {
                                best = v;
                            }
                        }
                        if (best != null) tts.setVoice(best);
                    } catch (Exception ignored2) {
                    }
                    // Re-apply after setVoice (voice selection can reset rate/pitch)
                    tts.setSpeechRate(0.85f);
                    tts.setPitch(0.75f);
                    ttsReady = true;
                    if (pendingSpeak != null) { String t = pendingSpeak; pendingSpeak = null; speakNative(t); }
                }
            });
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        try {
            if (tts != null) { tts.stop(); tts.shutdown(); }
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    /**
     * Ask for the permissions the app needs right when it opens, so the
     * user can allow them once: "Install unknown apps" (needed for in-app
     * version updates) and notifications (needed to show downloads in the
     * notification bar). Once granted, nothing is asked again. The install
     * permission is a settings screen rather than a dialog, so it goes
     * first and alone; the notification dialog is asked on a later launch
     * or at the first download.
     */
    private void requestStartupPermissions() {
        if (
            !PLAY_BUILD &&
            Build.VERSION.SDK_INT >= 26 &&
            !getPackageManager().canRequestPackageInstalls()
        ) {
            showToast("Allow 'Install unknown apps' so BAF STATION SUDHARAM can install its updates");
            try {
                Intent settings = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())
                );
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(settings);
            } catch (Exception ignored) {
            }
            return;
        }
        if (
            Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 7001);
        }
    }

    private void notifyDownloaded(String filename, Uri uri, String mimeType) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) {
                return;
            }
            if (Build.VERSION.SDK_INT >= 26) {
                nm.createNotificationChannel(
                    new NotificationChannel(CHANNEL_ID, "Downloads", NotificationManager.IMPORTANCE_DEFAULT)
                );
            }
            if (
                Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                    PackageManager.PERMISSION_GRANTED
            ) {
                // Ask once; the toast still confirms this download, and
                // notifications appear from the next download onward.
                requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 7001);
                return;
            }
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mimeType);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent pi = PendingIntent.getActivity(
                this,
                filename.hashCode(),
                view,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("Download complete")
                .setContentText(filename)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();
            nm.notify(filename.hashCode(), notification);
        } catch (Exception ignored) {
        }
    }

    private boolean speakNative(String text) {
        try {
            if (tts == null) return false;
            tts.setSpeechRate(0.85f);
            tts.setPitch(0.75f);
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, android.media.AudioManager.STREAM_MUSIC);
            String[] longParts = text.split("\\.{6,}");
            boolean first = true;
            int ok = TextToSpeech.SUCCESS;
            for (int i = 0; i < longParts.length; i++) {
                if (i > 0) tts.playSilentUtterance(900, TextToSpeech.QUEUE_ADD, "gap-long-" + i);
                String[] shortParts = longParts[i].split("\\.{3,5}");
                for (int j = 0; j < shortParts.length; j++) {
                    if (j > 0) tts.playSilentUtterance(450, TextToSpeech.QUEUE_ADD, "gap-short-" + i + "-" + j);
                    String part = shortParts[j].trim();
                    if (part.isEmpty()) continue;
                    int mode = first ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
                    first = false;
                    ok = tts.speak(part, mode, params, "live-announce-" + i + "-" + j);
                }
            }
            return ok == TextToSpeech.SUCCESS;
        } catch (Exception e) { return false; }
    }

    public class DownloaderBridge {

        @JavascriptInterface
        public void saveBase64File(String base64, String filename, String mimeType) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String mime =
                    mimeType != null && !mimeType.isEmpty()
                        ? mimeType
                        : "application/octet-stream";
                ContentResolver resolver = getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IllegalStateException("Could not create the file");
                }
                OutputStream out = resolver.openOutputStream(uri);
                if (out == null) {
                    throw new IllegalStateException("Could not open the file");
                }
                out.write(bytes);
                out.close();
                showToast("Saved to Downloads: " + filename);
                notifyDownloaded(filename, uri, mime);
            } catch (Exception e) {
                showToast("Download failed: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public boolean speak(String text) {
            try {
                if (text == null || text.isEmpty()) return false;
                if (tts == null || !ttsReady) { pendingSpeak = text; return true; }
                return speakNative(text);
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public int getVersionCode() {
            try {
                if (Build.VERSION.SDK_INT >= 28) {
                    return (int) getPackageManager()
                        .getPackageInfo(getPackageName(), 0)
                        .getLongVersionCode();
                }
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (Exception e) {
                return 0;
            }
        }

        @JavascriptInterface
        public String getVersionName() {
            try {
                String name = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                return name != null ? name : "";
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void setLauncherOffice(String office) {
            // Single-office app: launcher name/icon never change.
        }

        @JavascriptInterface
        public String getDistributionChannel() {
            return PLAY_BUILD ? "play" : "direct";
        }

        @JavascriptInterface
        public void downloadUpdate(String apkUrl) {
            if (PLAY_BUILD) {
                // Play Store build: updates arrive through Google Play.
                showToast("Updates are delivered by Google Play");
                return;
            }
            try {
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                if (dm == null) {
                    showToast("Download manager unavailable");
                    return;
                }
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(apkUrl));
                request.setTitle("BAF STATION SUDHARAM update");
                request.setDescription("Downloading the new BAF STATION SUDHARAM version");
                request.setMimeType("application/vnd.android.package-archive");
                request.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                );
                request.setDestinationInExternalPublicDir(
                    Environment.DIRECTORY_DOWNLOADS,
                    "BAF-STA-SUDHARAM.apk"
                );
                long id = dm.enqueue(request);
                getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putLong(KEY_UPDATE_DL_ID, id)
                    .apply();
                showToast("Update downloading — see the notification bar");
            } catch (Exception e) {
                showToast("Update failed: " + e.getMessage());
            }
        }
    }

    private void showToast(final String message) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show());
    }
}
