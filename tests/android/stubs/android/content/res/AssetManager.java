package android.content.res;

import java.io.*;
import java.nio.file.*;

public class AssetManager {
    public static Path assets;
    public InputStream open(String name) throws IOException { return Files.newInputStream(assets.resolve(name)); }
}
