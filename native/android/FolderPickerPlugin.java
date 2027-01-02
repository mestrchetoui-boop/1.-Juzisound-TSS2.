package com.juzisound.tss2;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.Locale;

/**
 * Native Android SAF Directory & Random-Access Slice Reader for Juzisound TSS-2.
 * Supports reading 1GB+ Korg Kronos .ZIP/.SET archives and uncompressed folders via
 * seekable byte-range reads (readSliceBase64) so RAM usage stays under a few megabytes
 * on low-RAM Android devices without ever loading the full archive into memory.
 */
@CapacitorPlugin(name = "FolderPicker")
public class FolderPickerPlugin extends Plugin {

    private static final int MAX_SLICE_BYTES = 4 * 1024 * 1024; // 4MB max per IPC slice

    private static boolean isSupportedExt(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".kmp")
            || lower.endsWith(".ksf")
            || lower.endsWith(".wav")
            || lower.endsWith(".pcm")
            || lower.endsWith(".pcg")
            || lower.endsWith(".ksc")
            || lower.endsWith(".prf")
            || lower.endsWith(".kst")
            || lower.endsWith(".sf2")
            || lower.endsWith(".instrument")
            || lower.endsWith(".nki")
            || lower.endsWith(".nkm")
            || lower.endsWith(".ncw")
            || lower.endsWith(".nkx")
            || lower.endsWith(".aif")
            || lower.endsWith(".aiff")
            || lower.endsWith(".ogg")
            || lower.endsWith(".mp3")
            || lower.endsWith(".zip")
            || lower.endsWith(".set");
    }

    @PluginMethod
    public void getFileInfo(PluginCall call) {
        String rawPath = call.getString("path");
        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("File path or URI is required.");
            return;
        }

        getBridge().execute(() -> {
            try {
                String name = "archive";
                long size = 0;

                if (rawPath.startsWith("content://")) {
                    Uri uri = Uri.parse(rawPath);
                    ContentResolver resolver = getContext().getContentResolver();
                    try (Cursor cursor = resolver.query(
                        uri,
                        new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                        null,
                        null,
                        null
                    )) {
                        if (cursor != null && cursor.moveToFirst()) {
                            int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                            int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                            if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                                name = cursor.getString(nameIdx);
                            }
                            if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                                size = cursor.getLong(sizeIdx);
                            }
                        }
                    }
                    if (size <= 0) {
                        try (ParcelFileDescriptor pfd = resolver.openFileDescriptor(uri, "r")) {
                            if (pfd != null) {
                                size = pfd.getStatSize();
                            }
                        } catch (Exception ignored) {
                        }
                    }
                } else {
                    String cleanPath = rawPath.startsWith("file://")
                        ? Uri.parse(rawPath).getPath()
                        : rawPath;
                    File f = new File(cleanPath != null ? cleanPath : rawPath);
                    if (!f.exists()) {
                        call.reject("File does not exist.");
                        return;
                    }
                    name = f.getName();
                    size = f.length();
                }

                JSObject result = new JSObject();
                result.put("name", name);
                result.put("size", size);
                result.put("path", rawPath);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to get file info: " + e.getMessage(), e);
            }
        });
    }

    /**
     * Reads ONLY [offset, offset + length) bytes from a SAF content:// URI or file:// path
     * using FileChannel.position(offset) / RandomAccessFile.seek(offset).
     * Never loads the whole file into memory.
     */
    @PluginMethod
    public void readSliceBase64(PluginCall call) {
        String rawPath = call.getString("path");
        Double offsetDouble = call.getDouble("offset", 0.0);
        Integer lengthObj = call.getInt("length", 0);

        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("File path or URI is required.");
            return;
        }
        long offset = offsetDouble != null ? Math.max(0L, offsetDouble.longValue()) : 0L;
        int requestedLen = lengthObj != null ? lengthObj : 0;
        if (requestedLen <= 0) {
            JSObject empty = new JSObject();
            empty.put("data", "");
            empty.put("bytesRead", 0);
            call.resolve(empty);
            return;
        }
        final int length = Math.min(requestedLen, MAX_SLICE_BYTES);

        getBridge().execute(() -> {
            try {
                byte[] out;
                int bytesRead = 0;

                if (rawPath.startsWith("content://")) {
                    Uri uri = Uri.parse(rawPath);
                    ContentResolver resolver = getContext().getContentResolver();
                    boolean channelSucceeded = false;
                    byte[] tmp = new byte[length];

                    try (ParcelFileDescriptor pfd = resolver.openFileDescriptor(uri, "r")) {
                        if (pfd != null) {
                            try (FileInputStream fis = new FileInputStream(pfd.getFileDescriptor());
                                 FileChannel ch = fis.getChannel()) {
                                ch.position(offset);
                                ByteBuffer bb = ByteBuffer.wrap(tmp);
                                while (bb.hasRemaining()) {
                                    int n = ch.read(bb);
                                    if (n < 0) break;
                                    bytesRead += n;
                                }
                                channelSucceeded = true;
                            }
                        }
                    } catch (Exception ignored) {
                        // Fallback to InputStream skip() for non-seekable virtual DocumentProviders
                    }

                    if (!channelSucceeded) {
                        bytesRead = 0;
                        try (InputStream in = resolver.openInputStream(uri)) {
                            if (in == null) {
                                call.reject("Could not open input stream.");
                                return;
                            }
                            long remainingSkip = offset;
                            while (remainingSkip > 0) {
                                long skipped = in.skip(remainingSkip);
                                if (skipped > 0) {
                                    remainingSkip -= skipped;
                                } else {
                                    int single = in.read();
                                    if (single < 0) break;
                                    remainingSkip -= 1;
                                }
                            }
                            while (bytesRead < length) {
                                int n = in.read(tmp, bytesRead, length - bytesRead);
                                if (n < 0) break;
                                bytesRead += n;
                            }
                        }
                    }

                    if (bytesRead == length) {
                        out = tmp;
                    } else {
                        out = new byte[bytesRead];
                        System.arraycopy(tmp, 0, out, 0, bytesRead);
                    }
                } else {
                    String cleanPath = rawPath.startsWith("file://")
                        ? Uri.parse(rawPath).getPath()
                        : rawPath;
                    File f = new File(cleanPath != null ? cleanPath : rawPath);
                    byte[] tmp = new byte[length];
                    try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                        raf.seek(offset);
                        while (bytesRead < length) {
                            int n = raf.read(tmp, bytesRead, length - bytesRead);
                            if (n < 0) break;
                            bytesRead += n;
                        }
                    }
                    if (bytesRead == length) {
                        out = tmp;
                    } else {
                        out = new byte[bytesRead];
                        System.arraycopy(tmp, 0, out, 0, bytesRead);
                    }
                }

                String encoded = Base64.encodeToString(out, Base64.NO_WRAP);
                JSObject result = new JSObject();
                result.put("data", encoded);
                result.put("bytesRead", bytesRead);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to read file slice: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void listDirectory(PluginCall call) {
        String rawPath = call.getString("path");
        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("Directory path or URI is required.");
            return;
        }

        getBridge().execute(() -> {
            try {
                JSArray files = new JSArray();
                String folderName = "Folder";

                if (rawPath.startsWith("content://")) {
                    Uri treeUri = Uri.parse(rawPath);
                    try {
                        getContext().getContentResolver().takePersistableUriPermission(
                            treeUri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        );
                    } catch (SecurityException ignored) {
                        // Temporary read grant is already active for the current session
                    }

                    DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
                    if (root == null || !root.exists()) {
                        call.reject("Cannot access selected directory URI.");
                        return;
                    }
                    if (root.getName() != null && !root.getName().isEmpty()) {
                        folderName = root.getName();
                    }
                    walkDocumentFile(root, folderName, files, 0);
                } else {
                    String cleanPath = rawPath.startsWith("file://")
                        ? Uri.parse(rawPath).getPath()
                        : rawPath;
                    File rootDir = new File(cleanPath != null ? cleanPath : rawPath);
                    if (!rootDir.exists() || !rootDir.isDirectory()) {
                        call.reject("Directory does not exist.");
                        return;
                    }
                    folderName = rootDir.getName();
                    walkJavaFile(rootDir, folderName, files, 0);
                }

                JSObject result = new JSObject();
                result.put("folderName", folderName);
                result.put("files", files);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to read directory: " + e.getMessage(), e);
            }
        });
    }

    private void walkDocumentFile(DocumentFile dir, String relPrefix, JSArray out, int depth) {
        if (depth > 8) return;
        DocumentFile[] children = dir.listFiles();
        if (children == null) return;

        for (DocumentFile child : children) {
            String name = child.getName();
            if (name == null || name.startsWith(".")) continue;
            if (child.isDirectory()) {
                if ("__MACOSX".equals(name)) continue;
                walkDocumentFile(child, relPrefix + "/" + name, out, depth + 1);
            } else if (child.isFile() && isSupportedExt(name)) {
                JSObject obj = new JSObject();
                obj.put("name", name);
                obj.put("path", child.getUri().toString());
                obj.put("relativePath", relPrefix + "/" + name);
                obj.put("size", child.length());
                out.put(obj);
            }
        }
    }

    private void walkJavaFile(File dir, String relPrefix, JSArray out, int depth) {
        if (depth > 8) return;
        File[] children = dir.listFiles();
        if (children == null) return;

        for (File child : children) {
            String name = child.getName();
            if (name == null || name.startsWith(".")) continue;
            if (child.isDirectory()) {
                if ("__MACOSX".equals(name)) continue;
                walkJavaFile(child, relPrefix + "/" + name, out, depth + 1);
            } else if (child.isFile() && isSupportedExt(name)) {
                JSObject obj = new JSObject();
                obj.put("name", name);
                obj.put("path", child.getAbsolutePath());
                obj.put("relativePath", relPrefix + "/" + name);
                obj.put("size", child.length());
                out.put(obj);
            }
        }
    }

    @PluginMethod
    public void readFileBase64(PluginCall call) {
        String rawPath = call.getString("path");
        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("File path or URI is required.");
            return;
        }

        getBridge().execute(() -> {
            InputStream in = null;
            try {
                if (rawPath.startsWith("content://")) {
                    ContentResolver resolver = getContext().getContentResolver();
                    in = resolver.openInputStream(Uri.parse(rawPath));
                } else {
                    String cleanPath = rawPath.startsWith("file://")
                        ? Uri.parse(rawPath).getPath()
                        : rawPath;
                    in = new FileInputStream(new File(cleanPath != null ? cleanPath : rawPath));
                }

                if (in == null) {
                    call.reject("Could not open file stream.");
                    return;
                }

                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    bos.write(buffer, 0, read);
                }

                String encoded = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                JSObject result = new JSObject();
                result.put("data", encoded);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to read file: " + e.getMessage(), e);
            } finally {
                if (in != null) {
                    try {
                        in.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }
}
