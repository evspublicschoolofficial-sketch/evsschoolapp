import React, { useState, useEffect, useRef, useMemo } from 'react';
import { getLocalTimestamp } from '../utils/localTime';
import { SchoolUser, Student } from '../App';
import {
  BusTrackingRecord,
  fetchBusTrackingFromSheet,
  parseCoordinates,
  VanTelemetry,
  syncLocationToSheetBackend,
  syncLocationToSharedApi,
  testGoogleSheetSync,
  DEFAULT_SCHOOL_COORDS,
  BusTrackingSchedule,
  loadLocalBusSchedule,
  fetchBusScheduleFromApi,
  evaluateBusScheduleStatus,
  formatHHMM12Hr,
  BUS_SCHEDULE_UPDATED_EVENT,
  calculateDistanceKm,
} from '../utils/busTrackingService';
import { ensureStaffSessionToken, setStoredStaffToken } from '../utils/feeRecoveryHelper';
import { StaffSecurityModal } from './StaffSecurityModal';
import { isCleanTemplateMode } from '../config/schoolConfig';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import {
  appendGpsPointToDraft,
  calculatePathDistanceKm,
  estimateRouteBytes,
  loadRecordingDraft,
  saveCustomRoutePath,
  saveRecordingDraft,
  simplifyRouteCoordinates,
} from '../utils/customRoutePathHelper';

interface DriverPortalProps {
  users?: SchoolUser[];
  students?: Student[];
  onBackToApp?: () => void;
  onBackToHome?: () => void;
  onOpenManagerTracker?: () => void;
  initialDriverName?: string;
  initialBusId?: string;
  autoStartFromLink?: boolean;
  loggedDriverUser?: SchoolUser | null;
  onDriverLogin?: (user: SchoolUser) => void;
  onDriverLogout?: () => void;
  activeOtherSession?: { role: string; labelHindi: string; name: string } | null;
  onLogoutOtherSession?: () => void;
}

export const DriverPortal: React.FC<DriverPortalProps> = ({
  users = [],
  onBackToApp,
  onBackToHome,
  onOpenManagerTracker,
  initialBusId,
  autoStartFromLink = false,
  loggedDriverUser,
  onDriverLogin,
  onDriverLogout,
  activeOtherSession,
  onLogoutOtherSession,
}) => {
  const schoolCfg = useSchoolConfig();
  const cleanMode = isCleanTemplateMode(schoolCfg);

  // Find registered drivers from Users sheet
  const driversFromUsers = useMemo(() => {
    return users.filter(
      (u) =>
        String(u.Designation || '').trim().toLowerCase() === 'driver' ||
        (!cleanMode &&
          (String(u.Name || '').trim().toLowerCase().includes('amjad') ||
            String(u.Mobile_number || '').trim() === '9761081818'))
    );
  }, [users, cleanMode]);

  // Logged-in Driver state (stored in localStorage and synced with App)
  const [loggedDriver, setLoggedDriver] = useState<SchoolUser | null>(() => {
    if (loggedDriverUser !== undefined) return loggedDriverUser;
    try {
      const saved = localStorage.getItem('evs_logged_driver');
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  });

  useEffect(() => {
    if (loggedDriverUser !== undefined) {
      setLoggedDriver(loggedDriverUser);
    }
  }, [loggedDriverUser]);

  // Login credentials state
  const [loginInput, setLoginInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [authMode, setAuthMode] = useState<'password' | 'mpin'>('password');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);

  // Sheet Bus_Tracking records
  const [sheetBuses, setSheetBuses] = useState<BusTrackingRecord[]>([]);
  const [selectedBusId, setSelectedBusId] = useState<string>(() => {
    if (initialBusId) return initialBusId;
    try {
      const p = new URLSearchParams(window.location.search).get('bus');
      if (p) return p.trim();
    } catch {}
    return cleanMode ? '' : '121212';
  });
  const [loadingSheet, setLoadingSheet] = useState<boolean>(true);
  const [sheetSyncState, setSheetSyncState] = useState<'idle' | 'success' | 'needs_setup'>('idle');
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'acquiring' | 'locked' | 'permission_denied' | 'signal_error'>('idle');
  const hasRealGpsFixRef = useRef<boolean>(false);
  const autoStartedLinkRef = useRef<boolean>(false);

  useEffect(() => {
    if (initialBusId && initialBusId.trim()) {
      setSelectedBusId(initialBusId.trim());
    }
  }, [initialBusId]);

  // Load Bus_Tracking records from Google Sheets
  const loadSheetBuses = async () => {
    setLoadingSheet(true);
    const records = await fetchBusTrackingFromSheet();
    if (records.length > 0) {
      setSheetBuses(records);
      if (initialBusId && records.some((r) => r.Bus_ID === initialBusId)) {
        setSelectedBusId(initialBusId);
      } else {
        const driverNameLower = String(loggedDriver?.Name || '').trim().toLowerCase();
        const driverMatchedBus = driverNameLower
          ? records.find((b) => String(b.Driver_Name || '').trim().toLowerCase().includes(driverNameLower))
          : null;
        if (driverMatchedBus) {
          setSelectedBusId(driverMatchedBus.Bus_ID);
        } else {
          const amjadBus = records.find((b) => String(b.Driver_Name || '').toLowerCase().includes('amjad'));
          if (amjadBus && (!selectedBusId || !records.some((r) => r.Bus_ID === selectedBusId))) {
            setSelectedBusId(amjadBus.Bus_ID);
          } else if (!records.some((r) => r.Bus_ID === selectedBusId) && records[0]) {
            setSelectedBusId(records[0].Bus_ID);
          }
        }
      }
    } else if (!cleanMode) {
      setSheetBuses([
        {
          Bus_ID: '121212',
          Driver_Name: 'Amjad',
          Current_Location: '30.078676, 77.469929',
          Last_Updated: new Date().toLocaleString('hi-IN'),
        },
        {
          Bus_ID: '123556',
          Driver_Name: 'Mh salik',
          Current_Location: '30.071803, 77.473013',
          Last_Updated: new Date().toLocaleString('hi-IN'),
        },
      ]);
    } else {
      setSheetBuses([]);
    }
    setLoadingSheet(false);
  };

  useEffect(() => {
    loadSheetBuses();
    testGoogleSheetSync().then((diag) => {
      if (diag.configured) {
        setSheetSyncState('success');
      } else if (diag.statusType === 'old_version' || diag.statusType === 'permission_error') {
        setSheetSyncState('needs_setup');
      }
    });
  }, []);

  // Currently active bus record
  const activeBusRecord = useMemo(() => {
    return sheetBuses.find((b) => b.Bus_ID === selectedBusId) || sheetBuses[0];
  }, [sheetBuses, selectedBusId]);

  // Telemetry & GPS State
  const initialCoords = useMemo(() => {
    if (activeBusRecord?.Current_Location) {
      return parseCoordinates(activeBusRecord.Current_Location);
    }
    return { lat: DEFAULT_SCHOOL_COORDS.lat, lng: DEFAULT_SCHOOL_COORDS.lng };
  }, [activeBusRecord]);

  const [latitude, setLatitude] = useState<number>(initialCoords.lat);
  const [longitude, setLongitude] = useState<number>(initialCoords.lng);
  const [accuracy, setAccuracy] = useState<number>(8);
  const [speed, setSpeed] = useState<number | null>(0);
  const [heading, setHeading] = useState<number | null>(0);
  const [isTracking, setIsTracking] = useState<boolean>(() => {
    try {
      return localStorage.getItem('evs_driver_is_tracking') === 'true';
    } catch {
      return false;
    }
  });
  const isTrackingRef = useRef<boolean>(false);
  useEffect(() => {
    isTrackingRef.current = isTracking;
  }, [isTracking]);

  // 1-Click Actual Route Recording (strictly local draft while driving -> 1 compact <=10KB DB overwrite on Save!)
  const [recordRouteId, setRecordRouteId] = useState<'route-1' | 'route-2'>('route-1');
  const [isRecordingRoute, setIsRecordingRoute] = useState<boolean>(() => {
    const draft = loadRecordingDraft('route-1');
    return Boolean(draft?.isRecording);
  });
  const [recordedPoints, setRecordedPoints] = useState<[number, number][]>(() => {
    const draft = loadRecordingDraft('route-1');
    return draft?.points || [];
  });
  const [routeSaveBusy, setRouteSaveBusy] = useState<boolean>(false);
  const [routeRecordMsg, setRouteRecordMsg] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const isRecordingRouteRef = useRef<boolean>(isRecordingRoute);
  const recordRouteIdRef = useRef<'route-1' | 'route-2'>(recordRouteId);
  const recordedPointsRef = useRef<[number, number][]>(recordedPoints);
  useEffect(() => {
    isRecordingRouteRef.current = isRecordingRoute;
  }, [isRecordingRoute]);
  useEffect(() => {
    recordRouteIdRef.current = recordRouteId;
    const draft = loadRecordingDraft(recordRouteId);
    setRecordedPoints(draft?.points || []);
    setIsRecordingRoute(Boolean(draft?.isRecording));
  }, [recordRouteId]);
  useEffect(() => {
    recordedPointsRef.current = recordedPoints;
  }, [recordedPoints]);

  const [gpsError, setGpsError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string>(new Date().toLocaleTimeString('hi-IN'));
  const [fetchingGps, setFetchingGps] = useState<boolean>(false);
  const [updateCount, setUpdateCount] = useState<number>(0);

  // 5-second automated countdown timer
  const [countdown, setCountdown] = useState<number>(5);

  // Keep latest state in refs
  const latestCoordsRef = useRef({ lat: initialCoords.lat, lng: initialCoords.lng, speed: 0, accuracy: 8, heading: 0 });
  useEffect(() => {
    latestCoordsRef.current = { lat: latitude, lng: longitude, speed: speed || 0, accuracy, heading: heading || 0 };
  }, [latitude, longitude, speed, accuracy, heading]);

  const lastWatchBroadcastRef = useRef<number>(0);
  const lastSpeedCalcRef = useRef<{ lat: number; lng: number; time: number } | null>(null);
  const lastAcceptedGpsRef = useRef<{ lat: number; lng: number; time: number; acc: number } | null>(null);
  const [gpsQualityNote, setGpsQualityNote] = useState<string | null>(null);

  // Manager-controlled Auto-Schedule (Summer / Winter start-stop times)
  const [busSchedule, setBusSchedule] = useState<BusTrackingSchedule>(() => loadLocalBusSchedule());
  const [scheduleToast, setScheduleToast] = useState<string | null>(null);
  const [confirmStopDuringSchoolHours, setConfirmStopDuringSchoolHours] = useState<boolean>(false);
  const autoStartedWindowKeyRef = useRef<string>('');
  const autoStoppedWindowKeyRef = useRef<string>('');

  // High-precision GPS filter: rejects weak cell-tower spikes, locks stationary drift, and smooths jitter
  const processIncomingGpsFix = (
    rawLat: number,
    rawLng: number,
    rawAcc: number,
    deviceSpeedMps: number | null,
    rawHeading: number | null
  ): { accepted: boolean; lat: number; lng: number; acc: number; spd: number; hd: number } => {
    const acc = Math.round(rawAcc || 8);
    const nowMs = Date.now();
    const prev = lastAcceptedGpsRef.current;

    // 1. Reject cell-tower / Wi-Fi coarse fallback (> 50m) once a true GPS fix exists
    if (hasRealGpsFixRef.current && acc > 50) {
      setGpsQualityNote(
        `कमज़ोर नेटवर्क/टावर सिग्नल (±${acc}m) अनदेखा किया गया — पिछली सटीक लोकेशन सुरक्षित है`
      );
      return {
        accepted: false,
        lat: latestCoordsRef.current.lat,
        lng: latestCoordsRef.current.lng,
        acc: latestCoordsRef.current.acc || acc,
        spd: 0,
        hd: latestCoordsRef.current.heading || 0,
      };
    }

    if (prev) {
      const distMeters = calculateDistanceKm(prev.lat, prev.lng, rawLat, rawLng) * 1000;
      const elapsedSec = Math.max(0.25, (nowMs - prev.time) / 1000);

      // 2. Reject impossible teleport spikes (> 115 km/h over short interval with imperfect accuracy)
      if (elapsedSec <= 15 && distMeters > Math.max(120, elapsedSec * 32) && acc > 20) {
        setGpsQualityNote(
          `अचानक ${Math.round(distMeters)}m की GPS छलांग रोकी गई (±${acc}m)`
        );
        return {
          accepted: false,
          lat: prev.lat,
          lng: prev.lng,
          acc: prev.acc,
          spd: 0,
          hd: latestCoordsRef.current.heading || 0,
        };
      }

      // 3. Stationary drift lock: prevent pin from wobbling when bus is parked
      const impliedKmh = (distMeters / elapsedSec) * 3.6;
      if (distMeters < 10 && (acc >= 15 || impliedKmh < 3.5)) {
        lastAcceptedGpsRef.current = { ...prev, time: nowMs };
        setGpsQualityNote(null);
        return {
          accepted: true,
          lat: prev.lat,
          lng: prev.lng,
          acc: Math.min(prev.acc, acc),
          spd: 0,
          hd: latestCoordsRef.current.heading || 0,
        };
      }

      // 4. Light smoothing when moving gently (10m – 120m) so marker follows the road cleanly
      if (distMeters >= 10 && distMeters <= 120) {
        const smoothLat = rawLat * 0.78 + prev.lat * 0.22;
        const smoothLng = rawLng * 0.78 + prev.lng * 0.22;
        const spd = computeSpeedKmh(smoothLat, smoothLng, deviceSpeedMps);
        const hd = rawHeading || 0;
        lastAcceptedGpsRef.current = { lat: smoothLat, lng: smoothLng, time: nowMs, acc };
        setGpsQualityNote(null);
        return { accepted: true, lat: smoothLat, lng: smoothLng, acc, spd, hd };
      }
    }

    const spd = computeSpeedKmh(rawLat, rawLng, deviceSpeedMps);
    const hd = rawHeading || 0;
    lastAcceptedGpsRef.current = { lat: rawLat, lng: rawLng, time: nowMs, acc };
    setGpsQualityNote(null);
    return { accepted: true, lat: rawLat, lng: rawLng, acc, spd, hd };
  };

  // Compute live speed in km/h: Uses device GPS speed if present, or calculates delta distance / delta time
  const computeSpeedKmh = (lat: number, lng: number, deviceSpeedMps: number | null): number => {
    // If device provides valid speed in m/s, convert to km/h
    if (typeof deviceSpeedMps === 'number' && deviceSpeedMps > 0) {
      return Math.round(deviceSpeedMps * 3.6);
    }

    const now = Date.now();
    const prev = lastSpeedCalcRef.current;
    lastSpeedCalcRef.current = { lat, lng, time: now };

    if (prev && prev.time) {
      const timeDiffSec = (now - prev.time) / 1000;
      if (timeDiffSec >= 1 && timeDiffSec <= 60) {
        const R = 6371e3; // Earth radius in meters
        const phi1 = (prev.lat * Math.PI) / 180;
        const phi2 = (lat * Math.PI) / 180;
        const deltaPhi = ((lat - prev.lat) * Math.PI) / 180;
        const deltaLambda = ((lng - prev.lng) * Math.PI) / 180;
        const a =
          Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
          Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
        const distMeters = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

        // Filter out small stationary GPS jitter (less than 5m)
        if (distMeters >= 5) {
          const kmh = Math.round((distMeters / timeDiffSec) * 3.6);
          if (kmh <= 100) {
            return kmh;
          }
        }
      }
    }
    return 0;
  };

  const [vanStatus, setVanStatus] = useState<'running' | 'stopped'>(() => {
    try {
      return localStorage.getItem('evs_driver_is_tracking') === 'true' ? 'running' : 'stopped';
    } catch {
      return 'stopped';
    }
  });
  const [sosActive, setSosActive] = useState<boolean>(false);
  const [sosMessage, setSosMessage] = useState<string>('');
  const [mapViewType, setMapViewType] = useState<'satellite' | 'google' | 'osm'>('satellite');

  // Sync isTracking to localStorage whenever it changes
  useEffect(() => {
    try {
      localStorage.setItem('evs_driver_is_tracking', isTracking ? 'true' : 'false');
    } catch {}
  }, [isTracking]);

  // Refs for tracking
  const watchIdRef = useRef<number | null>(null);
  const timer15sRef = useRef<NodeJS.Timeout | null>(null);
  const countdownIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const wakeLockRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioOscillatorRef = useRef<OscillatorNode | null>(null);
  const trackingWorkerRef = useRef<Worker | null>(null);
  const audioKeepAliveIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const noSleepVideoRef = useRef<HTMLVideoElement | null>(null);

  // Screen Wake Active indicator state
  const [isScreenWakeActive, setIsScreenWakeActive] = useState<boolean>(false);

  // HTML5 Inline Loop Video (NoSleep Polyfill):
  // Keeps Android Chrome / iOS Safari active without screen lock even on older devices
  const startNoSleepVideo = () => {
    try {
      if (!noSleepVideoRef.current && typeof document !== 'undefined') {
        const v = document.createElement('video');
        v.setAttribute('playsinline', '');
        v.setAttribute('webkit-playsinline', '');
        v.setAttribute('muted', '');
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        // 1x1 blank base64 video
        v.src = 'data:video/mp4;base64,AAAAHGZ0eXBtcDQyAAAAAG1wNDJpc29tYXZjMQAAADpmcmVlAAAALm1kYXQAAAAAAAABAAAAAgAAAAEAAAAAAQAAAAEAAAAAAAABAAAAAQAAAAAAAABtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAAAABAAABAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAQAAABHB0cmFrAAAAXHRraGQAAAAHAAAAAAAAAAAAAAAAAQAAAAAAAPoAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAQAAACWRpbmYAAAAUaGZ0eXAAAAA=';
        v.style.position = 'fixed';
        v.style.bottom = '0';
        v.style.right = '0';
        v.style.width = '1px';
        v.style.height = '1px';
        v.style.opacity = '0.01';
        v.style.pointerEvents = 'none';
        v.style.zIndex = '-9999';
        document.body.appendChild(v);
        noSleepVideoRef.current = v;
      }
      if (noSleepVideoRef.current) {
        noSleepVideoRef.current.play().catch(() => {});
      }
    } catch (e) {
      console.warn('NoSleep video error:', e);
    }
  };

  const stopNoSleepVideo = () => {
    try {
      if (noSleepVideoRef.current) {
        noSleepVideoRef.current.pause();
        if (noSleepVideoRef.current.parentNode) {
          noSleepVideoRef.current.parentNode.removeChild(noSleepVideoRef.current);
        }
        noSleepVideoRef.current = null;
      }
    } catch {}
  };

  // Acquire Screen Wake Lock so screen doesn't automatically sleep while tracking is active
  const requestWakeLock = async () => {
    startNoSleepVideo();
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        setIsScreenWakeActive(true);
        wakeLockRef.current.addEventListener('release', () => {
          wakeLockRef.current = null;
          setIsScreenWakeActive(false);
        });
      } catch (e) {
        console.warn('Wake Lock request failed:', e);
        setIsScreenWakeActive(true); // Video keep-alive is active
      }
    } else {
      setIsScreenWakeActive(true); // Video keep-alive is active
    }
  };

  const releaseWakeLock = () => {
    stopNoSleepVideo();
    if (wakeLockRef.current) {
      try {
        wakeLockRef.current.release();
      } catch {}
      wakeLockRef.current = null;
    }
    setIsScreenWakeActive(false);
  };

  // WhatsApp-style Background Keep-Alive Audio:
  // Mobile browsers (Android Chrome, iOS Safari) suspend JavaScript execution and GPS
  // when the screen is turned off or phone is locked unless an audio session is active.
  // We keep an inaudible audio stream looping continuously so the browser does NOT suspend tracking!
  const startKeepAliveAudio = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!audioContextRef.current && AudioCtx) {
        audioContextRef.current = new AudioCtx();
      }
      if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
        audioContextRef.current.resume();
      }

      if (audioContextRef.current && !audioOscillatorRef.current) {
        const osc = audioContextRef.current.createOscillator();
        const gain = audioContextRef.current.createGain();
        // 25Hz inaudible frequency & ultra-low gain
        osc.frequency.setValueAtTime(25, audioContextRef.current.currentTime);
        gain.gain.setValueAtTime(0.00005, audioContextRef.current.currentTime);
        osc.connect(gain);
        gain.connect(audioContextRef.current.destination);
        osc.start();
        audioOscillatorRef.current = osc;
      }

      // Interval watchdog: Ensure audio context stays active even if OS tries to suspend it
      if (!audioKeepAliveIntervalRef.current) {
        audioKeepAliveIntervalRef.current = setInterval(() => {
          if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
            audioContextRef.current.resume().catch(() => {});
          }
        }, 5000);
      }
    } catch (e) {
      console.warn('Keep-alive audio could not start:', e);
    }
  };

  const stopKeepAliveAudio = () => {
    try {
      if (audioKeepAliveIntervalRef.current) {
        clearInterval(audioKeepAliveIntervalRef.current);
        audioKeepAliveIntervalRef.current = null;
      }
      if (audioOscillatorRef.current) {
        audioOscillatorRef.current.stop();
        audioOscillatorRef.current.disconnect();
        audioOscillatorRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    } catch {}
  };

  // BroadcastChannel for instant local cross-tab communication
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        broadcastChannelRef.current = new BroadcastChannel('evs_school_van_tracking');
      }
    } catch (e) {
      console.warn('BroadcastChannel error', e);
    }
    return () => {
      if (broadcastChannelRef.current) {
        broadcastChannelRef.current.close();
      }
    };
  }, []);

  // Update coords when bus selection changes if not tracking
  useEffect(() => {
    if (!isTracking && activeBusRecord) {
      const coords = parseCoordinates(activeBusRecord.Current_Location);
      setLatitude(coords.lat);
      setLongitude(coords.lng);
      latestCoordsRef.current.lat = coords.lat;
      latestCoordsRef.current.lng = coords.lng;
    }
  }, [activeBusRecord, isTracking]);

  // Broadcast and sync location to Sheet and server API
  const broadcastLocation = (
    lat: number,
    lng: number,
    spd: number | null,
    acc: number,
    hdg: number | null,
    options?: { force?: boolean; customStatus?: 'running' | 'stopped' }
  ) => {
    // Guard clause: If tracking is off and not explicitly forced, do not send telemetry
    if (!isTrackingRef.current && !options?.force) {
      return;
    }

    const currentStatus = options?.customStatus || (isTrackingRef.current ? 'running' : 'stopped');
    setSyncStatus('syncing');
    const dName = loggedDriver?.Name || activeBusRecord?.Driver_Name || (cleanMode ? 'Driver' : 'Amjad');
    const dPhone = String(loggedDriver?.Mobile_number || (cleanMode ? '' : '9761081818'));
    const bId = selectedBusId || activeBusRecord?.Bus_ID || (cleanMode ? 'BUS-01' : '121212');
    const locStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    const packet: VanTelemetry = {
      busId: bId,
      driverName: dName,
      driverPhone: dPhone,
      driverUserId: loggedDriver?.User_ID || '',
      driverUsername: loggedDriver?.Username || '',
      currentLocationStr: locStr,
      latitude: lat,
      longitude: lng,
      accuracy: Math.round(acc),
      speed: spd !== null ? Math.round(spd) : 0,
      heading: hdg,
      lastUpdated: getLocalTimestamp(),
      status: currentStatus,
      sosAlert: sosActive,
      sosMessage: sosActive ? sosMessage || 'आपातकालीन सहायता आवश्यक है!' : undefined,
      isLiveFromSheet: false,
    };

    // 1. Cross-Device API & Persistent WebSocket (Transmits to server so manager & parents receive it instantly)
    syncLocationToSharedApi(packet);

    // 1b. If actual route recording is ON, append locally (ZERO DB writes while driving!)
    if (isRecordingRouteRef.current) {
      const appended = appendGpsPointToDraft(recordedPointsRef.current, lat, lng, acc);
      if (appended.added) {
        recordedPointsRef.current = appended.points;
        setRecordedPoints(appended.points);
        saveRecordingDraft(
          {
            routeId: recordRouteIdRef.current,
            busId: bId,
            isRecording: true,
            startedAt: new Date().toISOString(),
            points: appended.points,
          },
          recordRouteIdRef.current
        );
      }
    }

    // 2. Service Worker sync: Store last location in SW for background sync
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
      try {
        navigator.serviceWorker.controller.postMessage({
          type: 'STORE_LAST_LOCATION',
          payload: packet,
        });
      } catch {}
    }

    // 3. BroadcastChannel (Instant real-time update in manager tab on same device)
    if (broadcastChannelRef.current) {
      try {
        broadcastChannelRef.current.postMessage({ type: 'VAN_LOCATION_UPDATE', payload: packet });
      } catch (e) {
        console.warn('BroadcastChannel post error:', e);
      }
    }

    // 4. Save in localStorage for cross-tab persistence
    try {
      const stored = localStorage.getItem('evs_van_live_locations');
      const allVans = stored ? JSON.parse(stored) : {};
      allVans[bId] = packet;
      localStorage.setItem('evs_van_live_locations', JSON.stringify(allVans));
    } catch (e) {
      console.warn('localStorage error:', e);
    }

    // 4. Sync to Google Apps Script / Google Sheets "Bus_Tracking" backend
    syncLocationToSheetBackend({
      busId: bId,
      driverName: dName,
      latitude: lat,
      longitude: lng,
      speed: spd,
      status: currentStatus,
    }).then((res) => {
      if (res.success) {
        setSheetSyncState('success');
      } else {
        setSheetSyncState('needs_setup');
      }
    });

    setSyncStatus('synced');
    setUpdateCount((c) => c + 1);
    setLastUpdatedTime(new Date().toLocaleTimeString('hi-IN'));
    setTimeout(() => setSyncStatus('idle'), 2000);
  };

  const handleGeolocationError = (err: GeolocationPositionError, allowStopOnDeny = true) => {
    if (err.code === 1) {
      setGpsStatus('permission_denied');
      setGpsError(
        'फ़ोन ने Location (GPS) की अनुमति नहीं दी है। ऊपर 🔒 ताले (Site Settings) में Location को "Allow" करें और नीचे "🔄 दोबारा GPS चालू करें" दबाएं।'
      );
      if (allowStopOnDeny && isTrackingRef.current) {
        isTrackingRef.current = false;
        stopTrackingServices();
        setIsTracking(false);
        setVanStatus('stopped');
      }
    } else if (err.code === 2) {
      setGpsStatus('signal_error');
      setGpsError(
        'फ़ोन का GPS (Location) बंद है! कृपया मोबाइल की ऊपर से पट्टी (Notification Bar) खींचकर 📍 Location ON करें और पुनः प्रयास करें।'
      );
    } else if (err.code === 3) {
      setGpsStatus('signal_error');
      setGpsError(
        'GPS सिग्नल पकड़ने में समय लग रहा है (कमज़ोर नेटवर्क/छत के नीचे)। कृपया फ़ोन को खिड़की/डैशबोर्ड के पास रखें और दोबारा दबाएं।'
      );
    } else {
      setGpsStatus('signal_error');
      setGpsError(err.message || 'GPS सिग्नल नहीं मिला। कृपया Location चालू रखें।');
    }
  };

  // Immediate High Accuracy GPS Capture from device
  const captureCurrentGps = (onSuccess?: (lat: number, lng: number) => void, forceSend = false) => {
    if (!('geolocation' in navigator)) {
      setGpsStatus('permission_denied');
      setGpsError('इस ब्राउज़र में Geolocation (GPS) उपलब्ध नहीं है।');
      return;
    }
    setFetchingGps(true);
    setGpsStatus('acquiring');
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFetchingGps(false);
        const filtered = processIncomingGpsFix(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy || 8,
          pos.coords.speed,
          pos.coords.heading
        );
        if (!filtered.accepted) {
          // Even if coarse reading was rejected, keep previous locked coordinates if we had a fix
          return;
        }
        hasRealGpsFixRef.current = true;
        setGpsStatus('locked');
        setGpsError(null);
        const { lat, lng, acc, spd, hd } = filtered;

        setLatitude(lat);
        setLongitude(lng);
        setAccuracy(acc);
        setSpeed(spd);
        setHeading(hd);
        latestCoordsRef.current = { lat, lng, speed: spd, accuracy: acc, heading: hd };

        broadcastLocation(lat, lng, spd, acc, hd, { force: forceSend || isTrackingRef.current });
        if (onSuccess) onSuccess(lat, lng);
      },
      (err) => {
        setFetchingGps(false);
        console.warn('GPS single capture note:', err.message);
        handleGeolocationError(err, true);
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  };

  // Perform 5-second cycle GPS capture and sheet update
  const execute5sUpdate = () => {
    if (!isTrackingRef.current) return;
    if (!hasRealGpsFixRef.current) {
      // Try capturing a real GPS coordinate if we haven't locked one yet
      return;
    }
    const cur = latestCoordsRef.current;
    broadcastLocation(cur.lat, cur.lng, cur.speed, cur.accuracy, cur.heading);
    setCountdown(5);
  };

  // Stop active hardware watching, background worker and intervals
  const stopTrackingServices = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (timer15sRef.current) {
      clearInterval(timer15sRef.current);
      timer15sRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (trackingWorkerRef.current) {
      try {
        trackingWorkerRef.current.postMessage({ action: 'STOP_TRACKING' });
        trackingWorkerRef.current.terminate();
      } catch {}
      trackingWorkerRef.current = null;
    }
    releaseWakeLock();
    stopKeepAliveAudio();
  };

  // Start continuous GPS tracking, Web Worker heartbeat, wake lock, keep-alive audio and intervals
  const startTrackingServices = () => {
    // Keep screen on & keep audio session alive so OS does not sleep JS/GPS
    requestWakeLock();
    startKeepAliveAudio();
    setGpsStatus(hasRealGpsFixRef.current ? 'locked' : 'acquiring');
    setGpsError(null);
    setCountdown(5);

    // 1. Trigger immediate high-accuracy single GPS lock right on tap (much faster than waiting for watchPosition)
    captureCurrentGps(undefined, true);

    // 2. Watch device movement for continuous precision (transmits whenever device moves!)
    if ('geolocation' in navigator) {
      try {
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        const id = navigator.geolocation.watchPosition(
          (pos) => {
            const filtered = processIncomingGpsFix(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.accuracy || 8,
              pos.coords.speed,
              pos.coords.heading
            );
            if (!filtered.accepted) {
              return;
            }
            const { lat, lng, spd, acc, hd } = filtered;

            hasRealGpsFixRef.current = true;
            setGpsStatus('locked');
            setLatitude(lat);
            setLongitude(lng);
            setAccuracy(acc);
            setSpeed(spd);
            setHeading(hd);
            setGpsError(null);
            latestCoordsRef.current = { lat, lng, speed: spd, accuracy: acc, heading: hd };

            // CONTINUOUS MOVEMENT BROADCAST! (Throttled at most once every 3 seconds)
            const now = Date.now();
            if (isTrackingRef.current && now - lastWatchBroadcastRef.current >= 3000) {
              lastWatchBroadcastRef.current = now;
              broadcastLocation(lat, lng, spd, acc, hd);
            }
          },
          (err) => {
            console.warn('Geolocation watch error:', err.message);
            handleGeolocationError(err, true);
          },
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 1000,
          }
        );
        watchIdRef.current = id;
      } catch (e: any) {
        console.warn('GPS start failed:', e);
        setGpsStatus('signal_error');
        setGpsError('GPS शुरू करने में समस्या आई। कृपया पुनः प्रयास करें।');
      }
    }

    // 3. Web Worker heartbeat (Runs uninterrupted in background thread even when screen is locked)
    try {
      if (typeof window !== 'undefined' && 'Worker' in window) {
        if (trackingWorkerRef.current) {
          trackingWorkerRef.current.terminate();
        }
        const worker = new Worker('/trackingWorker.js');
        worker.onmessage = (e) => {
          const msg = e.data;
          if (msg.type === 'TICK') {
            setCountdown(msg.countdown);
          } else if (msg.type === 'TRIGGER_UPDATE') {
            setCountdown(5);
            execute5sUpdate();
          }
        };
        worker.postMessage({ action: 'START_TRACKING' });
        trackingWorkerRef.current = worker;
      }
    } catch (e) {
      console.warn('Web worker initialization failed, relying on interval:', e);
    }

    // 4. Foreground fallback countdown timer (in case Web Worker is blocked)
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    countdownIntervalRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          return 5;
        }
        return prev - 1;
      });
    }, 1000);

    // 5. Foreground fallback 5-second timer
    if (timer15sRef.current) clearInterval(timer15sRef.current);
    timer15sRef.current = setInterval(() => {
      execute5sUpdate();
    }, 5000);
  };

  // Auto-resume tracking on initial mount / reload OR 1-click autoTrack magic link
  useEffect(() => {
    if (loggedDriver && (isTracking || (autoStartFromLink && !autoStartedLinkRef.current))) {
      autoStartedLinkRef.current = true;
      isTrackingRef.current = true;
      setIsTracking(true);
      setVanStatus('running');
      startTrackingServices();
    }
    return () => {
      stopTrackingServices();
    };
  }, [loggedDriver, autoStartFromLink]);

  // Sync Manager-controlled Auto-Schedule on mount & every 30s + WebSocket/custom event
  useEffect(() => {
    let active = true;
    const loadSched = () => {
      fetchBusScheduleFromApi().then((s) => {
        if (active) setBusSchedule(s);
      });
    };
    loadSched();
    const pollId = setInterval(loadSched, 30000);
    const onLocalSchedUpdate = () => setBusSchedule(loadLocalBusSchedule());
    window.addEventListener(BUS_SCHEDULE_UPDATED_EVENT, onLocalSchedUpdate);
    return () => {
      active = false;
      clearInterval(pollId);
      window.removeEventListener(BUS_SCHEDULE_UPDATED_EVENT, onLocalSchedUpdate);
    };
  }, []);

  // Auto-Start at scheduled morning time & Auto-Stop after school stop time
  useEffect(() => {
    if (!loggedDriver) return;
    const checkScheduleWindow = () => {
      if (!busSchedule.enabled) return;
      const st = evaluateBusScheduleStatus(busSchedule);
      const windowKey = `${st.dayKey}_${busSchedule.startTime}_${busSchedule.stopTime}`;

      if (st.isWithinWindow) {
        if (!isTrackingRef.current && autoStartedWindowKeyRef.current !== windowKey) {
          autoStartedWindowKeyRef.current = windowKey;
          isTrackingRef.current = true;
          setIsTracking(true);
          setVanStatus('running');
          setCountdown(5);
          startTrackingServices();
          setScheduleToast(
            `⏰ ऑटो शेड्यूल (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)}): लाइव लोकेशन स्वतः चालू हो गई!`
          );
          setTimeout(() => setScheduleToast(null), 6000);
        }
      } else if (st.pastStopTime && isTrackingRef.current && autoStoppedWindowKeyRef.current !== windowKey) {
        autoStoppedWindowKeyRef.current = windowKey;
        isTrackingRef.current = false;
        stopTrackingServices();
        setIsTracking(false);
        setVanStatus('stopped');
        setGpsStatus('idle');
        setCountdown(5);
        broadcastLocation(latitude, longitude, 0, accuracy, heading, { force: true, customStatus: 'stopped' });
        setScheduleToast(
          `⏰ निर्धारित समय (${formatHHMM12Hr(busSchedule.stopTime)}) पूरा — लोकेशन ऑटो-बंद हो गई।`
        );
        setTimeout(() => setScheduleToast(null), 7000);
      }
    };

    checkScheduleWindow();
    const timer = setInterval(checkScheduleWindow, 15000);
    return () => clearInterval(timer);
  }, [loggedDriver, busSchedule, latitude, longitude, accuracy, heading]);

  const executeForceStopTracking = () => {
    setConfirmStopDuringSchoolHours(false);
    isTrackingRef.current = false;
    stopTrackingServices();
    setIsTracking(false);
    setVanStatus('stopped');
    setGpsStatus('idle');
    setCountdown(5);
    // Inform backend and manager view that tracking has explicitly stopped
    broadcastLocation(latitude, longitude, 0, accuracy, heading, { force: true, customStatus: 'stopped' });
  };

  // Start / Stop Live GPS Tracking (with 5s interval & continuous movement broadcast)
  const toggleTracking = () => {
    if (isTracking) {
      const schedStatus = evaluateBusScheduleStatus(busSchedule);
      if (busSchedule.lockDriverStop && schedStatus.isWithinWindow && !confirmStopDuringSchoolHours) {
        setConfirmStopDuringSchoolHours(true);
        return;
      }
      executeForceStopTracking();
    } else {
      setConfirmStopDuringSchoolHours(false);
      // START TRACKING (5 seconds cycle + continuous movement broadcast)
      setGpsError(null);
      isTrackingRef.current = true;
      setIsTracking(true);
      setVanStatus('running');
      setCountdown(5);
      startTrackingServices();
    }
  };

  // Re-acquire WakeLock and trigger instant refresh if app comes back to view
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isTrackingRef.current) {
        requestWakeLock();
        startKeepAliveAudio();
        execute5sUpdate();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isTracking]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      releaseWakeLock();
      stopKeepAliveAudio();
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (timer15sRef.current) clearInterval(timer15sRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    };
  }, []);

  // Trigger Emergency SOS
  const handleTriggerSos = () => {
    const isNowActive = !sosActive;
    setSosActive(isNowActive);
    const msg = isNowActive ? '🚨 आपातकालीन सहायता आवश्यक है!' : '';
    setSosMessage(msg);

    const bId = selectedBusId || (cleanMode ? 'BUS-01' : 'ecad7ddc');
    const packet: VanTelemetry = {
      busId: bId,
      driverName: loggedDriver?.Name || (cleanMode ? 'Driver' : 'Amjad'),
      driverPhone: String(loggedDriver?.Mobile_number || (cleanMode ? '' : '9761081818')),
      driverUserId: loggedDriver?.User_ID,
      currentLocationStr: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
      latitude,
      longitude,
      accuracy,
      speed,
      heading,
      lastUpdated: getLocalTimestamp(),
      status: vanStatus,
      sosAlert: isNowActive,
      sosMessage: msg,
    };

    syncLocationToSharedApi(packet);

    if (broadcastChannelRef.current) {
      broadcastChannelRef.current.postMessage({ type: 'VAN_LOCATION_UPDATE', payload: packet });
    }

    try {
      const stored = localStorage.getItem('evs_van_live_locations');
      const allVans = stored ? JSON.parse(stored) : {};
      allVans[bId] = packet;
      localStorage.setItem('evs_van_live_locations', JSON.stringify(allVans));
    } catch {}
  };

  // Driver Login (Verified server-side — zero client-side passwords or backdoors)
  const handleDriverLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const cleanIn = loginInput.trim();
    const cleanPass = passwordInput.trim();

    if (!cleanIn || (authMode === 'mpin' ? cleanPass.replace(/\D/g, '').length !== 4 : !cleanPass)) {
      setLoginError(
        authMode === 'mpin'
          ? 'कृपया मोबाइल नंबर/यूज़रनेम और 4-अंक का MPIN दर्ज करें।'
          : 'कृपया मोबाइल नंबर/यूज़रनेम और पासवर्ड दोनों दर्ज करें।'
      );
      return;
    }

    const authResult = await ensureStaffSessionToken(
      { Username: cleanIn, User_ID: cleanIn, Mobile_number: cleanIn },
      'driver',
      authMode === 'mpin' ? cleanPass.replace(/\D/g, '') : cleanPass,
      authMode
    );

    if (authResult.token && authResult.user) {
      const safeDriver: SchoolUser = { ...authResult.user, Password: '' };
      setLoggedDriver(safeDriver);
      try {
        localStorage.setItem('evs_logged_driver', JSON.stringify(safeDriver));
      } catch {}
      if (onDriverLogin) {
        onDriverLogin(safeDriver);
      }
      setLoginInput('');
      setPasswordInput('');
    } else {
      setLoginError(
        authResult.error || 'अमान्य ड्राइवर लॉगिन। मोबाइल/यूज़रनेम और पासवर्ड जांचें।'
      );
    }
  };

  const handleLogout = () => {
    if (isTracking) {
      toggleTracking();
    }
    setStoredStaffToken('');
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
    setLoggedDriver(null);
    localStorage.removeItem('evs_logged_driver');
    if (onDriverLogout) {
      onDriverLogout();
    }
  };

  // Map Embed URLs
  const googleSatelliteEmbedUrl = `https://maps.google.com/maps?q=${latitude},${longitude}&t=k&hl=hi&z=17&output=embed`;
  const googleMapEmbedUrl = `https://maps.google.com/maps?q=${latitude},${longitude}&hl=hi&z=16&output=embed`;
  const delta = 0.015;
  const osmEmbedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${longitude - delta}%2C${latitude - delta}%2C${longitude + delta}%2C${latitude + delta}&layer=mapnik&marker=${latitude}%2C${longitude}`;

  if (!loggedDriver) {
    return (
      <div className="max-w-md mx-auto my-8 animate-fadeIn">
        {/* Back Button */}
        {(onBackToHome || onBackToApp) && (
          <button
            type="button"
            onClick={() => {
              if (onBackToHome) onBackToHome();
              else if (onBackToApp) onBackToApp();
            }}
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-blue-900 bg-white hover:bg-slate-100 border border-slate-200 px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-xs mb-4"
          >
            <i className="fa-solid fa-arrow-left"></i>
            <span>← वापस जाएं (Back to Role Selection)</span>
          </button>
        )}

        <div className="bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden">
          <div className="bg-gradient-to-br from-emerald-900 via-teal-900 to-[#0c2340] p-6 text-white text-center relative">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500 text-white flex items-center justify-center text-3xl mx-auto mb-3 shadow-lg shadow-emerald-600/30 border-2 border-emerald-300">
              <i className="fa-solid fa-van-shuttle"></i>
            </div>
            <span className="inline-block px-3 py-0.5 rounded-full bg-emerald-400/20 text-emerald-300 text-[11px] font-bold tracking-wide border border-emerald-400/30 uppercase mb-1">
              सुरक्षित वैन परिवहन (Driver Portal)
            </span>
            <h2 className="text-xl font-extrabold tracking-tight">ड्राइवर लॉगिन</h2>
            <p className="text-xs text-emerald-100/80 mt-1">
              वैन लाइव लोकेशन प्रसारण एवं रूट ट्रैकिंग हेतु कृपया लॉगिन करें
            </p>
          </div>

          <div className="p-6 space-y-4">
            {/* Single Device Active Session Lock Notification */}
            {activeOtherSession && (
              <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl text-xs space-y-2">
                <div className="flex items-center gap-2 font-black text-amber-900">
                  <i className="fa-solid fa-shield-halved text-amber-600"></i>
                  <span>एकल डिवाइस सुरक्षा (Single Session Rule)</span>
                </div>
                <p className="text-amber-800 leading-relaxed">
                  इस डिवाइस पर वर्तमान में <strong>{activeOtherSession.labelHindi} ({activeOtherSession.name})</strong> लॉगिन हैं। स्कूल नियमानुसार एक समय में केवल एक ही व्यक्ति लॉगिन रह सकता है।
                </p>
                <div className="pt-2 flex flex-wrap gap-2">
                  {onLogoutOtherSession && (
                    <button
                      type="button"
                      onClick={onLogoutOtherSession}
                      className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg cursor-pointer text-xs flex items-center gap-1.5 shadow-xs"
                    >
                      <i className="fa-solid fa-right-from-bracket"></i>
                      <span>वर्तमान सत्र लॉगआउट करें</span>
                    </button>
                  )}
                  {onBackToHome && (
                    <button
                      type="button"
                      onClick={onBackToHome}
                      className="px-3.5 py-1.5 bg-[#0c2340] text-amber-300 font-bold rounded-lg cursor-pointer text-xs"
                    >
                      <span>पोर्टल पर वापस जाएं</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {loginError && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl font-bold flex items-start gap-2">
                <i className="fa-solid fa-triangle-exclamation text-rose-600 mt-0.5 shrink-0"></i>
                <div>{loginError}</div>
              </div>
            )}

            {driversFromUsers.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-bold text-slate-600">
                  पंजीकृत ड्राइवर (नंबर भरने के लिए क्लिक करें):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {driversFromUsers.map((drv) => (
                    <button
                      key={drv.User_ID || drv.Mobile_number}
                      type="button"
                      onClick={() => {
                        setLoginInput(String(drv.Mobile_number || drv.Username || '').trim());
                        if (loginError) setLoginError(null);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-extrabold cursor-pointer transition-colors"
                    >
                      🚐 {drv.Name} ({drv.Mobile_number})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleDriverLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  मोबाइल नंबर या यूजरनेम
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                    <i className="fa-solid fa-phone"></i>
                  </span>
                  <input
                    type="text"
                    value={loginInput}
                    onChange={(e) => {
                      setLoginInput(e.target.value);
                      if (loginError) setLoginError(null);
                    }}
                    placeholder="पंजीकृत मोबाइल नंबर या यूज़रनेम"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => { setAuthMode('password'); setPasswordInput(''); setLoginError(null); }}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${authMode === 'password' ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600'}`}
                >
                  पासवर्ड
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthMode('mpin'); setPasswordInput(''); setLoginError(null); }}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${authMode === 'mpin' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600'}`}
                >
                  4-अंक MPIN
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {authMode === 'mpin' ? '4-अंक का MPIN' : 'पासवर्ड (Password)'}
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 text-sm pointer-events-none">
                    <i className="fa-solid fa-lock"></i>
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    inputMode={authMode === 'mpin' ? 'numeric' : undefined}
                    maxLength={authMode === 'mpin' ? 4 : undefined}
                    value={passwordInput}
                    onChange={(e) => {
                      const val = authMode === 'mpin' ? e.target.value.replace(/\D/g, '').slice(0, 4) : e.target.value;
                      setPasswordInput(val);
                      if (loginError) setLoginError(null);
                    }}
                    placeholder={authMode === 'mpin' ? '••••' : 'पासवर्ड दर्ज करें'}
                    className={`w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none ${authMode === 'mpin' ? 'tracking-[0.5em] text-center font-black text-lg' : ''}`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'छुपाएं' : 'देखें'}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                  >
                    <i className={`fa-solid ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-right-from-bracket"></i>
                <span>लॉगिन करें (Login as Driver)</span>
              </button>
            </form>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 flex items-start gap-2">
              <i className="fa-solid fa-shield-halved text-emerald-600 mt-0.5 shrink-0"></i>
              <div>
                <span className="font-bold">सुरक्षा नियम:</span> केवल स्कूल में पंजीकृत अधिकृत ड्राइवर ही इस पोर्टल में लॉगिन कर सकते हैं। बिना लॉगिन के लोकेशन शेयर नहीं होती — या मैनेजर द्वारा भेजा गया <strong>1-क्लिक ड्राइवर WhatsApp लिंक</strong> सीधे खोलें।
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* GIANT 1-TAP GPS ACTIVATION CARD (ZERO SCROLLING FOR DRIVER!) */}
      <div
        className={`rounded-3xl p-4 sm:p-6 shadow-xl border-2 transition-all ${
          isTracking
            ? gpsStatus === 'acquiring'
              ? 'bg-amber-50 border-amber-400'
              : 'bg-emerald-50 border-emerald-500'
            : gpsError
            ? 'bg-rose-50 border-rose-400'
            : 'bg-white border-emerald-500/40'
        }`}
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5">
              <span
                className={`w-3.5 h-3.5 rounded-full shrink-0 ${
                  isTracking
                    ? gpsStatus === 'locked'
                      ? 'bg-emerald-500 animate-ping'
                      : 'bg-amber-500 animate-pulse'
                    : 'bg-slate-400'
                }`}
              />
              <div>
                <div className="text-sm sm:text-base font-black text-slate-900">
                  {isTracking
                    ? gpsStatus === 'acquiring'
                      ? '📡 फ़ोन का GPS सिग्नल पकड़ा जा रहा है...'
                      : '🟢 लाइव लोकेशन चालू है — स्कूल व पेरेंट्स को दिख रही है!'
                    : '📍 वैन की लाइव लोकेशन अभी बंद है'}
                </div>
                <div className="text-[11px] text-slate-600 font-semibold">
                  गाड़ी ID: <span className="font-mono font-black text-slate-900">{selectedBusId}</span>
                  {' · '}ड्राइवर: <strong>{loggedDriver?.Name || 'Driver'}</strong>
                  {isTracking && (
                    <span> · अगला ऑटो-अपडेट: <strong className="font-mono">{countdown}s</strong></span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* GIANT FULL-WIDTH 1-TAP BUTTON */}
          <button
            type="button"
            onClick={toggleTracking}
            className={`w-full py-5 px-6 rounded-2xl font-black text-base sm:text-xl flex items-center justify-center gap-3 shadow-xl transition-all cursor-pointer active:scale-[0.99] ${
              isTracking
                ? 'bg-rose-600 hover:bg-rose-700 text-white ring-4 ring-rose-300/40'
                : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white ring-4 ring-emerald-400/35'
            }`}
          >
            <i className={`fa-solid ${isTracking ? 'fa-stop-circle text-2xl' : 'fa-location-crosshairs text-2xl'}`}></i>
            <span>
              {isTracking
                ? '⏹️ लाइव लोकेशन बंद करें (STOP GPS)'
                : '📍 1-क्लिक: लाइव लोकेशन चालू करें (START GPS)'}
            </span>
          </button>

          {/* CLEAR HINDI GPS PERMISSION / LOCATION-OFF RECOVERY BOX */}
          {gpsError && (
            <div className="p-4 rounded-2xl bg-rose-100/90 border-2 border-rose-400 text-rose-950 space-y-2.5 text-xs">
              <div className="font-black text-sm flex items-center gap-2 text-rose-800">
                <i className="fa-solid fa-triangle-exclamation text-base"></i>
                <span>GPS चालू करने में अड़चन:</span>
              </div>
              <p className="font-bold leading-relaxed">{gpsError}</p>
              <div className="bg-white/80 rounded-xl p-2.5 text-[11px] text-slate-800 space-y-1 font-semibold">
                <div>1. मोबाइल की ऊपर की स्क्रीन नीचे खींचें और <strong>📍 Location (GPS)</strong> ON करें।</div>
                <div>2. Chrome में ऊपर लिंक के पास <strong>🔒 ताले / सेटिंग आइकन</strong> दबाकर <strong>Permissions → Location → Allow</strong> चुनें।</div>
                <div>3. अब नीचे हरा बटन दबाएं:</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setGpsError(null);
                  isTrackingRef.current = true;
                  setIsTracking(true);
                  setVanStatus('running');
                  startTrackingServices();
                }}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md"
              >
                <i className="fa-solid fa-rotate-right"></i>
                <span>🔄 दोबारा GPS चालू करें (Retry Now)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* HEADER BANNER */}
      <div className="bg-gradient-to-r from-emerald-800 via-teal-900 to-[#0c2340] rounded-3xl p-6 sm:p-7 text-white shadow-xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-black tracking-wide uppercase border border-emerald-400/30 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span>ड्राइवर GPS पोर्टल (Driver Portal)</span>
              </span>
              <span className="text-xs text-amber-300 font-bold bg-amber-400/20 border border-amber-400/30 px-2.5 py-0.5 rounded-full">
                ⏱️ हर 5 सेकंड व मूवमेंट पर गूगल शीट ऑटो-अपडेट
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2.5">
              <i className="fa-solid fa-van-shuttle text-amber-400"></i>
              <span>वैन लाइव लोकेशन ब्रॉडकास्ट</span>
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 max-w-xl">
              ड्राइवर: <strong>{loggedDriver?.Name || 'Driver'}</strong>{loggedDriver?.Mobile_number ? ` (फोन: ${loggedDriver.Mobile_number})` : ''} • गाड़ी: <strong className="font-mono text-amber-300">{selectedBusId || 'Not Selected'}</strong>
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">

            {(onOpenManagerTracker || onBackToApp || onBackToHome) && (
              <button
                type="button"
                onClick={() => {
                  if (onOpenManagerTracker) onOpenManagerTracker();
                  else if (onBackToApp) onBackToApp();
                  else if (onBackToHome) onBackToHome();
                }}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all border border-white/20 flex items-center gap-1.5 cursor-pointer backdrop-blur-sm"
              >
                <i className="fa-solid fa-arrow-left"></i>
                <span>मैनेजर ट्रैकर देखें</span>
              </button>
            )}

            {loggedDriver && (
              <>
                <button
                  type="button"
                  onClick={() => setSecurityModalOpen(true)}
                  className="px-3 py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 text-xs font-bold transition-all border border-amber-300/30 flex items-center gap-1.5 cursor-pointer"
                  title="पासवर्ड / MPIN बदलें"
                >
                  <i className="fa-solid fa-key"></i>
                  <span>MPIN / पासवर्ड</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-bold transition-all border border-red-400/30 flex items-center gap-1.5 cursor-pointer"
                  title="लॉगआउट करें"
                >
                  <i className="fa-solid fa-right-from-bracket"></i>
                  <span>लॉगआउट</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <StaffSecurityModal
        isOpen={securityModalOpen}
        onClose={() => setSecurityModalOpen(false)}
        currentLang="hi"
        userName={loggedDriver?.Name || 'Driver'}
        designation={loggedDriver?.Designation || 'Driver'}
        apiUrl=""
      />

      {/* LOGGED-IN DRIVER ACTIVE WORKSPACE */}
      <div className="space-y-6">
          {/* DRIVER INFO & SHEET CONNECTION CARD */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-xl font-bold shadow-md shadow-emerald-600/20">
                <i className="fa-solid fa-user-check"></i>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {loggedDriver.Name || 'Driver'}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wide">
                    {loggedDriver.Designation || 'Driver'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 flex items-center gap-3 mt-0.5">
                  {loggedDriver.Mobile_number && (
                    <>
                      <span>
                        📞 <strong>{loggedDriver.Mobile_number}</strong>
                      </span>
                      <span>•</span>
                    </>
                  )}
                  <span>
                    गाड़ी ID: <strong className="font-mono text-slate-900">{selectedBusId || 'Not Selected'}</strong>
                  </span>
                </div>
              </div>
            </div>

            {/* Select bus if multiple */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500">गाड़ी चुनें:</span>
              <select
                value={selectedBusId}
                onChange={(e) => setSelectedBusId(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-300 font-mono text-xs font-extrabold text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              >
                {sheetBuses.map((b) => (
                  <option key={b.Bus_ID} value={b.Bus_ID}>
                    {b.Bus_ID} ({b.Driver_Name || 'Driver'})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={loadSheetBuses}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                title="Google Sheet 'Bus_Tracking' से पुनः लोड करें"
              >
                <i className={`fa-solid fa-rotate ${loadingSheet ? 'animate-spin' : ''}`}></i>
              </button>
            </div>
          </div>

          {/* MAIN 15-SECOND LIVE GPS CONTROLLER */}
          <div className="bg-white rounded-3xl border-2 border-emerald-500/40 shadow-md p-6 sm:p-7 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                    <i className="fa-solid fa-satellite-dish text-emerald-600"></i>
                    <span>लाइव लोकेशन ब्रॉडकास्ट (Live GPS)</span>
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  बटन दबाते ही आपके फोन से हर 5 सेकंड और गाड़ी चलने पर लाइव लोकेशन गूगल शीट और मैनेजर स्क्रीन पर लगातार अपडेट होती रहेगी।
                </p>

                {/* Google Sheet Sync Status Indicator */}
                {sheetSyncState === 'needs_setup' && (
                  <div className="mt-2.5 p-2.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-900">
                    <i className="fa-solid fa-circle-info text-amber-600 shrink-0"></i>
                    <span>लाइव GPS मैनेजर व्यू में जा रहा है।</span>
                  </div>
                )}

                {sheetSyncState === 'success' && (
                  <div className="mt-2.5 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-900 font-bold">
                    <i className="fa-solid fa-circle-check text-emerald-600 shrink-0"></i>
                    <span>Google Sheet के 'Bus_Tracking' टैब में लोकेशन सफलतापूर्वक अपडेट हो गई है!</span>
                  </div>
                )}
              </div>

              {/* Quick single-tap manual ping button (Start/Stop is handled cleanly by the top card) */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => captureCurrentGps(undefined, true)}
                  disabled={fetchingGps}
                  className="px-4 py-2.5 rounded-2xl bg-blue-900 hover:bg-blue-950 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer transition-all active:scale-95"
                  title="अभी तुरंत GPS लोकेशन भेजें"
                >
                  <i className={`fa-solid fa-paper-plane ${fetchingGps ? 'animate-spin' : ''}`}></i>
                  <span>{fetchingGps ? 'लोकेशन भेज रहे हैं...' : 'अभी लोकेशन टेस्ट / भेजें'}</span>
                </button>
              </div>
            </div>

            {/* MANAGER AUTO-SCHEDULE & STOP CONFIRMATION / GPS FILTER NOTICE */}
            {busSchedule.enabled && (
              <div className="p-3.5 rounded-2xl bg-indigo-50/90 border border-indigo-200 text-indigo-950 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-[#0c2340] text-amber-300 flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-clock"></i>
                  </span>
                  <div>
                    <strong className="font-black">
                      ⏰ मैनेजर ऑटो-शेड्यूल ({busSchedule.seasonLabel || 'सक्रिय'}): {formatHHMM12Hr(busSchedule.startTime)} – {formatHHMM12Hr(busSchedule.stopTime)}
                    </strong>
                    <div className="text-[11px] text-indigo-800">
                      {evaluateBusScheduleStatus(busSchedule).isWithinWindow
                        ? '🟢 अभी स्कूल समय चालू है — कृपया फोन का Location और Net चालू रखें।'
                        : busSchedule.skipSunday && evaluateBusScheduleStatus(busSchedule).isSunday
                        ? '☀️ आज रविवार (छुट्टी) है — ऑटो ट्रैकिंग बंद रहेगी।'
                        : `⏳ तय समय (${formatHHMM12Hr(busSchedule.startTime)}) पर लोकेशन स्वतः चालू और (${formatHHMM12Hr(busSchedule.stopTime)}) पर बंद हो जाएगी।`}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-900">
                  🎯 सटीक GPS फ़िल्टर चालू (±50m से खराब सिग्नल ब्लॉक)
                </span>
              </div>
            )}

            {scheduleToast && (
              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-bold">
                {scheduleToast}
              </div>
            )}

            {gpsQualityNote && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                🛡️ GPS फ़िल्टर: {gpsQualityNote}
              </div>
            )}

            {confirmStopDuringSchoolHours && (
              <div className="p-3.5 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs flex flex-wrap items-center justify-between gap-2 animate-fadeIn">
                <span className="font-bold">
                  ⚠️ अभी स्कूल समय ({formatHHMM12Hr(busSchedule.startTime)} – {formatHHMM12Hr(busSchedule.stopTime)}) चालू है! बंद करने पर मैनेजर को तुरंत Offline अलर्ट जाएगा।
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={executeForceStopTracking}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                  >
                    फिर भी रोकें
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmStopDuringSchoolHours(false)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 font-bold hover:bg-slate-100 cursor-pointer"
                  >
                    चालू रखें
                  </button>
                </div>
              </div>
            )}

            {/* 15-SECOND SYNC STATUS & COUNTDOWN BANNER */}
            <div
              className={`p-4 rounded-2xl border flex flex-col sm:flex-row items-center justify-between gap-3 transition-all ${
                isTracking
                  ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg font-black shrink-0 ${
                    isTracking ? 'bg-emerald-600 text-white animate-pulse' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  <i className="fa-solid fa-clock-rotate-left"></i>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-sm">
                      {isTracking
                        ? '🟢 लाइव ट्रैकिंग चालू है (हर 5 सेकंड व मूवमेंट पर लगातार अपडेट)'
                        : '⚪ ट्रैकिंग रुकी हुई है'}
                    </span>
                    {syncStatus === 'syncing' && (
                      <span className="text-[10px] font-black bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full animate-pulse">
                        शीट में सिंक हो रहा है...
                      </span>
                    )}
                    {syncStatus === 'synced' && (
                      <span className="text-[10px] font-black bg-emerald-200 text-emerald-900 px-2 py-0.5 rounded-full">
                        ✓ शीट में अपडेटेड
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 flex items-center gap-3">
                    <span>
                      अंतिम अपडेट: <strong>{lastUpdatedTime}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      कुल अपडेट भेजे गए: <strong>{updateCount} बार</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* 15s Countdown Ring */}
              {isTracking && (
                <div className="flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-xl border border-emerald-200 shadow-2xs">
                  <span className="text-xs font-bold text-slate-600">अगला ऑटो-अपडेट:</span>
                  <span className="text-sm font-black font-mono text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-lg">
                    {countdown}s
                  </span>
                </div>
              )}
            </div>

            {/* 1-CLICK ACTUAL ROUTE RECORDING CARD (Local draft while driving -> 1 compact <=10KB save) */}
            <div className={`p-4 rounded-2xl border-2 transition-all space-y-3 ${
              isRecordingRoute
                ? 'bg-rose-50/90 border-rose-300 text-rose-950'
                : 'bg-sky-50/80 border-sky-200 text-slate-900'
            }`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm shrink-0 ${
                    isRecordingRoute ? 'bg-rose-600 text-white animate-pulse' : 'bg-[#0c2340] text-amber-300'
                  }`}>
                    <i className={`fa-solid ${isRecordingRoute ? 'fa-record-vinyl' : 'fa-route'}`}></i>
                  </div>
                  <div>
                    <div className="font-extrabold text-sm flex items-center gap-2 flex-wrap">
                      <span>असली गाँव रूट रिकॉर्ड करें (1-क्लिक)</span>
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                        {recordedPoints.length} पॉइंट • {calculatePathDistanceKm(recordedPoints)} km
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      गाड़ी चलते समय डेटा सिर्फ़ फोन में जुड़ता है। अंत में <strong>“रूट सेव करें”</strong> दबाते ही छोटा असली रास्ता (≈5 KB) मैप पर सेट हो जाएगा।
                    </p>
                  </div>
                </div>
                <select
                  value={recordRouteId}
                  disabled={isRecordingRoute || routeSaveBusy}
                  onChange={(e) => setRecordRouteId(e.target.value === 'route-2' ? 'route-2' : 'route-1')}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-extrabold text-slate-800 shrink-0"
                >
                  <option value="route-1">रूट #1</option>
                  <option value="route-2">रूट #2</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isRecordingRoute ? (
                  <button
                    type="button"
                    disabled={routeSaveBusy}
                    onClick={() => {
                      setRouteRecordMsg(null);
                      const existing = recordedPointsRef.current;
                      setIsRecordingRoute(true);
                      saveRecordingDraft(
                        {
                          routeId: recordRouteId,
                          busId: selectedBusId || '',
                          isRecording: true,
                          startedAt: new Date().toISOString(),
                          points: existing,
                        },
                        recordRouteId
                      );
                      if (!isTrackingRef.current) {
                        setRouteRecordMsg({
                          type: 'info',
                          text: 'रिकॉर्डिंग चालू! कृपया ऊपर “लाइव ट्रैकिंग शुरू करें” बटन भी दबा दें ताकि GPS मिलता रहे।',
                        });
                      } else {
                        setRouteRecordMsg({
                          type: 'info',
                          text: 'रिकॉर्डिंग चालू — अब सामान्य तरीके से रूट पर चलें, हर 20 मीटर पर पॉइंट जुड़ेगा।',
                        });
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#0c2340] hover:bg-[#10316b] text-amber-300 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-circle-dot text-rose-400"></i>
                    <span>{recordedPoints.length > 0 ? 'रिकॉर्डिंग जारी रखें' : 'असली रूट रिकॉर्ड शुरू करें'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecordingRoute(false);
                      saveRecordingDraft(
                        {
                          routeId: recordRouteId,
                          busId: selectedBusId || '',
                          isRecording: false,
                          startedAt: new Date().toISOString(),
                          points: recordedPointsRef.current,
                        },
                        recordRouteId
                      );
                      setRouteRecordMsg({
                        type: 'info',
                        text: 'रिकॉर्डिंग रोकी गई। अब “रूट सेव करें” दबाकर मैप पर पक्का कर दें।',
                      });
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-stop"></i>
                    <span>रिकॉर्डिंग रोकें</span>
                  </button>
                )}

                {recordedPoints.length >= 2 && (
                  <button
                    type="button"
                    disabled={routeSaveBusy}
                    onClick={async () => {
                      setRouteSaveBusy(true);
                      setRouteRecordMsg(null);
                      const simplified = simplifyRouteCoordinates(recordedPointsRef.current, {
                        toleranceMeters: 14,
                        maxPoints: 450,
                      });
                      const kb = (estimateRouteBytes(simplified) / 1024).toFixed(1);
                      const res = await saveCustomRoutePath({
                        routeId: recordRouteId,
                        busId: selectedBusId || '',
                        source: 'recorded',
                        coordinates: simplified,
                      });
                      setRouteSaveBusy(false);
                      if (res.success && res.route) {
                        setIsRecordingRoute(false);
                        setRecordedPoints([]);
                        recordedPointsRef.current = [];
                        saveRecordingDraft(null, recordRouteId);
                        setRouteRecordMsg({
                          type: 'ok',
                          text: `✓ ${recordRouteId === 'route-1' ? 'रूट #1' : 'रूट #2'} सेव हो गया! (${res.route.distanceKm} km • ${res.route.pointCount} पॉइंट • ${kb} KB)`,
                        });
                      } else {
                        setRouteRecordMsg({
                          type: 'err',
                          text: res.error || 'रूट सेव नहीं हो पाया।',
                        });
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <i className={`fa-solid ${routeSaveBusy ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
                    <span>रूट सेव करें (पुराना बदल देगा)</span>
                  </button>
                )}

                {recordedPoints.length > 0 && !routeSaveBusy && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecordingRoute(false);
                      setRecordedPoints([]);
                      recordedPointsRef.current = [];
                      saveRecordingDraft(null, recordRouteId);
                      setRouteRecordMsg(null);
                    }}
                    className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold cursor-pointer"
                  >
                    साफ़ करें
                  </button>
                )}
              </div>

              {routeRecordMsg && (
                <div className={`text-xs font-bold px-3 py-2 rounded-xl border ${
                  routeRecordMsg.type === 'ok'
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : routeRecordMsg.type === 'err'
                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}>
                  {routeRecordMsg.text}
                </div>
              )}
            </div>

            {/* SCREEN-OFF & BACKGROUND ANTI-SLEEP BANNER */}
            <div className={`p-4 rounded-2xl border-2 shadow-xs transition-all ${
              isScreenWakeActive || isTracking
                ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}>
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-base shrink-0 shadow-xs ${
                    isScreenWakeActive || isTracking ? 'bg-amber-500 text-slate-950 animate-pulse' : 'bg-slate-200 text-slate-600'
                  }`}>
                    <i className="fa-solid fa-sun"></i>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-sm text-slate-900">
                        🔆 स्क्रीन ऑलवेज-ऑन (Anti-Sleep Mode):
                      </span>
                      <span className={`text-[11px] font-black px-2.5 py-0.5 rounded-full ${
                        isScreenWakeActive || isTracking
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-slate-200 text-slate-700'
                      }`}>
                        {isScreenWakeActive || isTracking ? '● सक्रिय (स्क्रीन बंद नहीं होगी)' : '○ बंद'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                      गाड़ी चलाते समय फोन की स्क्रीन अपने-आप बंद (Sleep) नहीं होगी, जिससे GPS लगातार सटीक लोकेशन भेजता रहेगा।
                    </p>
                  </div>
                </div>

                {/* Manual toggle if driver wants to force screen wake lock */}
                <button
                  type="button"
                  onClick={() => {
                    if (isScreenWakeActive) {
                      releaseWakeLock();
                    } else {
                      requestWakeLock();
                    }
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 flex items-center gap-1.5 transition-all cursor-pointer ${
                    isScreenWakeActive
                      ? 'bg-amber-200 hover:bg-amber-300 text-amber-950'
                      : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                  }`}
                >
                  <i className={`fa-solid ${isScreenWakeActive ? 'fa-toggle-on text-amber-700 text-base' : 'fa-toggle-off text-slate-500 text-base'}`}></i>
                  <span>{isScreenWakeActive ? 'स्क्रीन लॉक रोकें (ON)' : 'स्क्रीन चालू रखें'}</span>
                </button>
              </div>

              {/* Driver Important Instructions Box */}
              <div className="mt-3 pt-3 border-t border-amber-200/80 bg-white/70 p-3 rounded-xl space-y-1.5 text-xs text-slate-800">
                <div className="font-extrabold text-amber-900 flex items-center gap-1.5">
                  <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                  <span>ड्राइवर भाई के लिए ज़रूरी निर्देश (फोन स्लीप न होने दें):</span>
                </div>
                <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-700 leading-normal pl-1">
                  <li>
                    <strong>पावर बटन दबाकर फोन लॉक (बंद) न करें:</strong> स्क्रीन खुद बंद नहीं होगी। फोन को वैन के डैशबोर्ड या मोबाइल होल्डर में खुला रखें।
                  </li>
                  <li>
                    <strong>ऐप को बैकग्राउंड में न छोड़ें:</strong> अगर कोई कॉल या WhatsApp आए, तो बात करने के बाद तुरंत वापस इसी ऐप को स्क्रीन पर खोल लें।
                  </li>
                  <li>
                    <strong>बैटरी सेवर सेटिंग:</strong> फ़ोन सेटिंग्स &gt; Apps &gt; Chrome (या ब्राउज़र) &gt; Battery में जाकर <em>"Unrestricted / अप्रतिबंधित"</em> सेट करें।
                  </li>
                </ul>
              </div>
            </div>

            {/* GPS Telemetry HUD */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">गाड़ी की स्थिति</span>
                <span
                  className={`text-xs font-black inline-flex items-center gap-1 mt-1 ${
                    isTracking ? 'text-emerald-700' : 'text-slate-600'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${isTracking ? 'bg-emerald-500 animate-ping' : 'bg-slate-400'}`}
                  ></span>
                  {isTracking ? 'चल रही है' : 'रुकी हुई'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">गति (Speed)</span>
                <span className="text-sm font-black text-slate-900 mt-1 block">
                  {speed !== null ? `${speed} km/h` : '0 km/h'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">GPS शुद्धता (Accuracy)</span>
                <span className="text-xs font-black text-emerald-800 mt-1 block">
                  ±{accuracy || 8} मीटर
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">अंतिम सिग्नल समय</span>
                <span className="text-xs font-black text-slate-900 mt-1 block font-mono">
                  {lastUpdatedTime}
                </span>
              </div>
            </div>

            {/* Exact Coordinates Strip */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="font-mono text-slate-900 font-bold flex items-center gap-2">
                <i className="fa-solid fa-location-dot text-red-600"></i>
                <span>सटीक लोकेशन: </span>
                <strong className="text-blue-900 font-black">{latitude.toFixed(6)}, {longitude.toFixed(6)}</strong>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={`https://www.google.com/maps?q=${latitude},${longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-blue-900 font-extrabold text-xs hover:bg-slate-100 transition-colors flex items-center gap-1 shadow-2xs"
                >
                  <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                  <span>गूगल मैप ऐप में खोलें</span>
                </a>
              </div>
            </div>

            {gpsError && (!latitude || !longitude) && (
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl font-bold flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation text-amber-600"></i>
                <span>{gpsError}</span>
              </div>
            )}

            {/* LIVE MAP PREVIEW */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-slate-900 text-xs sm:text-sm flex items-center gap-1.5">
                  <i className="fa-solid fa-map text-emerald-600"></i>
                  <span>लाइव मैप प्रिव्यू (गाड़ी की स्थिति)</span>
                </h4>
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setMapViewType('satellite')}
                    className={`px-3 py-1 rounded-lg transition-colors cursor-pointer flex items-center gap-1 ${
                      mapViewType === 'satellite' ? 'bg-cyan-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <i className="fa-solid fa-satellite text-[11px]"></i>
                    <span>🛰️ सैटेलाइट</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapViewType('google')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      mapViewType === 'google' ? 'bg-white text-blue-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Google Maps
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapViewType('osm')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      mapViewType === 'osm' ? 'bg-white text-blue-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    OSM
                  </button>
                </div>
              </div>

              <div className="relative w-full h-72 sm:h-80 bg-slate-100 rounded-2xl overflow-hidden border border-slate-200 shadow-inner">
                <iframe
                  title="Driver Location Map"
                  src={
                    mapViewType === 'satellite'
                      ? googleSatelliteEmbedUrl
                      : mapViewType === 'google'
                      ? googleMapEmbedUrl
                      : osmEmbedUrl
                  }
                  className="w-full h-full border-0"
                  loading="lazy"
                />
              </div>
            </div>

            {/* EMERGENCY SOS TRIGGER */}
            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs text-slate-600">
                <strong className="text-slate-900 block mb-0.5">आपातकालीन सहायता (Emergency SOS):</strong>
                रास्ते में कोई समस्या होने पर यह बटन दबाएं। स्कूल मैनेजर के डैशबोर्ड पर तुरंत अलार्म बजेगा।
              </div>

              <button
                type="button"
                onClick={handleTriggerSos}
                className={`px-5 py-2.5 rounded-xl font-extrabold text-xs flex items-center gap-2 shadow-md cursor-pointer transition-all ${
                  sosActive
                    ? 'bg-red-700 text-white ring-4 ring-red-400 animate-bounce'
                    : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                }`}
              >
                <i className="fa-solid fa-triangle-exclamation text-sm"></i>
                <span>{sosActive ? '🚨 SOS अलार्म सक्रिय है' : '⚠️ SOS अलर्ट भेजें'}</span>
              </button>
            </div>
          </div>
        </div>
    </div>
  );
};
