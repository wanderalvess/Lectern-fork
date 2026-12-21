package app.lectern.mobile.poc;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.StatFs;
import android.util.Base64;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.RandomAccessFile;

// Vídeos e áudios baixados para ver sem internet. Ficam na pasta do app (sai ao desinstalar, não precisa de permissão).
// Quem baixa é a página (o Telegram roda no WebView); aqui só gravamos os pedaços e informamos tamanhos e espaço livre.
// O player toca o arquivo pelo mesmo endereço do streaming: o Service Worker pede os trechos e a página lê daqui (read).
@CapacitorPlugin(name = "Downloads")
public class DownloadsPlugin extends Plugin {
    private File dir() {
        File base = getContext().getExternalFilesDir("downloads");
        if (base == null) base = new File(getContext().getFilesDir(), "downloads");
        if (!base.exists()) base.mkdirs();
        return base;
    }

    // Só nomes simples, sem pastas: o JS monta "<canal>_<id>.<ext>".
    private File file(PluginCall call) {
        String n = call.getString("name", "");
        if (n == null || n.isEmpty() || !n.matches("[A-Za-z0-9._-]+")) return null;
        return new File(dir(), n);
    }

    @PluginMethod
    public void dir(PluginCall call) {
        JSObject r = new JSObject();
        r.put("path", dir().getAbsolutePath());
        call.resolve(r);
    }

    // Grava `data` (base64) a partir de `offset`, cortando o que houver depois (retomar descarta um pedaço pela metade).
    @PluginMethod
    public void write(PluginCall call) {
        File f = file(call);
        if (f == null) { call.reject("nome"); return; }
        try (RandomAccessFile raf = new RandomAccessFile(f, "rw")) {
            byte[] bytes = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            long off = call.getData().optLong("offset", 0L); // getLong() devolve o padrão (0) para números inteiros do JS
            raf.setLength(off);
            raf.seek(off);
            raf.write(bytes);
            JSObject r = new JSObject();
            r.put("size", raf.length());
            call.resolve(r);
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    // Lê `length` bytes a partir de `offset` (base64). O player toca o arquivo baixado por aqui, via Service Worker:
    // o servidor de arquivos do Capacitor não respeita o início do trecho pedido (Range), então pular no vídeo falharia.
    @PluginMethod
    public void read(PluginCall call) {
        File f = file(call);
        if (f == null || !f.exists()) { call.reject("nao existe"); return; }
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            long off = call.getData().optLong("offset", 0L); // getLong() devolve o padrão (0) para números inteiros do JS
            int len = (int) Math.max(0, Math.min(call.getInt("length", 512 * 1024), raf.length() - off));
            byte[] buf = new byte[len];
            raf.seek(off);
            raf.readFully(buf);
            JSObject r = new JSObject();
            r.put("data", Base64.encodeToString(buf, Base64.NO_WRAP));
            r.put("size", raf.length());
            call.resolve(r);
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod
    public void stat(PluginCall call) {
        File f = file(call);
        JSObject r = new JSObject();
        r.put("exists", f != null && f.exists());
        r.put("size", f != null && f.exists() ? f.length() : 0);
        r.put("path", f != null ? f.getAbsolutePath() : "");
        call.resolve(r);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        File f = file(call);
        if (f != null && f.exists()) f.delete();
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray a = new JSArray();
        File[] fs = dir().listFiles();
        if (fs != null) for (File f : fs) {
            JSObject o = new JSObject();
            o.put("name", f.getName());
            o.put("size", f.length());
            a.put(o);
        }
        JSObject r = new JSObject();
        r.put("files", a);
        call.resolve(r);
    }

    @PluginMethod
    public void space(PluginCall call) {
        StatFs s = new StatFs(dir().getAbsolutePath());
        JSObject r = new JSObject();
        r.put("free", s.getAvailableBytes());
        r.put("total", s.getTotalBytes());
        call.resolve(r);
    }

    // Notificação "Baixando..." que mantém o app vivo com a tela apagada. `on` = false encerra.
    @PluginMethod
    public void keep(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), DownloadService.class);
            if (!call.getBoolean("on", false)) { getContext().stopService(i); call.resolve(); return; }
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && getActivity() != null) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 72);
            }
            i.putExtra("title", call.getString("title", ""));
            i.putExtra("text", call.getString("text", ""));
            i.putExtra("pct", call.getInt("pct", -1));
            ContextCompat.startForegroundService(getContext(), i);
        } catch (Exception ignored) { }
        call.resolve();
    }
}
