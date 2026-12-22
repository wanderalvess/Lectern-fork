package app.lectern.mobile.poc;

import android.content.res.Configuration;
import android.os.Bundle;

import androidx.lifecycle.Lifecycle;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PipPlugin.class);
        registerPlugin(NetPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(AudioKeepPlugin.class);
        registerPlugin(PhotoPlugin.class);
        registerPlugin(DownloadsPlugin.class);
        registerPlugin(PcPlugin.class);
        super.onCreate(savedInstanceState);
    }

    private PipPlugin pip() {
        if (getBridge() == null) return null;
        PluginHandle h = getBridge().getPlugin("Pip");
        return h == null ? null : (PipPlugin) h.getInstance();
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        PipPlugin p = pip();
        if (p != null) p.onUserLeave();
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration newConfig) {
        super.onPictureInPictureModeChanged(inPip, newConfig);
        PipPlugin p = pip();
        if (p == null) return;
        // Ao fechar a miniatura (X ou arrastar para fora) a Activity já está parada; ao expandir, continua visível.
        boolean closed = !inPip && !getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
        p.onModeChanged(inPip, closed);
    }
}
