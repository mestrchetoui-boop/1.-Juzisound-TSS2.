package com.juzisound.tss2;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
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
import java.util.Locale;

/**
 * Native Android SAF Directory Reader & File Reader for Juzisound TSS-2.
 * Recursively lists .kmp, .ksf, .wav, .pcm, .pcg, .ksc, .prf, .kst, .sf2, .zip, .set
 * inside content:// tree URIs returned by @capawesome/capacitor-file-picker pickDirectory(),
 * and reads individual files lazily as Base64 on demand to prevent OOM crashes.
 */
@CapacitorPlugin(name = "FolderPicker")
public class FolderPickerPlugin extends Plugin {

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
            || lower.endsWith(".zip")
            || lower.endsWith(".set");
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
