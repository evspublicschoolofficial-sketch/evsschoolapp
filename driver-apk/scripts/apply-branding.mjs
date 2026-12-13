import fs from 'fs';
import path from 'path';

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const cfgPath = path.resolve('public/config.json');
const capPath = path.resolve('capacitor.config.json');
const htmlPath = path.resolve('src/index.html');

const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
let html = fs.readFileSync(htmlPath, 'utf8');

const schoolNameInput = (process.env.INPUT_SCHOOL_NAME || '').trim();
const appNameInput = (process.env.INPUT_APP_NAME || '').trim();
const appIdInput = (process.env.INPUT_APP_ID || '').trim();
const serverUrlInput = (process.env.INPUT_SERVER_URL || '').trim().replace(/\/+$/, '');
const busIdRaw = process.env.INPUT_BUS_ID;

const isCustomSchool = Boolean(
  (schoolNameInput && !/e\.?\s*v\.?\s*s/i.test(schoolNameInput)) ||
    (appIdInput && appIdInput !== 'com.evspublicschool.driver')
);

if (schoolNameInput) {
  cfg.schoolName = schoolNameInput;
}

if (appNameInput) {
  cfg.appName = appNameInput;
  cfg.backgroundTitle = `${appNameInput} चालू है`;
  cap.appName = appNameInput;
} else if (schoolNameInput && isCustomSchool) {
  const generatedAppName = `${schoolNameInput.split(/\s+/).slice(0, 2).join(' ')} Driver GPS`;
  cfg.appName = generatedAppName;
  cfg.backgroundTitle = `${generatedAppName} चालू है`;
  cap.appName = generatedAppName;
}

if (appIdInput) {
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(appIdInput)) {
    console.error(`Invalid Android Package ID (app_id): "${appIdInput}". Expected e.g. com.schoolname.driver`);
    process.exit(1);
  }
  cap.appId = appIdInput;
}

if (serverUrlInput) {
  cfg.serverUrl = serverUrlInput;
}

if (busIdRaw !== undefined && busIdRaw.trim() !== '') {
  cfg.defaultBusId = busIdRaw.trim();
} else if (isCustomSchool) {
  cfg.defaultBusId = '';
}

const resolvedAppName = cfg.appName || cap.appName || 'Driver GPS';
const resolvedSchoolName = cfg.schoolName || 'School Transport';
const resolvedHeading =
  resolvedAppName === 'EVS Driver GPS' ? 'EVS Driver Background GPS' : resolvedAppName;

html = html
  .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(resolvedAppName)}</title>`)
  .replace(
    /<h1 id="brandTitle">[\s\S]*?<\/h1>/i,
    `<h1 id="brandTitle">${escapeHtml(resolvedHeading)}</h1>`
  )
  .replace(
    /<p id="brandSubtitle">[\s\S]*?<\/p>/i,
    `<p id="brandSubtitle">${escapeHtml(resolvedSchoolName)} • स्क्रीन बंद होने पर भी लाइव वैन लोकेशन</p>`
  );

fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
fs.writeFileSync(capPath, `${JSON.stringify(cap, null, 2)}\n`, 'utf8');
fs.writeFileSync(htmlPath, html, 'utf8');

console.log('Applied Driver APK branding:', {
  schoolName: cfg.schoolName,
  appName: cap.appName,
  appId: cap.appId,
  serverUrl: cfg.serverUrl,
  defaultBusId: cfg.defaultBusId,
});
