package app.lectern.mobile.poc;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Pedido ao Lectern do computador, na rede local (ver core/pc-link.js: tudo já vai assinado e volta cifrado).
// A página é https e o WebView barra endereços http; em vez de liberar isso para o app inteiro, só este plugin fala
// com o computador, e só com endereços de rede local.
@CapacitorPlugin(name = "PcLink")
public class PcPlugin extends Plugin {
    private static final int CONNECT_MS = 2500;
    private static final int MAX_BODY = 32 * 1024 * 1024;
    private static final String LAN = "(10|127)(\\.\\d{1,3}){3}|192\\.168(\\.\\d{1,3}){2}|172\\.(1[6-9]|2\\d|3[01])(\\.\\d{1,3}){2}";
    // Fora da fila dos plugins: um computador desligado não pode segurar o resto do app enquanto o tempo não esgota.
    private final ExecutorService pool = Executors.newFixedThreadPool(6);

    @PluginMethod
    public void get(PluginCall call) {
        String host = call.getString("host", ""), path = call.getString("path", "");
        int port = call.getInt("port", 0), timeout = Math.max(1000, Math.min(60000, call.getInt("timeout", 15000)));
        if (host == null || !host.matches(LAN) || port < 1 || port > 65535 || path == null || !path.matches("/[A-Za-z0-9%/._?=&-]{1,400}")) { call.reject("endereco"); return; }
        pool.execute(() -> {
            try (Socket s = new Socket()) {
                s.setTcpNoDelay(true);
                s.connect(new InetSocketAddress(host, port), CONNECT_MS);
                s.setSoTimeout(timeout);
                s.getOutputStream().write(("GET " + path + " HTTP/1.1\r\nHost: " + host + ":" + port + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(s.getInputStream(), 64 * 1024));
                String[] first = line(in).split(" ");
                if (first.length < 2) throw new IOException("resposta");
                int status = Integer.parseInt(first[1]), len = 0;
                for (String h = line(in); !h.isEmpty(); h = line(in)) if (h.toLowerCase(Locale.ROOT).startsWith("content-length:")) len = Integer.parseInt(h.substring(15).trim());
                if (len < 0 || len > MAX_BODY) throw new IOException("tamanho");
                byte[] body = new byte[len];
                in.readFully(body);
                JSObject r = new JSObject();
                r.put("status", status);
                r.put("data", Base64.encodeToString(body, Base64.NO_WRAP));
                call.resolve(r);
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        });
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c = in.read(); c != '\n'; c = in.read()) {
            if (c < 0 || b.size() > 8192) throw new IOException("resposta");
            if (c != '\r') b.write(c);
        }
        return b.toString("US-ASCII");
    }

    @Override
    protected void handleOnDestroy() { pool.shutdownNow(); }
}
