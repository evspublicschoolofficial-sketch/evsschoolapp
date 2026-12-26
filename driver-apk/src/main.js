import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';

const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');

const STORAGE_DRIVER_KEY = 'evs_bg_driver_profile_v1';
const STORAGE_SERVER_KEY = 'evs_bg_server_url_v1';
const STORAGE_BUS_KEY = 'evs_bg_bus_id_v1';

const el = {
  errorBox: document.getElementById('errorBox'),
  loginCard: document.getElementById('loginCard'),
  trackerCard: document.getElementById('trackerCard'),
  loginForm: document.getElementById('loginForm'),
  loginSubmitBtn: document.getElementById('loginSubmitBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  serverUrlInput: document.getElementById('serverUrlInput'),
  usernameInput: document.getElementById('usernameInput'),
  passwordInput: document.getElementById('passwordInput'),
  busIdInput: document.getElementById('busIdInput'),
  statusBadge: document.getElementById('statusBadge'),
  statusText: document.getElementById('statusText'),
  driverLabel: document.getElementById('driverLabel'),
  toggleTrackingBtn: document.getElementById('toggleTrackingBtn'),
  coordsVal: document.getElementById('coordsVal'),
  speedVal: document.getElementById('speedVal'),
  lastSyncVal: document.getElementById('lastSyncVal'),
  countVal: document.getElementById('countVal'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  sosBtn: document.getElementById('sosBtn'),
  brandTitle: document.getElementById('brandTitle'),
  brandSubtitle: document.getElementById('brandSubtitle'),
};

let appConfig = {
  schoolName: 'E.V.S. Public School',
  appName: 'EVS Driver GPS',
  backgroundTitle: 'EVS Driver GPS चालू है',
  serverUrl: '',
  defaultBusId: '121212',
};

let driverProfile = null;
let serverUrl = '';
let watcherId = null;
let webWatchId = null;
let heartbeatTimer = null;
let isTracking = false;
let isPosting = false;
let sosActive = false;
let packetsSent = 0;
let lastPostAt = 0;
let latestFix = null;

function showError(msg) {
  if (!msg) {
    el.errorBox.classList.add('hidden');
    el.errorBox.textContent = '';
    return;
  }
  el.errorBox.textContent = msg;
  el.errorBox.classList.remove('hidden');
}

function getLocalISTTimestamp() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value || '00';
    const hr = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}-${get('month')}-${get('day')} ${hr}:${get('minute')}:${get('second')}`;
  } catch {
    return new Date().toISOString();
  }
}

async function nativeAwarePostJson(url, bodyObj) {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.post({
      url,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      data: bodyObj,
      connectTimeout: 25000,
      readTimeout: 25000,
    });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      data: typeof res.data === 'string' ? JSON.parse(res.data || '{}') : res.data,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(bodyObj),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function renderUI() {
  if (driverProfile) {
    el.loginCard.classList.add('hidden');
    el.trackerCard.classList.remove('hidden');
    el.logoutBtn.classList.remove('hidden');
    el.driverLabel.textContent = driverProfile.name || 'Driver';
  } else {
    el.loginCard.classList.remove('hidden');
    el.trackerCard.classList.add('hidden');
    el.logoutBtn.classList.add('hidden');
  }

  if (isTracking) {
    el.statusBadge.className = 'status-box status-live';
    el.statusText.textContent = '🟢 Background GPS चालू है';
    el.toggleTrackingBtn.className = 'btn btn-stop';
    el.toggleTrackingBtn.textContent = '⏹ ट्रैकिंग बंद करें (Stop)';
  } else {
    el.statusBadge.className = 'status-box status-idle';
    el.statusText.textContent = '⏸️ ट्रैकिंग बंद है (Paused)';
    el.toggleTrackingBtn.className = 'btn btn-start';
    el.toggleTrackingBtn.textContent = '▶ Background GPS चालू करें';
  }
}

async function transmitCoordinates(lat, lng, speedMs, accuracy, bearing, forcedStatus) {
  latestFix = { lat, lng, speedMs, accuracy, bearing };

  const busId = String(el.busIdInput.value || appConfig.defaultBusId || '').trim();
  if (!busId) {
    showError('कृपया वैन / बस नंबर (Bus ID) दर्ज करें।');
    return;
  }
  localStorage.setItem(STORAGE_BUS_KEY, busId);

  const speedKmh = typeof speedMs === 'number' && Number.isFinite(speedMs) && speedMs >= 0
    ? Math.round(speedMs * 3.6)
    : 0;
  const ts = getLocalISTTimestamp();

  el.coordsVal.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  el.speedVal.textContent = `${speedKmh} km/h`;

  const now = Date.now();
  if (!forcedStatus) {
    if (isPosting || now - lastPostAt < 4000) {
      return;
    }
  }

  isPosting = true;
  const payload = {
    busId,
    driverName: driverProfile?.name || 'Driver',
    driverPhone: driverProfile?.mobile || '',
    driverUserId: driverProfile?.userId || '',
    driverUsername: driverProfile?.username || '',
    currentLocationStr: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
    latitude: lat,
    longitude: lng,
    accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : 10,
    speed: speedKmh,
    heading: typeof bearing === 'number' ? Math.round(bearing) : 0,
    lastUpdated: ts,
    status: forcedStatus || 'running',
    sosAlert: sosActive,
    sosMessage: sosActive ? 'ड्राइवर ने SOS अलर्ट भेजा है!' : undefined,
    isLiveFromSheet: false,
  };

  try {
    const base = serverUrl.replace(/\/+$/, '');
    const res = await nativeAwarePostJson(`${base}/api/bus-tracking`, payload);
    if (res.ok) {
      lastPostAt = Date.now();
      packetsSent += 1;
      el.countVal.textContent = String(packetsSent);
      el.lastSyncVal.textContent = ts.slice(11);
      showError('');
    } else {
      lastPostAt = Date.now();
      showError(`सिंक त्रुटि (${res.status}): पुनः प्रयास जारी है...`);
    }
  } catch (err) {
    // Allow heartbeat to retry promptly on transient timeout/network hiccup
    lastPostAt = Date.now() - 1000;
    showError(`सर्वर से कनेक्ट नहीं हो पाया (${err?.message || 'Network error'}) — पुनः प्रयास जारी है...`);
  } finally {
    isPosting = false;
  }
}

function startHeartbeatLoop() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (!isTracking || !latestFix) return;
    if (Date.now() - lastPostAt >= 6500 && !isPosting) {
      transmitCoordinates(
        latestFix.lat,
        latestFix.lng,
        latestFix.speedMs,
        latestFix.accuracy,
        latestFix.bearing
      );
    }
  }, 6500);
}

async function startTracking() {
  if (isTracking) return;
  const busId = String(el.busIdInput.value || appConfig.defaultBusId || '').trim();
  if (!busId) {
    showError('कृपया ट्रैकिंग शुरू करने से पहले वैन / बस नंबर (Bus ID) दर्ज करें।');
    return;
  }
  showError('');
  isTracking = true;
  renderUI();
  startHeartbeatLoop();

  if (Capacitor.isNativePlatform()) {
    try {
      watcherId = await BackgroundGeolocation.addWatcher(
        {
          backgroundMessage: `${appConfig.schoolName}: वैन की लाइव लोकेशन स्कूल व अभिभावकों को भेजी जा रही है।`,
          backgroundTitle: appConfig.backgroundTitle || `${appConfig.appName} चालू है`,
          requestPermissions: true,
          stale: false,
          distanceFilter: 0,
        },
        (location, error) => {
          if (error) {
            if (error.code === 'NOT_AUTHORIZED') {
              showError('Location अनुमति नहीं मिली। कृपया नीचे "Location Setting" दबाकर "Allow all the time" चुनें।');
            } else {
              showError(`GPS त्रुटि: ${error.message || error.code}`);
            }
            return;
          }
          if (location) {
            transmitCoordinates(
              location.latitude,
              location.longitude,
              location.speed,
              location.accuracy,
              location.bearing
            );
          }
        }
      );
    } catch (e) {
      isTracking = false;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      renderUI();
      showError(`Background GPS शुरू नहीं हो सका: ${e?.message || e}`);
    }
    return;
  }

  // Browser preview fallback
  if ('geolocation' in navigator) {
    webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        transmitCoordinates(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.speed,
          pos.coords.accuracy,
          pos.coords.heading
        );
      },
      (err) => {
        showError(`GPS त्रुटि: ${err.message}`);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  } else {
    isTracking = false;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    renderUI();
    showError('इस डिवाइस में GPS उपलब्ध नहीं है।');
  }
}

async function stopTracking() {
  isTracking = false;
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  renderUI();
  if (watcherId !== null && Capacitor.isNativePlatform()) {
    try {
      await BackgroundGeolocation.removeWatcher({ id: watcherId });
    } catch {}
    watcherId = null;
  }
  if (webWatchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(webWatchId);
    webWatchId = null;
  }
  if (latestFix) {
    await transmitCoordinates(
      latestFix.lat,
      latestFix.lng,
      0,
      latestFix.accuracy,
      latestFix.bearing,
      'stopped'
    );
  }
}

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  const cleanUrl = String(el.serverUrlInput.value || '').trim().replace(/\/+$/, '');
  const username = String(el.usernameInput.value || '').trim();
  const password = String(el.passwordInput.value || '').trim();

  if (!cleanUrl || !username || !password) {
    showError('कृपया सभी विवरण भरें।');
    return;
  }

  el.loginSubmitBtn.disabled = true;
  el.loginSubmitBtn.textContent = 'जांच हो रही है...';

  try {
    const res = await nativeAwarePostJson(`${cleanUrl}/api/auth/staff-session`, {
      username,
      password,
      portalType: 'driver',
    });

    if (!res.ok || !res.data?.success || !res.data?.user) {
      showError(res.data?.error || 'गलत ड्राइवर आईडी या पासवर्ड।');
      return;
    }

    const u = res.data.user;
    driverProfile = {
      userId: u.userId || '',
      username: u.username || username,
      name: u.name || 'Driver',
      mobile: username,
    };
    serverUrl = cleanUrl;
    localStorage.setItem(STORAGE_SERVER_KEY, serverUrl);
    localStorage.setItem(STORAGE_DRIVER_KEY, JSON.stringify(driverProfile));
    renderUI();
  } catch (err) {
    showError(`लॉगिन विफल: ${err?.message || 'सर्वर से संपर्क नहीं हुआ'}`);
  } finally {
    el.loginSubmitBtn.disabled = false;
    el.loginSubmitBtn.textContent = 'लॉगिन करें';
  }
});

el.toggleTrackingBtn.addEventListener('click', () => {
  if (isTracking) stopTracking();
  else startTracking();
});

el.logoutBtn.addEventListener('click', async () => {
  await stopTracking();
  driverProfile = null;
  localStorage.removeItem(STORAGE_DRIVER_KEY);
  renderUI();
});

el.openSettingsBtn.addEventListener('click', async () => {
  if (Capacitor.isNativePlatform()) {
    try {
      await BackgroundGeolocation.openSettings();
    } catch (e) {
      showError(`सेटिंग्स सीधे नहीं खुल सकीं, कृपया फोन की Settings -> Apps -> ${appConfig.appName} में जाएं।`);
    }
  } else {
    showError('यह बटन Android APK में काम करता है।');
  }
});

el.sosBtn.addEventListener('click', () => {
  sosActive = !sosActive;
  el.sosBtn.textContent = sosActive
    ? '🚨 SOS Alert: चालू है! (बंद करने के लिए दबाएं)'
    : '🚨 SOS Alert: बंद (चालू करने के लिए दबाएं)';
});

function applyBrandingUI() {
  const appName = appConfig.appName || 'Driver GPS';
  const schoolName = appConfig.schoolName || 'School Transport';
  document.title = appName;
  if (el.brandTitle) {
    el.brandTitle.textContent =
      appName === 'EVS Driver GPS' ? 'EVS Driver Background GPS' : appName;
  }
  if (el.brandSubtitle) {
    el.brandSubtitle.textContent = `${schoolName} • स्क्रीन बंद होने पर भी लाइव वैन लोकेशन`;
  }
}

async function init() {
  try {
    const cfgRes = await fetch('./config.json');
    const cfg = await cfgRes.json();
    appConfig = {
      schoolName: String(cfg.schoolName || appConfig.schoolName).trim(),
      appName: String(cfg.appName || appConfig.appName).trim(),
      backgroundTitle: String(cfg.backgroundTitle || `${cfg.appName || appConfig.appName} चालू है`).trim(),
      serverUrl: String(cfg.serverUrl || '').trim(),
      defaultBusId: cfg.defaultBusId !== undefined ? String(cfg.defaultBusId).trim() : '',
    };
    const storedUrl = String(localStorage.getItem(STORAGE_SERVER_KEY) || '').trim();
    const isDeadPreview = !storedUrl || /ais-(pre|dev)-/i.test(storedUrl);
    serverUrl = isDeadPreview ? (appConfig.serverUrl || 'https://evsschoolapp.vercel.app') : storedUrl;
    if (isDeadPreview && serverUrl) {
      localStorage.setItem(STORAGE_SERVER_KEY, serverUrl);
    }
    el.serverUrlInput.value = serverUrl;
    const savedBusId = localStorage.getItem(STORAGE_BUS_KEY);
    el.busIdInput.value = savedBusId !== null ? savedBusId : appConfig.defaultBusId;
  } catch {}

  applyBrandingUI();

  try {
    const saved = localStorage.getItem(STORAGE_DRIVER_KEY);
    if (saved) driverProfile = JSON.parse(saved);
  } catch {}

  renderUI();
}

init();
