import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'app-icon.png', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png', 'ota-sw.js'],
        manifest: {
          id: '/',
          name: 'Juzisound Total Solo Sampler 2',
          short_name: 'Juzisound 2',
          description: 'وحدة صوت حية وسامبلر احترافي بدون إنترنت لملفات Korg Kronos و Korg Pa و WAV و SF2.',
          theme_color: '#08080A',
          background_color: '#08080A',
          display: 'fullscreen',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          lang: 'ar',
          dir: 'rtl',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          importScripts: ['ota-sw.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'generate-ota-manifest',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }
          const files: string[] = [];
          const walk = (dir: string, relPrefix: string) => {
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
              if (entry.name.startsWith('.')) continue;
              const full = path.join(dir, entry.name);
              const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
              if (entry.isDirectory()) {
                walk(full, rel);
              } else if (
                rel !== 'ota-manifest.json' &&
                rel !== 'sw.js' &&
                rel !== 'ota-sw.js' &&
                rel !== 'registerSW.js' &&
                !rel.startsWith('workbox-')
              ) {
                files.push(rel.replace(/\\/g, '/'));
              }
            }
          };
          walk(distDir, '');
          let version = '1.0.1';
          const versionJsonPath = path.resolve(__dirname, 'public/version.json');
          if (fs.existsSync(versionJsonPath)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(versionJsonPath, 'utf-8')) as {version?: string};
              if (parsed.version) version = parsed.version;
            } catch {
              // keep fallback version
            }
          }
          const manifest = {
            version,
            builtAt: new Date().toISOString(),
            files: files.sort(),
          };
          fs.writeFileSync(
            path.join(distDir, 'ota-manifest.json'),
            JSON.stringify(manifest, null, 2),
            'utf-8'
          );
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
