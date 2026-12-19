package baf.stasudharam.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

/**
 * Receives the system DownloadManager's completion broadcast for an
 * in-app update download and opens the installer. Declared in the
 * manifest (not registered at runtime) so it still fires when the app
 * process was closed while the download ran.
 */
public class UpdateReceiver extends BroadcastReceiver {

    static final String PREFS = "baf_sta_sudharam_updater";
    static final String KEY_UPDATE_DL_ID = "update_download_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (id != prefs.getLong(KEY_UPDATE_DL_ID, -2)) {
            return;
        }
        prefs.edit().remove(KEY_UPDATE_DL_ID).apply();
        DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            return;
        }
        Uri uri = dm.getUriForDownloadedFile(id);
        if (uri == null) {
            Toast.makeText(context, "Update download failed", Toast.LENGTH_LONG).show();
            return;
        }
        installUpdate(context, uri);
    }

    private void installUpdate(Context context, Uri apkUri) {
        if (
            Build.VERSION.SDK_INT >= 26 &&
            !context.getPackageManager().canRequestPackageInstalls()
        ) {
            Toast.makeText(
                    context,
                    "Allow 'Install unknown apps' for BAF STA SUDHARAM, then tap the downloaded file",
                    Toast.LENGTH_LONG
                )
                .show();
            try {
                Intent settings = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName())
                );
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(settings);
            } catch (Exception ignored) {
            }
            return;
        }
        try {
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
            install.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
            );
            context.startActivity(install);
        } catch (Exception e) {
            Toast.makeText(context, "Could not open the installer: " + e.getMessage(), Toast.LENGTH_LONG)
                .show();
        }
    }
}
