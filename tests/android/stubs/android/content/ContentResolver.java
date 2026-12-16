package android.content;

import android.net.Uri;
import java.io.*;

public class ContentResolver {
    public final ByteArrayOutputStream data = new ByteArrayOutputStream();
    public OutputStream openOutputStream(Uri uri, String mode) {
        assert mode.equals("wt") && uri.getScheme().equals("content");
        return data;
    }
}
