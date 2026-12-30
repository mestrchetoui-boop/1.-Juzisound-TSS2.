import { Capacitor } from '@capacitor/core';

export const LIVE_OTA_BASE_URL = 'https://mestrchetoui-boop.github.io/1.-Juzisound-TSS2./';
export const RAW_VERSION_URL =
  'https://raw.githubusercontent.com/mestrchetoui-boop/1.-Juzisound-TSS2./main/public/version.json';
export const APK_DOWNLOAD_URL =
  'https://github.com/mestrchetoui-boop/1.-Juzisound-TSS2./releases/latest/download/Korg-Yamaha-Pro-Latest.apk';
export const LIVE_OTA_CACHE_NAME = 'juzisound-live-ota-v1';
export const OTA_VERSION_STORAGE_KEY = 'juzisound_ota_installed_version';
export const DISMISSED_VERSION_STORAGE_KEY = 'juzisound_dismissed_update_version';
export const LAST_BOOT_VERSION_STORAGE_KEY = 'juzisound_last_boot_app_version';

export interface RemoteVersionInfo {
  version: string;
  releaseNotes?: string;
  apkDownloadUrl?: string;
  webUrl?: string;
  notes?: string;
  notesEn?: string;
  otaBaseUrl?: string;
}

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function triggerAndroidApkDownload(rawUrl?: string): string {
  const safeUrl =
    rawUrl && /^https:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : APK_DOWNLOAD_URL;
  const anchor = document.createElement('a');
  anchor.href = safeUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.setAttribute('download', 'Korg-Yamaha-Pro-Latest.apk');
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return safeUrl;
}

/**
 * Clears Web/PWA Cache Storage & forces a clean reload so Safari/Web users
 * immediately load the latest version, while NEVER touching IndexedDB ("juzisound_tss2_db").
 */
export async function clearWebCachesAndReload(newVersion?: string): Promise<void> {
  if (newVersion) {
    try {
      window.localStorage.setItem(OTA_VERSION_STORAGE_KEY, newVersion.replace(/^v/i, ''));
    } catch {
      // ignore storage errors
    }
  }
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      // ignore cache deletion errors
    }
  }
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
          await reg.unregister().catch(() => {});
        })
      );
    } catch {
      // ignore SW errors
    }
  }
  const url = new URL(window.location.href);
  url.searchParams.set('v', (newVersion || String(Date.now())).replace(/^v/i, ''));
  window.location.replace(url.toString());
}

interface OtaManifest {
  version: string;
  builtAt?: string;
  files: string[];
}

export interface OtaSyncProgress {
  percent: number;
  completed: number;
  total: number;
  currentFile: string;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function getEffectiveAppVersion(bundleVersion: string): string {
  try {
    const savedOta = window.localStorage.getItem(OTA_VERSION_STORAGE_KEY);
    if (savedOta && compareSemver(savedOta, bundleVersion) > 0) {
      return savedOta;
    }
  } catch {
    // ignore storage errors
  }
  return bundleVersion;
}

export function getDismissedVersion(): string | null {
  try {
    const v = window.localStorage.getItem(DISMISSED_VERSION_STORAGE_KEY);
    return v && v.trim().length > 0 ? v.trim().replace(/^v/i, '') : null;
  } catch {
    return null;
  }
}

export function setDismissedVersion(version: string): void {
  const clean = version.trim().replace(/^v/i, '');
  if (!clean) return;
  try {
    const prev = getDismissedVersion();
    if (!prev || compareSemver(clean, prev) >= 0) {
      window.localStorage.setItem(DISMISSED_VERSION_STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Returns true only when remoteVersion is strictly newer than effectiveVersion
 * AND (for silent auto-checks) strictly newer than dismissedVersion saved on this device.
 */
export function isUpdateAvailableForCheck(
  remoteVersion: string,
  effectiveVersion: string,
  silent: boolean
): boolean {
  if (compareSemver(remoteVersion, effectiveVersion) <= 0) {
    return false;
  }
  if (silent) {
    const dismissed = getDismissedVersion();
    if (dismissed && compareSemver(remoteVersion, dismissed) <= 0) {
      return false;
    }
  }
  return true;
}

/**
 * Forces Android / WebView / PWA to drop stale caches immediately when a newer APK
 * is installed over an older one (without uninstalling), while NEVER touching IndexedDB.
 */
export async function purgeStaleCachesOnAppUpgrade(currentAppVersion: string): Promise<boolean> {
  const cleanCurrent = currentAppVersion.trim().replace(/^v/i, '');
  if (!cleanCurrent || typeof window === 'undefined') return false;

  let lastBoot: string | null = null;
  try {
    lastBoot = window.localStorage.getItem(LAST_BOOT_VERSION_STORAGE_KEY);
  } catch {
    return false;
  }

  if (lastBoot === cleanCurrent) {
    return false;
  }

  // Persist the new version BEFORE reloading so we never enter a reload loop
  try {
    window.localStorage.setItem(LAST_BOOT_VERSION_STORAGE_KEY, cleanCurrent);
    const savedOta = window.localStorage.getItem(OTA_VERSION_STORAGE_KEY);
    if (!savedOta || compareSemver(cleanCurrent, savedOta) >= 0) {
      window.localStorage.setItem(OTA_VERSION_STORAGE_KEY, cleanCurrent);
    }
  } catch {
    // ignore storage errors
  }

  // Delete all Cache Storage entries (never touches IndexedDB "juzisound_tss2_db")
  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    } catch {
      // ignore cache cleanup errors
    }
  }

  // Unregister stale Service Workers so fresh APK / bundle assets serve immediately
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister().catch(() => {})));
    } catch {
      // ignore SW errors
    }
  }

  // Only force-reload when upgrading over a previously installed version (not brand-new first boot)
  if (lastBoot && lastBoot.trim().length > 0) {
    window.location.reload();
    return true;
  }
  return false;
}

function normalizeBaseUrl(raw?: string): string {
  const candidate = (raw || LIVE_OTA_BASE_URL).trim();
  return candidate.endsWith('/') ? candidate : `${candidate}/`;
}

function extractRelativeAssetsFromHtml(html: string): string[] {
  const found = new Set<string>(['index.html']);
  const attrRegex = /(?:src|href)=["'](\.?\/[^"'#?]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(html)) !== null) {
    const raw = m[1].replace(/^\.\//, '').replace(/^\//, '');
    if (
      !raw ||
      raw.startsWith('http://') ||
      raw.startsWith('https://') ||
      raw.startsWith('data:') ||
      raw.endsWith('sw.js') ||
      raw.endsWith('ota-sw.js') ||
      raw.endsWith('registerSW.js')
    ) {
      continue;
    }
    found.add(raw);
  }
  return Array.from(found);
}

function inferContentType(path: string, remoteHeader: string | null): string {
  if (remoteHeader && remoteHeader.trim().length > 0) return remoteHeader;
  const lower = path.toLowerCase();
  if (lower.endsWith('.html')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.json') || lower.endsWith('.webmanifest')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  return 'application/octet-stream';
}

export async function fetchRemoteVersionInfo(allowLocalFallback: boolean): Promise<RemoteVersionInfo | null> {
  const bust = `?t=${Date.now()}`;
  const candidates = [
    `${LIVE_OTA_BASE_URL}version.json${bust}`,
    `${RAW_VERSION_URL}${bust}`,
  ];
  if (allowLocalFallback) {
    candidates.push(`./version.json${bust}`);
  }
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as RemoteVersionInfo;
        if (json && typeof json.version === 'string' && json.version.trim().length > 0) {
          return json;
        }
      }
    } catch {
      // try next candidate silently
    }
  }
  return null;
}

/**
 * Downloads the live web bundle silently from GitHub Pages directly into Cache Storage
 * ("juzisound-live-ota-v1") without opening any external browser or link,
 * and never touches IndexedDB ("juzisound_tss2_db").
 */
export async function performLiveOtaSync(
  remote: RemoteVersionInfo,
  onProgress: (p: OtaSyncProgress) => void
): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('OFFLINE');
  }
  if (typeof caches === 'undefined') {
    throw new Error('CACHE_API_UNAVAILABLE');
  }

  const baseUrl = normalizeBaseUrl(remote.otaBaseUrl);
  const bust = `?v=${encodeURIComponent(remote.version)}&t=${Date.now()}`;

  onProgress({ percent: 5, completed: 0, total: 1, currentFile: 'ota-manifest.json' });

  // 1. Discover exact file list from ota-manifest.json (with HTML crawl fallback)
  let files: string[] = [];
  try {
    const manifestRes = await fetch(`${baseUrl}ota-manifest.json${bust}`, { cache: 'no-store' });
    if (manifestRes.ok) {
      const manifest = (await manifestRes.json()) as OtaManifest;
      if (Array.isArray(manifest.files) && manifest.files.length > 0) {
        files = manifest.files
          .map((f) => f.replace(/^\.\//, '').replace(/^\//, ''))
          .filter((f) => f.length > 0 && !f.includes('..'));
      }
    }
  } catch {
    // fall back to crawling index.html below
  }

  let preFetchedIndexHtml: string | null = null;
  if (files.length === 0) {
    const idxRes = await fetch(`${baseUrl}index.html${bust}`, { cache: 'no-store' });
    if (!idxRes.ok) {
      throw new Error(`HTTP ${idxRes.status} index.html`);
    }
    preFetchedIndexHtml = await idxRes.text();
    files = extractRelativeAssetsFromHtml(preFetchedIndexHtml);
  }

  if (!files.includes('index.html')) {
    files.unshift('index.html');
  }

  const total = files.length;
  const fetchedEntries: Array<{ relPath: string; body: ArrayBuffer; contentType: string }> = [];

  // 2. Download all files first into memory so a dropped network NEVER corrupts the existing offline cache
  for (let i = 0; i < files.length; i++) {
    const relPath = files[i];
    if (relPath === 'index.html' && preFetchedIndexHtml !== null) {
      const encoded = new TextEncoder().encode(preFetchedIndexHtml);
      fetchedEntries.push({
        relPath,
        body: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
        contentType: 'text/html; charset=utf-8',
      });
    } else {
      const fileRes = await fetch(`${baseUrl}${relPath}${bust}`, { cache: 'no-store' });
      if (!fileRes.ok) {
        // Non-critical icons/optional files can fail softly; HTML/JS/CSS must succeed
        const isCritical =
          relPath === 'index.html' ||
          relPath.endsWith('.js') ||
          relPath.endsWith('.mjs') ||
          relPath.endsWith('.css');
        if (isCritical) {
          throw new Error(`HTTP ${fileRes.status} ${relPath}`);
        }
        continue;
      }
      const body = await fileRes.arrayBuffer();
      const contentType = inferContentType(relPath, fileRes.headers.get('content-type'));
      fetchedEntries.push({ relPath, body, contentType });
    }

    const pct = Math.min(92, Math.round(10 + ((i + 1) / total) * 82));
    onProgress({ percent: pct, completed: i + 1, total, currentFile: relPath });
  }

  // 3. Commit atomically into Cache Storage (never touches IndexedDB sound library!)
  const cache = await caches.open(LIVE_OTA_CACHE_NAME);
  const existingKeys = await cache.keys();
  for (const oldReq of existingKeys) {
    await cache.delete(oldReq);
  }

  const origin = window.location.origin;
  for (const entry of fetchedEntries) {
    const headers = new Headers({
      'Content-Type': entry.contentType,
      'X-Juzisound-OTA-Version': remote.version,
    });
    if (entry.relPath === 'index.html') {
      await cache.put(
        `${origin}/index.html`,
        new Response(entry.body.slice(0), { status: 200, headers })
      );
      await cache.put(
        `${origin}/`,
        new Response(entry.body.slice(0), { status: 200, headers })
      );
    } else {
      await cache.put(
        `${origin}/${entry.relPath}`,
        new Response(entry.body.slice(0), { status: 200, headers })
      );
    }
  }

  // 4. Record the synced version so the app knows it is up to date after reload
  try {
    window.localStorage.setItem(OTA_VERSION_STORAGE_KEY, remote.version.replace(/^v/i, ''));
  } catch {
    // ignore storage errors
  }

  // 5. Activate waiting service worker immediately if registered
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      await reg?.update().catch(() => {});
    } catch {
      // ignore SW registration issues on restricted WebViews
    }
  }

  onProgress({ percent: 100, completed: total, total, currentFile: 'index.html' });
}
