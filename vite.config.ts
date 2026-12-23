import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';

const BUILD_SCHOOL_CODE = String(process.env.VITE_SCHOOL_CODE || process.env.SCHOOL_CODE || 'EVS')
  .trim()
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '')
  .slice(0, 12) || 'EVS';
const IS_CLEAN_TEMPLATE_BUILD =
  String(process.env.VITE_CLEAN_TEMPLATE || process.env.CLEAN_TEMPLATE || '').toLowerCase() === 'true' ||
  BUILD_SCHOOL_CODE !== 'EVS';

// Server-side in-memory live location store for cross-device synchronization (dev fallback)
const busLocationsCache: Record<string, any> = IS_CLEAN_TEMPLATE_BUILD
  ? {}
  : {
      ecad7ddc: {
        busId: 'ecad7ddc',
        driverName: 'Amjad',
        driverPhone: '9761081818',
        currentLocationStr: '30.056038, 77.419096',
        latitude: 30.056038,
        longitude: 77.419096,
        accuracy: 8,
        speed: 0,
        heading: 0,
        lastUpdated: new Date().toISOString(),
        status: 'running',
      },
      '756cedc0': {
        busId: '756cedc0',
        driverName: 'Amjad',
        driverPhone: '9761081818',
        currentLocationStr: '30.056038, 77.419096',
        latitude: 30.056038,
        longitude: 77.419096,
        accuracy: 10,
        speed: 0,
        heading: 0,
        lastUpdated: new Date().toISOString(),
        status: 'running',
      },
    };

function busTrackingApiPlugin(): Plugin {
  return {
    name: 'bus-tracking-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/bus-tracking')) {
          return next();
        }

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = 200;
          return res.end(JSON.stringify(busLocationsCache));
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const data = body ? JSON.parse(body) : {};
              const busId = data.busId || data.bus_id || 'ecad7ddc';
              const prev = busLocationsCache[busId] || {};
              busLocationsCache[busId] = {
                ...prev,
                ...data,
                busId,
                lastUpdated: new Date().toISOString(),
              };
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              return res.end(JSON.stringify({ status: 'success', data: busLocationsCache[busId] }));
            } catch (err: any) {
              res.statusCode = 400;
              return res.end(JSON.stringify({ status: 'error', message: err.message }));
            }
          });
          return;
        }

        return next();
      });
    },
  };
}

function pwaBuildVersionPlugin(buildVersion: string, isBuild: boolean): Plugin {
  const devVersion = `dev-${Date.now().toString(36)}`;
  return {
    name: 'pwa-build-version-stamp',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url) return next();
        const pathname = req.url.split('?')[0];
        if (pathname === '/version.json') {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.statusCode = 200;
          return res.end(
            JSON.stringify({
              version: devVersion,
              mode: 'dev',
              builtAt: new Date().toISOString(),
            })
          );
        }
        if (pathname === '/sw.js' || pathname === '/index.html') {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
        return next();
      });
    },
    closeBundle() {
      if (!isBuild) return;
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      // 1. Write fresh dist/version.json matching __APP_BUILD_ID__
      let githubSha = String(process.env.GITHUB_SHA || process.env.COMMIT_SHA || '').trim();
      if (!githubSha) {
        try {
          const { execSync } = require('child_process');
          githubSha = String(execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }) || '').trim();
        } catch {}
      }
      const versionPayload = {
        version: buildVersion,
        mode: 'production',
        builtAt: new Date().toISOString(),
        githubSha: githubSha || undefined,
      };
      fs.writeFileSync(
        path.join(distDir, 'version.json'),
        JSON.stringify(versionPayload, null, 2),
        'utf-8'
      );

      // 2. Stamp dist/sw.js CACHE_NAME & school branding so every build triggers SW byte change and matches school identity
      const schoolName = String(process.env.VITE_SCHOOL_NAME || process.env.SCHOOL_NAME || 'E.V.S. PUBLIC SCHOOL').trim();
      const schoolDisplayName = String(
        process.env.VITE_SCHOOL_DISPLAY_NAME || process.env.SCHOOL_DISPLAY_NAME || schoolName || 'E.V.S. Public School'
      ).trim();
      const schoolLocality = String(
        process.env.VITE_SCHOOL_LOCALITY || process.env.SCHOOL_LOCALITY || (BUILD_SCHOOL_CODE === 'EVS' ? 'चिलकाना सुल्तानपुर, सहारनपुर' : '')
      ).trim();
      const isCustomSchoolName = Boolean(schoolDisplayName) && !/^(e\.?\s*v\.?\s*s\.?|evs\b)/i.test(schoolDisplayName);
      const compactDisplayShort = schoolDisplayName
        .replace(/\s+public\s+school$/i, ' School')
        .replace(/\s+high\s+school$/i, ' School')
        .trim();
      const firstSchoolWord =
        schoolDisplayName
          .replace(/[^a-zA-Z0-9\s]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)[0] || BUILD_SCHOOL_CODE;
      const derivedPwaShort =
        BUILD_SCHOOL_CODE !== 'EVS'
          ? compactDisplayShort.length <= 16 && isCustomSchoolName
            ? compactDisplayShort
            : `${BUILD_SCHOOL_CODE} School`
          : isCustomSchoolName
          ? (compactDisplayShort.length <= 16 ? compactDisplayShort : `${firstSchoolWord} School`.slice(0, 16)).trim()
          : 'EVS School';
      const pwaShortName = String(
        process.env.VITE_PWA_SHORT_NAME || process.env.PWA_SHORT_NAME || derivedPwaShort
      ).trim();
      const schoolPrefixLower = (
        BUILD_SCHOOL_CODE !== 'EVS'
          ? BUILD_SCHOOL_CODE
          : isCustomSchoolName
          ? firstSchoolWord
          : BUILD_SCHOOL_CODE
      )
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'school';

      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        let rawSw = fs.readFileSync(swPath, 'utf-8');
        rawSw = rawSw.replace(
          /const CACHE_NAME\s*=\s*['"][^'"]+['"];/,
          `const CACHE_NAME = '${schoolPrefixLower}-school-pwa-${buildVersion}';`
        );
        rawSw = rawSw.replace(/E\.V\.S\. PUBLIC SCHOOL/g, schoolName);
        rawSw = rawSw.replace(/EVS School/g, pwaShortName);
        rawSw = rawSw.replace(/evs-school-alert/g, `${schoolPrefixLower}-school-alert`);
        rawSw = rawSw.replace(/evs-push-alert/g, `${schoolPrefixLower}-push-alert`);

        // Inject built JS/CSS/font bundles into PRECACHE_BUILD_ASSETS for full offline app-shell support
        try {
          const assetsDir = path.join(distDir, 'assets');
          if (fs.existsSync(assetsDir)) {
            const builtAssets = fs
              .readdirSync(assetsDir)
              .filter((file) => /\.(?:js|mjs|css|woff2)$/i.test(file))
              .sort()
              .map((file) => `/assets/${file}`);
            rawSw = rawSw.replace(
              /const PRECACHE_BUILD_ASSETS\s*=\s*\[\s*\];/,
              `const PRECACHE_BUILD_ASSETS = ${JSON.stringify(builtAssets)};`
            );
          }
        } catch {}

        fs.writeFileSync(swPath, rawSw, 'utf-8');
      }

      // 3. Stamp dist/index.html metadata & initial splash title for white-label deployments
      const indexHtmlPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtmlPath)) {
        let html = fs.readFileSync(indexHtmlPath, 'utf-8');
        const portalTitle = `${schoolDisplayName} Portal`;
        const portalDesc = `Official Web Portal for ${schoolDisplayName} featuring Parent Portal, Teacher Dashboard, Manager Dashboard, and Driver Portal with real-time GPS van tracking.`;
        html = html.replace(/<title>[^<]*<\/title>/, `<title>${portalTitle}</title>`);
        html = html.replace(
          /<meta name="description" content="[^"]*"\s*\/>/,
          `<meta name="description" content="${portalDesc.replace(/"/g, '&quot;')}" />`
        );
        html = html.replace(
          /<meta property="og:title" content="[^"]*"\s*\/>/,
          `<meta property="og:title" content="${portalTitle.replace(/"/g, '&quot;')}" />`
        );
        html = html.replace(
          /<meta property="og:description" content="[^"]*"\s*\/>/,
          `<meta property="og:description" content="${portalDesc.replace(/"/g, '&quot;')}" />`
        );
        html = html.replace(
          /<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/>/,
          `<meta name="apple-mobile-web-app-title" content="${pwaShortName.replace(/"/g, '&quot;')}" />`
        );
        html = html.replace(/E\.V\.S\. PUBLIC SCHOOL/g, schoolName);
        if (schoolLocality) {
          html = html.replace(/चिलकाना सुल्तानपुर, सहारनपुर/g, schoolLocality);
        }
        fs.writeFileSync(indexHtmlPath, html, 'utf-8');
      }

      // 4. Stamp dist/manifest.json & dist/manifest.webmanifest
      for (const mf of ['manifest.json', 'manifest.webmanifest']) {
        const mfPath = path.join(distDir, mf);
        if (fs.existsSync(mfPath)) {
          try {
            const manifestObj = JSON.parse(fs.readFileSync(mfPath, 'utf-8'));
            manifestObj.name = `${schoolDisplayName} Portal`;
            manifestObj.short_name = pwaShortName;
            manifestObj.description = `Official Web Portal for ${schoolDisplayName} featuring Parent Portal, Teacher Dashboard, Manager Dashboard, and Driver Portal with real-time GPS van tracking.`;
            fs.writeFileSync(mfPath, JSON.stringify(manifestObj, null, 2), 'utf-8');
          } catch {}
        }
      }

      // 5. Stamp dist/.well-known/assetlinks.json if configured
      const assetPkg = String(process.env.ASSETLINKS_PACKAGE_NAME || '').trim();
      const assetSha = String(process.env.ASSETLINKS_SHA256 || '').trim();
      if (assetPkg || assetSha) {
        const assetPath = path.join(distDir, '.well-known', 'assetlinks.json');
        fs.mkdirSync(path.dirname(assetPath), { recursive: true });
        const fingerprints = assetSha
          ? assetSha.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
          : ['REPLACE_WITH_YOUR_PWABUILDER_SHA256_FINGERPRINT'];
        fs.writeFileSync(
          assetPath,
          JSON.stringify(
            [
              {
                relation: ['delegate_permission/common.handle_all_urls'],
                target: {
                  namespace: 'android_app',
                  package_name: assetPkg || 'com.evspublicschool.app',
                  sha256_cert_fingerprints: fingerprints,
                },
              },
            ],
            null,
            2
          ),
          'utf-8'
        );
      }
    },
  };
}

export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  const buildVersion = isBuild
    ? process.env.APP_BUILD_ID ||
      process.env.BUILD_VERSION ||
      `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`
    : 'dev';

  return {
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildVersion),
    },
    plugins: [react(), tailwindcss(), busTrackingApiPlugin(), pwaBuildVersionPlugin(buildVersion, isBuild)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      entries: ['index.html'],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/recharts')) {
              return 'vendor-recharts';
            }
            if (id.includes('node_modules/leaflet')) {
              return 'vendor-leaflet';
            }
            if (id.includes('node_modules/qrcode') || id.includes('node_modules/html5-qrcode') || id.includes('node_modules/jsqr')) {
              return 'vendor-qr';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
          },
        },
      },
    },
  };
});
