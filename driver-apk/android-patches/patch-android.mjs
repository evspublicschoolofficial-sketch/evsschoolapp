import fs from 'fs';
import path from 'path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('xmlns:tools=')) {
  manifest = manifest.replace(
    '<manifest ',
    '<manifest xmlns:tools="http://schemas.android.com/tools" '
  );
}

const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];

const missingPerms = permissions
  .filter((p) => !manifest.includes(`android:name="${p}"`))
  .map((p) => `    <uses-permission android:name="${p}" />`);

if (missingPerms.length > 0) {
  manifest = manifest.replace(
    '<application',
    `${missingPerms.join('\n')}\n\n    <application`
  );
}

const serviceName = 'com.equimaps.capacitor_background_geolocation.BackgroundGeolocationService';
if (!manifest.includes(serviceName)) {
  const serviceBlock = `
        <service
            android:name="${serviceName}"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="location"
            tools:replace="android:exported,android:foregroundServiceType" />`;
  manifest = manifest.replace('</application>', `${serviceBlock}\n    </application>`);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Successfully patched AndroidManifest.xml with background location permissions & foreground service.');
