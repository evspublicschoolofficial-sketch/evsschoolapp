import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Student, SchoolUser } from '../App';
import {
  BusTrackingRecord,
  fetchBusTrackingFromSheet,
  parseCoordinates,
  VanTelemetry,
  DEFAULT_SCHOOL_COORDS,
  calculateDistanceKm,
  fetchTelemetryFromSharedApi,
  subscribeToBusUpdates,
  fetchRouteStopsFromApi,
  fetchRouteStopsFromGoogleSheet,
  saveRouteStopsToApi,
  BusTrackingSchedule,
  BUS_SCHEDULE_UPDATED_EVENT,
  loadLocalBusSchedule,
  fetchBusScheduleFromApi,
  saveBusScheduleToApi,
  evaluateBusScheduleStatus,
  formatHHMM12Hr,
  deleteBusTrackingRecord,
} from '../utils/busTrackingService';
import { getStaffAuthHeaders } from '../utils/feeRecoveryHelper';
import {
  getActiveSchoolLocation,
  updateSchoolLocation,
} from '../utils/schoolLocationService';
import { getSchoolConfig } from '../config/schoolConfig';
import { playLoudChime, unlockAudioContext } from '../utils/sirenAudio';
import {
  RouteStoppage,
  RouteConfig,
  GpsPoint,
  RouteShift,
} from '../types/routeTracking';
import {
  DEFAULT_ROUTE_STOPPAGES,
  DEFAULT_ROUTE_CONFIG,
  calculateStoppageEtas,
} from '../utils/etaEngine';
import {
  SCHOOL_ROUTES_CONFIG,
  getRouteStorageKey,
  DEFAULT_ROUTE_1_STOPPAGES,
  DEFAULT_ROUTE_2_STOPPAGES,
} from '../utils/roadRoutingService';
import { InteractiveRouteMap } from './InteractiveRouteMap';
import { StoppageTimelineSidebar } from './StoppageTimelineSidebar';
import { StopCreationModal } from './StopCreationModal';
import { isCleanTemplateMode } from '../config/schoolConfig';
import { useSchoolConfig } from '../hooks/useSchoolConfig';

const loadStoppagesForRoute = (routeId: string): RouteStoppage[] => {
  if (routeId === 'all') {
    const r1 = loadStoppagesForRoute('route-1');
    const r2 = loadStoppagesForRoute('route-2');
    const combined = [...r1, ...r2];
    const seen = new Set<string>();
    return combined.filter((s) => {
      if (!s.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }
  try {
    const saved = localStorage.getItem(getRouteStorageKey(routeId));
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const validStops = parsed.filter(
          (s: any) => s && s.id && s.name && !isNaN(Number(s.lat)) && !isNaN(Number(s.lng))
        );
        if (validStops.length > 0) return validStops;
      }
    }
  } catch (e) {
    console.warn('Error reading stored stoppages:', e);
  }
  return [];
};

const parseTelemetryEpochMs = (t?: Partial<VanTelemetry> | null, fallbackStr?: string): number => {
  if (typeof t?.lastTelemetryEpochMs === 'number' && !isNaN(t.lastTelemetryEpochMs) && t.lastTelemetryEpochMs > 0) {
    return t.lastTelemetryEpochMs;
  }
  const candidates = [t?.lastServerSync, t?.lastUpdated, fallbackStr];
  for (const c of candidates) {
    if (!c) continue;
    const raw = String(c).trim();
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
      const iso = raw.replace(' ', 'T') + (raw.length === 16 ? ':00' : '') + '+05:30';
      const ms = Date.parse(iso);
      if (!isNaN(ms)) return ms;
    }
    const ms = Date.parse(raw);
    if (!isNaN(ms)) return ms;
  }
  return 0;
};

const isTestBusRecord = (busId?: string, driverName?: string): boolean => {
  const id = String(busId || '').trim().toLowerCase();
  const drv = String(driverName || '').trim().toLowerCase();
  const dummyRe = /^(test|testing|demo|dummy|sample|abc|xyz)$/;
  return dummyRe.test(id) || dummyRe.test(drv);
};

const formatOfflineDurationHindi = (minutes: number): string => {
  if (!Number.isFinite(minutes) || minutes < 0) return 'सिग्नल प्रतीक्षा';
  if (minutes < 60) return `${minutes} मिनट से ऑफलाइन`;
  if (minutes < 1440) {
    const hrs = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return rem > 0 ? `${hrs} घंटे ${rem} मिनट से ऑफलाइन` : `${hrs} घंटे से ऑफलाइन`;
  }
  const days = Math.floor(minutes / 1440);
  return `${days} दिन से सिग्नल नहीं`;
};

interface ManagerVanTrackerProps {
  students?: Student[];
  users?: SchoolUser[];
  onOpenDriverPortal?: () => void;
  getClassName?: (classIdOrName: string | null | undefined) => string;
}

export const ManagerVanTracker: React.FC<ManagerVanTrackerProps> = ({
  users = [],
  onOpenDriverPortal,
}) => {
  const schoolCfg = useSchoolConfig();
  const cleanMode = isCleanTemplateMode(schoolCfg);

  const apkZipFileName = useMemo(() => {
    const label = (schoolCfg.schoolShortName || schoolCfg.schoolCode || 'School')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `${label || 'School'}-Driver-APK-GitHub.zip`;
  }, [schoolCfg.schoolShortName, schoolCfg.schoolCode]);

  const apkZipDownloadUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (schoolCfg.apkAppName) params.set('apkAppName', schoolCfg.apkAppName);
    if (schoolCfg.apkPackageId) params.set('apkPackageId', schoolCfg.apkPackageId);
    if (schoolCfg.schoolShortName || schoolCfg.schoolCode) {
      params.set('schoolShortName', schoolCfg.schoolShortName || schoolCfg.schoolCode);
    }
    return `/api/driver-apk-project.zip?${params.toString()}`;
  }, [schoolCfg.apkAppName, schoolCfg.apkPackageId, schoolCfg.schoolShortName, schoolCfg.schoolCode]);

  // Real Bus_Tracking sheet records
  const [sheetBuses, setSheetBuses] = useState<BusTrackingRecord[]>([]);
  const [loadingSheet, setLoadingSheet] = useState<boolean>(true);
  const [selectedBusId, setSelectedBusId] = useState<string>(() => (cleanMode ? '' : '121212'));
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastSyncTime, setLastSyncTime] = useState<string>(new Date().toLocaleTimeString('hi-IN'));
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [copiedDriverLink, setCopiedDriverLink] = useState<boolean>(false);

  // 6-second fast sheet sync countdown
  const [countdown, setCountdown] = useState<number>(6);

  // =========================================================================
  // 2 INDEPENDENT ROUTES & SHIFT (MORNING PICKUP / EVENING DROP) STATE
  // =========================================================================
  const [activeRouteId, setActiveRouteId] = useState<string>(() => {
    try {
      return localStorage.getItem('evs_active_route_id') || 'route-1';
    } catch {
      return 'route-1';
    }
  });

  const [activeShift, setActiveShift] = useState<RouteShift>(() => {
    try {
      const saved = localStorage.getItem('evs_active_shift');
      if (saved === 'morning' || saved === 'evening') return saved;
    } catch {}
    return 'morning';
  });

  // Metro-style Voice & Audio Announcement State
  const [voiceAnnouncementEnabled, setVoiceAnnouncementEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('evs_metro_voice_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [autoRouteEnabled, setAutoRouteEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('evs_auto_route_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [sheetSyncingStops, setSheetSyncingStops] = useState<boolean>(false);
  const [sheetStopsSyncSuccess, setSheetStopsSyncSuccess] = useState<boolean>(false);
  const lastAnnouncedStopKeyRef = useRef<string | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // Manager Auto-Schedule & Driver Offline Alert State
  const [busSchedule, setBusSchedule] = useState<BusTrackingSchedule>(() => loadLocalBusSchedule());
  const [scheduleDraft, setScheduleDraft] = useState<BusTrackingSchedule>(() => loadLocalBusSchedule());
  const [showSchedulePanel, setShowSchedulePanel] = useState<boolean>(false);
  const [showVanSettings, setShowVanSettings] = useState<boolean>(false);
  const routeLabelStorageKey = `school_van_route_labels_${schoolCfg.schoolCode || 'EVS'}`;
  const [routeLabels, setRouteLabels] = useState<{ r1: string; r2: string }>(() => {
    const def1 = cleanMode ? 'रूट #1 (Primary)' : 'रूट #1 (नरेला - सीकरी खुर्द)';
    const def2 = cleanMode ? 'रूट #2 (Secondary)' : 'रूट #2 (इब्राहिमपुरा)';
    try {
      const saved = localStorage.getItem(`school_van_route_labels_${schoolCfg.schoolCode || 'EVS'}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        return { r1: parsed.r1 || def1, r2: parsed.r2 || def2 };
      }
    } catch {}
    return { r1: def1, r2: def2 };
  });
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [offlineMutedUntilMs, setOfflineMutedUntilMs] = useState<number>(0);
  const lastOfflineChimeKeyRef = useRef<string>('');

  // User Interaction Audio Unlock (ensures Web Speech API & Web Audio API play without browser block)
  useEffect(() => {
    const unlockAudio = () => {
      try {
        unlockAudioContext();
      } catch {}
    };
    window.addEventListener('click', unlockAudio, { once: true });
    window.addEventListener('touchstart', unlockAudio, { once: true });
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  // Play authentic 2-tone Delhi Metro arrival chime using shared AudioContext + compressor
  const playMetroChime = useCallback(() => {
    try {
      playLoudChime(
        [
          { freq: 659.25, offset: 0.0, dur: 0.32, type: 'sine', level: 0.8 },
          { freq: 523.25, offset: 0.24, dur: 0.42, type: 'sine', level: 0.85 },
        ],
        1.0
      );
    } catch (e) {
      console.warn('Could not play metro chime:', e);
    }
  }, []);

  // Announce next station / arrival using Web Speech API in Hindi + English
  const announceStationVoice = useCallback(
    (stopName: string, isAtStop: boolean = false) => {
      if (typeof window === 'undefined') return;

      // 1. Play chime alert
      playMetroChime();

      if (!('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.resume();
        window.speechSynthesis.cancel();

        const cleanName = stopName.split('(')[0].trim();
        const textToSpeak = isAtStop
          ? `स्कूल वाहन ${cleanName} स्टॉप पर पहुंच गया है। Arrived at ${cleanName}.`
          : `सावधान! स्कूल वाहन ${cleanName} पहुंचने वाला है। Next stop is ${cleanName}.`;

        const utterance = new SpeechSynthesisUtterance(textToSpeak);
        utterance.rate = 0.9;
        utterance.pitch = 1.05;
        utterance.lang = 'hi-IN';

        const voices = window.speechSynthesis.getVoices();
        const hiVoice = voices.find((v) => v.lang.includes('hi') || v.lang.includes('HI'));
        const inVoice = voices.find((v) => v.lang.includes('en-IN') || v.name.includes('India'));
        if (hiVoice) {
          utterance.voice = hiVoice;
        } else if (inVoice) {
          utterance.voice = inVoice;
        }

        activeUtteranceRef.current = utterance;
        utterance.onend = () => {
          activeUtteranceRef.current = null;
        };
        utterance.onerror = (e) => {
          console.warn('Speech synthesis error:', e);
          activeUtteranceRef.current = null;
        };

        // Delay speech until metro chime finishes (650ms)
        setTimeout(() => {
          try {
            window.speechSynthesis.resume();
            window.speechSynthesis.speak(utterance);
          } catch (err) {
            console.warn('SpeechSynthesis speak() error:', err);
          }
        }, 650);
      } catch (e) {
        console.warn('Speech synthesis error:', e);
      }
    },
    [playMetroChime]
  );

  // Live telemetry map received from Driver Portal broadcasts, server API & localStorage
  const [liveTelemetry, setLiveTelemetry] = useState<Record<string, VanTelemetry>>(() => {
    try {
      const saved = localStorage.getItem('evs_van_live_locations');
      if (saved) return JSON.parse(saved);
    } catch {}
    return {};
  });

  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const lastObservedPosRef = useRef<{ lat: number; lng: number; time: number; speed: number; heading: number } | null>(null);

  // Stoppages for active route
  const [stoppages, setStoppages] = useState<RouteStoppage[]>(() => {
    return loadStoppagesForRoute(activeRouteId);
  });

  // Dynamic School Location State (Verified EVS Campus Coordinates)
  const [schoolCoords, setSchoolCoords] = useState<{ lat: number; lng: number }>(() => {
    const active = getActiveSchoolLocation();
    return { lat: active.lat, lng: active.lng };
  });
  const [isSchoolPinMode, setIsSchoolPinMode] = useState<boolean>(false);
  const [schoolPinSuccess, setSchoolPinSuccess] = useState<boolean>(false);

  const handleUpdateSchoolLocation = async (lat: number, lng: number) => {
    setSchoolCoords({ lat, lng });
    try {
      await updateSchoolLocation({
        lat,
        lng,
        name: schoolCfg.schoolDisplayName || schoolCfg.schoolName,
      });
      setSchoolPinSuccess(true);
      setTimeout(() => setSchoolPinSuccess(false), 3500);
    } catch (e) {
      console.warn('Error updating school location:', e);
    }
  };

  const handleSetCurrentGpsAsSchool = () => {
    if (currentGpsPoint.lat && currentGpsPoint.lng) {
      handleUpdateSchoolLocation(currentGpsPoint.lat, currentGpsPoint.lng);
      setIsSchoolPinMode(false);
    }
  };

  const handleResetSchoolToDefault = () => {
    handleUpdateSchoolLocation(schoolCfg.campusLat, schoolCfg.campusLng);
    setIsSchoolPinMode(false);
  };

  const routeConfig = useMemo<RouteConfig>(() => {
    const base = SCHOOL_ROUTES_CONFIG[activeRouteId] || SCHOOL_ROUTES_CONFIG['route-1'];
    return {
      ...base,
      schoolOrigin: {
        lat: schoolCoords.lat,
        lng: schoolCoords.lng,
        name: `${schoolCfg.schoolDisplayName} (${schoolCfg.schoolShortName} Campus)`,
        address: schoolCfg.schoolAddress || DEFAULT_SCHOOL_COORDS.address,
      },
      shift: activeShift,
      stoppages,
    };
  }, [activeRouteId, activeShift, stoppages, schoolCoords, schoolCfg]);

  // Pin-drop interactive creation & edit states
  const [isPinDropActive, setIsPinDropActive] = useState<boolean>(false);
  const [tempPinCoords, setTempPinCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isCreationModalOpen, setIsCreationModalOpen] = useState<boolean>(false);
  const [editingStoppage, setEditingStoppage] = useState<RouteStoppage | null>(null);
  const [focusedStoppage, setFocusedStoppage] = useState<RouteStoppage | null>(null);
  const [actionToast, setActionToast] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  // Persist stoppages to localStorage & Server / Google Sheet with instant visual feedback
  const saveStoppages = useCallback(
    (newStoppages: RouteStoppage[], toast?: { text: string; type: 'success' | 'info' | 'error' }) => {
      setStoppages(newStoppages);
      if (toast) {
        setActionToast(toast);
        setTimeout(() => setActionToast(null), 3500);
      }
      saveRouteStopsToApi(activeRouteId, newStoppages);
    },
    [activeRouteId]
  );

  // Sync stoppages to Google Sheets button handler
  const handleSyncStoppagesToSheet = async () => {
    setSheetSyncingStops(true);
    try {
      const res = await saveRouteStopsToApi(activeRouteId, stoppages);
      setSheetStopsSyncSuccess(true);
      setActionToast({ text: "✅ Google Sheet 'Route_Stops' टैब में सभी स्टॉपेज सुरक्षित हो गए!", type: 'success' });
      setTimeout(() => {
        setSheetStopsSyncSuccess(false);
        setActionToast(null);
      }, 3500);
    } catch (e) {
      console.warn('Error syncing stoppages to sheet:', e);
    } finally {
      setSheetSyncingStops(false);
    }
  };

  // Route selector switch handler
  const handleSelectRoute = useCallback((routeId: string) => {
    setActiveRouteId(routeId);
    try {
      localStorage.setItem('evs_active_route_id', routeId);
    } catch {}
    const loaded = loadStoppagesForRoute(routeId);
    setStoppages(loaded);
    setFocusedStoppage(null);
    setIsPinDropActive(false);

    // Auto-select corresponding bus ID
    const assignedBus = SCHOOL_ROUTES_CONFIG[routeId]?.assignedBusId;
    if (assignedBus) {
      setSelectedBusId(assignedBus);
    }

    // Refresh route stops from Google Sheet or server API
    fetchRouteStopsFromApi(routeId).then((serverStops) => {
      setStoppages(serverStops || []);
    });
  }, []);

  // Shift selector switch handler (Morning Pickup vs Evening Drop)
  const handleSelectShift = useCallback((shift: RouteShift) => {
    setActiveShift(shift);
    try {
      localStorage.setItem('evs_active_shift', shift);
    } catch {}
  }, []);

  // Fetch real Google Sheet "Bus_Tracking"
  const fetchSheetData = async () => {
    setLoadingSheet(true);
    const records = await fetchBusTrackingFromSheet();
    if (records.length > 0) {
      setSheetBuses(records);
      const nonTestRecords = records.filter((b) => !isTestBusRecord(b.Bus_ID, b.Driver_Name));
      const candidatePool = nonTestRecords.length > 0 ? nonTestRecords : records;
      const amjadBus = candidatePool.find(
        (b) => String(b.Driver_Name || '').toLowerCase().includes('amjad') || String(b.Bus_ID).includes('121212')
      );
      const selectedRecord = records.find((r) => String(r.Bus_ID).trim() === String(selectedBusId).trim());
      const shouldAutoSwitch =
        !selectedRecord ||
        (isTestBusRecord(selectedRecord.Bus_ID, selectedRecord.Driver_Name) && nonTestRecords.length > 0);
      if (shouldAutoSwitch) {
        if (amjadBus) {
          setSelectedBusId(String(amjadBus.Bus_ID).trim());
        } else if (candidatePool[0]) {
          setSelectedBusId(String(candidatePool[0].Bus_ID).trim());
        }
      }

      // Synchronize liveTelemetry with Google Sheet records (only when direct live telemetry is not active)
      setLiveTelemetry((prev) => {
        const next = { ...prev };
        for (const rec of records) {
          const coords = parseCoordinates(rec.Current_Location);
          const bKey = String(rec.Bus_ID).trim();
          if (!isNaN(coords.lat) && !isNaN(coords.lng) && (coords.lat !== 0 || coords.lng !== 0)) {
            const existing = prev[bKey];
            const existingEpoch = parseTelemetryEpochMs(existing);
            const recEpoch = parseTelemetryEpochMs(null, rec.Last_Updated);
            const isFreshDriverLive =
              existing &&
              !existing.isLiveFromSheet &&
              existingEpoch > 0 &&
              Date.now() - existingEpoch < 90000;

            // Never let lagging Google Sheets (or older rows) overwrite newer real-time GPS
            if (isFreshDriverLive || (existingEpoch > 0 && recEpoch > 0 && recEpoch < existingEpoch)) {
              continue;
            }

            next[bKey] = {
              busId: bKey,
              driverName: rec.Driver_Name,
              driverPhone: getDriverPhone(rec.Driver_Name),
              currentLocationStr: rec.Current_Location,
              latitude: coords.lat,
              longitude: coords.lng,
              accuracy: existing?.accuracy || 8,
              speed: existing?.speed || 0,
              heading: existing?.heading || 0,
              lastUpdated: rec.Last_Updated || existing?.lastUpdated || new Date().toLocaleString('hi-IN'),
              lastTelemetryEpochMs: recEpoch || existingEpoch || undefined,
              status: existing?.status || 'running',
              isLiveFromSheet: true,
            };
          }
        }
        return next;
      });
    } else if (!cleanMode) {
      setSheetBuses([
        {
          Bus_ID: '121212',
          Driver_Name: 'Amjad',
          Current_Location: '30.071192, 77.473767',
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
    setLastSyncTime(new Date().toLocaleTimeString('hi-IN'));
    setLoadingSheet(false);
  };

  // Sync with Google Sheets, BroadcastChannel and server API on mount
  useEffect(() => {
    fetchSheetData();

    // Fetch all route stops from Google Sheet Route_Stops tab
    fetchRouteStopsFromGoogleSheet('all').then((allSheetStops) => {
      if (allSheetStops && allSheetStops.length > 0) {
        setStoppages((prevStops) => {
          // Merge sheet stops with existing local stops so newly created/edited stops are never lost
          const stopMap = new Map<string, RouteStoppage>();
          allSheetStops.forEach((s) => stopMap.set(s.id, s));
          prevStops.forEach((s) => stopMap.set(s.id, s));
          const merged = Array.from(stopMap.values())
            .filter((s) => {
              if (activeRouteId === 'all') return true;
              return !s.routeId || s.routeId.toLowerCase() === activeRouteId.toLowerCase();
            })
            .sort((a, b) => a.sequence - b.sequence);
          return merged.length > 0 ? merged : prevStops;
        });
      }
    });

    fetchRouteStopsFromApi(activeRouteId).then((serverStops) => {
      if (serverStops && serverStops.length > 0) {
        setStoppages(serverStops);
      }
    });

    // Real-time WebSocket subscription for instant location updates
    const unsubscribeWs = subscribeToBusUpdates((msg) => {
      if (msg.type === 'BUS_UPDATE' && msg.telemetry) {
        const loc: VanTelemetry = msg.telemetry;
        setLiveTelemetry((prev) => ({
          ...prev,
          [loc.busId]: loc,
        }));
        setLastSyncTime(new Date().toLocaleTimeString('hi-IN'));
      } else if (msg.type === 'SNAPSHOT' && msg.data) {
        setLiveTelemetry((prev) => ({
          ...prev,
          ...msg.data,
        }));
      } else if (msg.type === 'APP_DATA_UPDATED' && msg.entity === 'route_stops') {
        fetchRouteStopsFromApi(activeRouteId).then((stops) => {
          if (stops && stops.length > 0) {
            setStoppages(stops);
          }
        });
      } else if (msg.type === 'APP_DATA_UPDATED' && msg.entity === 'bus_schedule') {
        fetchBusScheduleFromApi().then((sched) => {
          setBusSchedule(sched);
        });
      }
    });

    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('evs_school_van_tracking');
        broadcastChannelRef.current = bc;
        bc.onmessage = (event) => {
          if (event.data?.type === 'VAN_LOCATION_UPDATE' && event.data.payload) {
            const loc: VanTelemetry = event.data.payload;
            setLiveTelemetry((prev) => ({
              ...prev,
              [loc.busId]: loc,
            }));
            setLastSyncTime(new Date().toLocaleTimeString('hi-IN'));
          }
        };
      }
    } catch (e) {
      console.warn('BroadcastChannel error', e);
    }

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'evs_van_live_locations' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          setLiveTelemetry((prev) => ({ ...prev, ...parsed }));
          setLastSyncTime(new Date().toLocaleTimeString('hi-IN'));
        } catch {}
      }
      if (e.key && e.key.startsWith('evs_van_route_stoppages_') && e.newValue) {
        if (e.key === getRouteStorageKey(activeRouteId)) {
          try {
            const parsed = JSON.parse(e.newValue);
            if (Array.isArray(parsed)) {
              setStoppages(parsed);
            }
          } catch {}
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);

    return () => {
      unsubscribeWs();
      if (broadcastChannelRef.current) {
        broadcastChannelRef.current.close();
      }
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [activeRouteId]);

  // Keep Manager Auto-Schedule synced + 10s live clock for Driver Offline detection
  useEffect(() => {
    let mounted = true;
    const syncSched = () => {
      fetchBusScheduleFromApi()
        .then((sched) => {
          if (mounted) setBusSchedule(sched);
        })
        .catch(() => {});
    };
    syncSched();

    const onLocalScheduleEvent = (e: Event) => {
      const detail = (e as CustomEvent<BusTrackingSchedule>)?.detail;
      if (detail) setBusSchedule(detail);
    };
    window.addEventListener(BUS_SCHEDULE_UPDATED_EVENT, onLocalScheduleEvent);

    const pollSchedTimer = setInterval(syncSched, 30000);
    const clockTimer = setInterval(() => setNowTickMs(Date.now()), 10000);

    return () => {
      mounted = false;
      window.removeEventListener(BUS_SCHEDULE_UPDATED_EVENT, onLocalScheduleEvent);
      clearInterval(pollSchedTimer);
      clearInterval(clockTimer);
    };
  }, []);

  // Fast 6-Second Google Sheet & 2.5-Second Telemetry refresh loop
  useEffect(() => {
    if (!autoRefresh) return;

    const countdownInterval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          return 6;
        }
        return prev - 1;
      });
    }, 1000);

    const fastApiPoll = setInterval(async () => {
      try {
        const serverData = await fetchTelemetryFromSharedApi();
        if (serverData && Object.keys(serverData).length > 0) {
          setLiveTelemetry((prev) => {
            const next = { ...prev };
            for (const [k, v] of Object.entries(serverData as Record<string, any>)) {
              if (!v) continue;
              const prevItem = prev[k];
              const prevEpoch = parseTelemetryEpochMs(prevItem);
              const isPrevFreshDriver =
                prevItem &&
                !prevItem.isLiveFromSheet &&
                prevEpoch > 0 &&
                Date.now() - prevEpoch < 90000;
              if (v.isLiveFromSheet && isPrevFreshDriver) {
                continue;
              }
              // Never let a default school coordinate overwrite real driver movement
              if (v.latitude !== DEFAULT_SCHOOL_COORDS.lat || v.longitude !== DEFAULT_SCHOOL_COORDS.lng || !prev[k]) {
                next[k] = v;
              }
            }
            return next;
          });
        }
      } catch (e) {}

      try {
        const saved = localStorage.getItem('evs_van_live_locations');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object') {
            setLiveTelemetry((prev) => {
              const next = { ...prev };
              for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
                if (!v) continue;
                const prevItem = prev[k];
                const isPrevFreshDriver =
                  prevItem &&
                  !prevItem.isLiveFromSheet &&
                  Date.now() - new Date(prevItem.lastUpdated).getTime() < 60000;
                if (v.isLiveFromSheet && isPrevFreshDriver) {
                  continue;
                }
                if (v.latitude !== DEFAULT_SCHOOL_COORDS.lat || v.longitude !== DEFAULT_SCHOOL_COORDS.lng || !prev[k]) {
                  next[k] = v;
                }
              }
              return next;
            });
          }
        }
      } catch {}
    }, 2500);

    const sheetSyncTimer = setInterval(() => {
      fetchSheetData();
      setCountdown(6);
    }, 5000);

    return () => {
      clearInterval(countdownInterval);
      clearInterval(fastApiPoll);
      clearInterval(sheetSyncTimer);
    };
  }, [autoRefresh]);

  // Find Driver's phone from Google Sheets "Users" sheet
  const getDriverPhone = (driverName: string): string => {
    const dLower = String(driverName || '').trim().toLowerCase();
    const userMatch = users.find(
      (u) =>
        (dLower && String(u.Name || '').toLowerCase().includes(dLower)) ||
        (!cleanMode && dLower.includes('amjad') && String(u.Name || '').toLowerCase().includes('amjad'))
    );
    if (userMatch?.Mobile_number) {
      return String(userMatch.Mobile_number).trim();
    }
    return !cleanMode && dLower.includes('amjad') ? '9761081818' : '';
  };

  // Active bus record from sheet
  const activeBus = useMemo(() => {
    return (
      sheetBuses.find((b) => String(b.Bus_ID).trim() === String(selectedBusId).trim()) ||
      (!cleanMode
        ? sheetBuses.find(
            (b) =>
              String(b.Driver_Name || '').toLowerCase().includes('amjad') ||
              String(b.Bus_ID).includes('121212')
          )
        : undefined) ||
      sheetBuses[0]
    );
  }, [sheetBuses, selectedBusId, cleanMode]);

  // Active live telemetry from driver or sheet (always prioritizing real live updated GPS coordinates)
  const activeTelemetry: VanTelemetry = useMemo(() => {
    const busId = String(activeBus?.Bus_ID || selectedBusId || (cleanMode ? 'BUS-01' : '121212')).trim();
    const driverName = activeBus?.Driver_Name || (cleanMode ? 'Driver' : 'Amjad');
    const driverPhone = getDriverPhone(driverName);

    // 1. Parse coordinates from real Google Sheet record
    const sheetCoords = parseCoordinates(activeBus?.Current_Location);
    const hasValidSheetCoords =
      !isNaN(sheetCoords.lat) &&
      !isNaN(sheetCoords.lng) &&
      (sheetCoords.lat !== 0 || sheetCoords.lng !== 0);

    // 2. Flexible lookup in live telemetry (by exact id, string id, or driver name)
    const live =
      liveTelemetry[busId] ||
      liveTelemetry[String(busId)] ||
      (Object.values(liveTelemetry) as VanTelemetry[]).find(
        (t: VanTelemetry) =>
          String(t.busId).trim() === busId ||
          (t.driverName && driverName && t.driverName.toLowerCase().includes(driverName.toLowerCase()))
      );

    // Check if direct live telemetry exists and is fresh (within 90s)
    const liveEpochMs = parseTelemetryEpochMs(live);
    const isDirectFresh =
      Boolean(live) &&
      !live?.isLiveFromSheet &&
      liveEpochMs > 0 &&
      Date.now() - liveEpochMs < 90000;

    let targetLat = schoolCoords.lat || schoolCfg.campusLat;
    let targetLng = schoolCoords.lng || schoolCfg.campusLng;
    let targetLocStr = `${targetLat.toFixed(6)}, ${targetLng.toFixed(6)}`;
    let targetLastUpdated = new Date().toLocaleString('hi-IN');
    let isFromSheet = false;
    let explicitSpeed = typeof live?.speed === 'number' && live.speed > 0 ? live.speed : 0;
    let explicitHeading = typeof live?.heading === 'number' ? live.heading : 0;

    if (isDirectFresh && live && live.latitude && live.longitude) {
      targetLat = live.latitude;
      targetLng = live.longitude;
      targetLocStr = live.currentLocationStr || `${live.latitude.toFixed(6)}, ${live.longitude.toFixed(6)}`;
      targetLastUpdated = live.lastUpdated;
      isFromSheet = false;
    } else if (hasValidSheetCoords) {
      targetLat = sheetCoords.lat;
      targetLng = sheetCoords.lng;
      targetLocStr = activeBus?.Current_Location || `${sheetCoords.lat.toFixed(6)}, ${sheetCoords.lng.toFixed(6)}`;
      targetLastUpdated = activeBus?.Last_Updated || live?.lastUpdated || new Date().toLocaleString('hi-IN');
      isFromSheet = true;
    } else if (live && live.latitude && live.longitude) {
      targetLat = live.latitude;
      targetLng = live.longitude;
      targetLocStr = live.currentLocationStr;
      targetLastUpdated = live.lastUpdated;
      isFromSheet = false;
    }

    // Dynamic speed and heading calculation engine based on coordinate delta
    let dynamicSpeed = explicitSpeed;
    let dynamicHeading = explicitHeading;

    const prev = lastObservedPosRef.current;
    const now = Date.now();

    if (explicitSpeed > 0) {
      // Driver GPS or WebSocket directly delivered non-zero speed
      lastObservedPosRef.current = {
        lat: targetLat,
        lng: targetLng,
        time: now,
        speed: explicitSpeed,
        heading: explicitHeading,
      };
    } else if (prev && prev.lat && prev.lng) {
      const distKm = calculateDistanceKm(prev.lat, prev.lng, targetLat, targetLng);
      const distMeters = distKm * 1000;
      const elapsedSec = Math.max(1, (now - prev.time) / 1000);

      if (distMeters >= 4) {
        // Vehicle moved at least 4 meters!
        const computedKmh = Math.round((distMeters / elapsedSec) * 3.6);
        if (computedKmh > 0 && computedKmh <= 90) {
          dynamicSpeed = computedKmh;
        } else if (computedKmh > 90) {
          dynamicSpeed = 28; // Realistic school van speed
        }

        // Derive heading bearing
        const y = Math.sin(((targetLng - prev.lng) * Math.PI) / 180) * Math.cos((targetLat * Math.PI) / 180);
        const x =
          Math.cos((prev.lat * Math.PI) / 180) * Math.sin((targetLat * Math.PI) / 180) -
          Math.sin((prev.lat * Math.PI) / 180) * Math.cos((targetLat * Math.PI) / 180) * Math.cos(((targetLng - prev.lng) * Math.PI) / 180);
        dynamicHeading = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);

        lastObservedPosRef.current = {
          lat: targetLat,
          lng: targetLng,
          time: now,
          speed: dynamicSpeed,
          heading: dynamicHeading,
        };
      } else {
        // Distance moved is < 4 meters
        if (elapsedSec > 15) {
          // Standing still at stop, traffic or school
          dynamicSpeed = 0;
          lastObservedPosRef.current = {
            lat: targetLat,
            lng: targetLng,
            time: now,
            speed: 0,
            heading: prev.heading,
          };
        } else {
          // Keep previous speed smoothly
          dynamicSpeed = prev.speed;
          dynamicHeading = prev.heading;
        }
      }
    } else {
      // Initial observation
      lastObservedPosRef.current = {
        lat: targetLat,
        lng: targetLng,
        time: now,
        speed: 0,
        heading: 0,
      };
    }

    const calculatedStatus: 'running' | 'stopped' = dynamicSpeed > 2 ? 'running' : 'stopped';

    return {
      busId,
      driverName,
      driverPhone,
      currentLocationStr: targetLocStr,
      latitude: targetLat,
      longitude: targetLng,
      accuracy: live?.accuracy || 8,
      speed: dynamicSpeed,
      heading: dynamicHeading,
      lastUpdated: targetLastUpdated,
      status: calculatedStatus,
      isLiveFromSheet: isFromSheet,
      sosAlert: live?.sosAlert,
      sosMessage: live?.sosMessage,
      lastServerSync: live?.lastServerSync,
      lastTelemetryEpochMs: live?.lastTelemetryEpochMs,
    };
  }, [activeBus, selectedBusId, liveTelemetry, users]);

  const scheduleStatus = useMemo(
    () => evaluateBusScheduleStatus(busSchedule, new Date(nowTickMs)),
    [busSchedule, nowTickMs]
  );

  const driverOfflineInfo = useMemo(() => {
    if (!scheduleStatus.isWithinWindow) {
      return {
        isOffline: false,
        explicitlyStopped: false,
        elapsedMinutes: null as number | null,
        durationBadge: '',
        reasonText: '',
      };
    }

    const busId = String(activeTelemetry.busId || '').trim();
    const driverName = String(activeTelemetry.driverName || '').trim();
    // Never fire an alarming offline siren for stale dummy/test entries
    if (isTestBusRecord(busId, driverName)) {
      return {
        isOffline: false,
        explicitlyStopped: false,
        elapsedMinutes: null as number | null,
        durationBadge: '',
        reasonText: '',
      };
    }

    const driverNameLower = driverName.toLowerCase();
    const liveRecord =
      liveTelemetry[busId] ||
      (Object.values(liveTelemetry) as VanTelemetry[]).find(
        (t) =>
          String(t.busId).trim() === busId ||
          (driverNameLower && t.driverName && t.driverName.toLowerCase().includes(driverNameLower))
      );

    const explicitlyStopped = Boolean(liveRecord && !liveRecord.isLiveFromSheet && liveRecord.status === 'stopped');
    const lastPingMs = parseTelemetryEpochMs(liveRecord || activeTelemetry, activeBus?.Last_Updated);
    const thresholdMs = Math.max(1, Number(busSchedule.offlineAlertMinutes) || 2) * 60 * 1000;
    const elapsedMs = lastPingMs > 0 ? Math.max(0, nowTickMs - lastPingMs) : Infinity;
    const elapsedMinutes = Number.isFinite(elapsedMs) ? Math.floor(elapsedMs / 60000) : null;
    const isStale = elapsedMs >= thresholdMs;

    if (!explicitlyStopped && !isStale) {
      return {
        isOffline: false,
        explicitlyStopped: false,
        elapsedMinutes,
        durationBadge: '',
        reasonText: '',
      };
    }

    const durationBadge = explicitlyStopped
      ? 'GPS बंद किया गया'
      : elapsedMinutes !== null
      ? formatOfflineDurationHindi(elapsedMinutes)
      : 'सिग्नल प्रतीक्षा';

    const reasonText = explicitlyStopped
      ? `ड्राइवर ने स्कूल समय (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)}) के दौरान GPS ट्रैकिंग बंद कर दी है!`
      : elapsedMinutes !== null
      ? elapsedMinutes >= 1440
        ? `पिछले ${Math.floor(elapsedMinutes / 1440)} दिन से इस वैन की लाइव लोकेशन प्राप्त नहीं हुई है (स्कूल समय: ${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)})`
        : `पिछले ${formatOfflineDurationHindi(elapsedMinutes).replace(' से ऑफलाइन', '')} से ड्राइवर की लाइव लोकेशन प्राप्त नहीं हुई है (स्कूल समय: ${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)})`
      : `स्कूल समय चालू है (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)}), लेकिन ड्राइवर का GPS अभी शुरू नहीं हुआ है`;

    return {
      isOffline: true,
      explicitlyStopped,
      elapsedMinutes,
      durationBadge,
      reasonText,
    };
  }, [scheduleStatus.isWithinWindow, busSchedule, activeTelemetry, liveTelemetry, activeBus?.Last_Updated, nowTickMs]);

  useEffect(() => {
    if (!driverOfflineInfo.isOffline) {
      lastOfflineChimeKeyRef.current = '';
      return;
    }
    if (nowTickMs < offlineMutedUntilMs) return;
    const key = `${scheduleStatus.dayKey}_${activeTelemetry.busId}_${driverOfflineInfo.explicitlyStopped ? 'stopped' : 'stale'}`;
    if (lastOfflineChimeKeyRef.current !== key) {
      lastOfflineChimeKeyRef.current = key;
      playMetroChime();
    }
  }, [driverOfflineInfo.isOffline, driverOfflineInfo.explicitlyStopped, scheduleStatus.dayKey, activeTelemetry.busId, nowTickMs, offlineMutedUntilMs, playMetroChime]);

  const handleOpenSchedulePanel = () => {
    setScheduleDraft({ ...busSchedule });
    setShowSchedulePanel((prev) => !prev);
  };

  const handleSaveSchedule = async () => {
    setSavingSchedule(true);
    try {
      const res = await saveBusScheduleToApi(scheduleDraft, getStaffAuthHeaders(true));
      setBusSchedule(res.schedule);
      setScheduleDraft(res.schedule);
      if (res.success) {
        setShowSchedulePanel(false);
        setActionToast({
          text: `✅ समय सेटिंग सेव हो गई: ${formatHHMM12Hr(res.schedule.startTime)} – ${formatHHMM12Hr(res.schedule.stopTime)} (ड्राइवर ऐप स्वतः इसी समय पर चलेगी)`,
          type: 'success',
        });
      } else {
        setActionToast({
          text: res.error || '⚠️ समय केवल इसी डिवाइस पर सेव हुआ (सर्वर सेव के लिए Manager लॉगिन जांचें)',
          type: 'error',
        });
      }
      setTimeout(() => setActionToast(null), 4000);
    } finally {
      setSavingSchedule(false);
    }
  };

  // =========================================================================
  // DYNAMIC AUTO-ROUTE SWITCHER (Only 1 vehicle in school - auto-detects route)
  // =========================================================================
  useEffect(() => {
    if (!autoRouteEnabled || activeRouteId === 'all') return;
    const curLat = activeTelemetry.latitude;
    const curLng = activeTelemetry.longitude;
    if (!curLat || !curLng || (curLat === DEFAULT_SCHOOL_COORDS.lat && curLng === DEFAULT_SCHOOL_COORDS.lng)) return;

    try {
      const r1Stops = loadStoppagesForRoute('route-1');
      const r2Stops = loadStoppagesForRoute('route-2');

      if (r1Stops.length > 0 && r2Stops.length > 0) {
        let minR1 = Infinity;
        for (const s of r1Stops) {
          const d = calculateDistanceKm(curLat, curLng, s.lat, s.lng);
          if (d < minR1) minR1 = d;
        }

        let minR2 = Infinity;
        for (const s of r2Stops) {
          const d = calculateDistanceKm(curLat, curLng, s.lat, s.lng);
          if (d < minR2) minR2 = d;
        }

        // Auto-switch to Route 2 (e.g. Ibrahimpura) if vehicle is closer to Route 2
        if (minR2 < minR1 && minR2 <= 2.5 && activeRouteId !== 'route-2') {
          setActiveRouteId('route-2');
          setStoppages(r2Stops);
          setActionToast({
            text: '⚡ ऑटो-डिटेक्ट: वाहन इब्राहिमपुरा (रूट #2) के पास पहुँचा - रूट स्वतः बदला गया!',
            type: 'info',
          });
        } else if (minR1 < minR2 && minR1 <= 2.5 && activeRouteId !== 'route-1') {
          setActiveRouteId('route-1');
          setStoppages(r1Stops);
          setActionToast({
            text: '⚡ ऑटो-डिटेक्ट: वाहन रूट #1 (नरेला/सीकरी) के पास पहुँचा - रूट स्वतः बदला गया!',
            type: 'info',
          });
        }
      }
    } catch (e) {
      console.warn('Auto route detect error:', e);
    }
  }, [activeTelemetry.latitude, activeTelemetry.longitude, autoRouteEnabled, activeRouteId]);

  // Current GPS point for the ETA engine
  const currentGpsPoint: GpsPoint = useMemo(
    () => ({
      lat: activeTelemetry.latitude,
      lng: activeTelemetry.longitude,
      speed: activeTelemetry.speed,
      heading: activeTelemetry.heading,
      accuracy: activeTelemetry.accuracy,
      timestamp: activeTelemetry.lastUpdated,
    }),
    [activeTelemetry]
  );

  // =========================================================================
  // DYNAMIC ETA ENGINE EXECUTION
  // =========================================================================
  const etaCalculation = useMemo(() => {
    return calculateStoppageEtas(
      currentGpsPoint,
      {
        ...routeConfig,
        stoppages,
      },
      new Date()
    );
  }, [currentGpsPoint, routeConfig, stoppages]);

  // Distance from school campus
  const distanceFromSchool = useMemo(() => {
    return calculateDistanceKm(
      activeTelemetry.latitude,
      activeTelemetry.longitude,
      DEFAULT_SCHOOL_COORDS.lat,
      DEFAULT_SCHOOL_COORDS.lng
    );
  }, [activeTelemetry.latitude, activeTelemetry.longitude]);

  // Copy tracking link for WhatsApp
  const handleCopyTrackingLink = () => {
    const url = `https://www.google.com/maps?q=${activeTelemetry.latitude},${activeTelemetry.longitude}`;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  // Build 1-Click Driver Magic Link (?portal=driver&driverPhone=...&bus=...&autoTrack=1)
  const driverMagicLinkUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const phoneDigits = String(activeTelemetry.driverPhone || '').replace(/\D/g, '').slice(-10);
    const params = new URLSearchParams({
      portal: 'driver',
      bus: String(selectedBusId || activeTelemetry.busId || ''),
      autoTrack: '1',
    });
    if (phoneDigits) params.set('driverPhone', phoneDigits);
    return `${window.location.origin}/?${params.toString()}`;
  }, [activeTelemetry.busId, activeTelemetry.driverPhone, selectedBusId]);

  const handleCopyDriverMagicLink = () => {
    if (!driverMagicLinkUrl) return;
    navigator.clipboard?.writeText(driverMagicLinkUrl);
    setCopiedDriverLink(true);
    setActionToast({
      text: `🚐 ड्राइवर 1-क्लिक लिंक कॉपी हो गया (${activeTelemetry.driverName})! WhatsApp पर भेजें — 1 टच में GPS शुरू होगा।`,
      type: 'success',
    });
    setTimeout(() => setCopiedDriverLink(false), 3000);
  };

  // =========================================================================
  // STOPPAGE MODIFICATION HANDLERS (Pin-drop, Drag, Delete, Reset)
  // =========================================================================
  const handleTogglePinDrop = useCallback(() => {
    setIsPinDropActive((prev) => !prev);
  }, []);

  const handleMapClickDropPin = useCallback((lat: number, lng: number) => {
    setEditingStoppage(null);
    setTempPinCoords({ lat, lng });
    setIsCreationModalOpen(true);
  }, []);

  const handleSaveNewStop = useCallback(
    (newStopData: Omit<RouteStoppage, 'id'>) => {
      const newStop: RouteStoppage = {
        ...newStopData,
        id: `stop-${Date.now().toString().slice(-6)}`,
        sequence: stoppages.length + 1,
      };
      const updated = [...stoppages, newStop];
      saveStoppages(updated, { text: `✅ नया स्टॉपेज '${newStop.name}' जुड़ गया!`, type: 'success' });
      setIsPinDropActive(false);
      setTempPinCoords(null);
      setEditingStoppage(null);
    },
    [stoppages, saveStoppages]
  );

  // Open modal in edit mode for an existing stoppage
  const handleOpenEditStop = useCallback((stop: RouteStoppage) => {
    setEditingStoppage(stop);
    setTempPinCoords({ lat: stop.lat, lng: stop.lng });
    setIsCreationModalOpen(true);
  }, []);

  // Update details of an existing stoppage (including sequence reordering)
  const handleUpdateStopDetails = useCallback(
    (stopId: string, updatedFields: Partial<RouteStoppage>) => {
      setStoppages((prevStoppages) => {
        const currentList = prevStoppages.length > 0
          ? [...prevStoppages]
          : (editingStoppage ? [editingStoppage] : []);

        const targetId = stopId || editingStoppage?.id;
        const exists = currentList.some((s) => s.id === targetId || (editingStoppage && s.id === editingStoppage.id));

        let updated: RouteStoppage[];
        if (exists) {
          updated = currentList.map((s) => {
            if (s.id === targetId || (editingStoppage && s.id === editingStoppage.id)) {
              const morningTime = updatedFields.morningTime ?? s.morningTime ?? s.scheduledTime;
              const eveningTime = updatedFields.eveningTime ?? s.eveningTime ?? s.scheduledTime;
              const scheduledTime = activeShift === 'morning' ? morningTime : eveningTime;
              return {
                ...s,
                ...updatedFields,
                id: s.id, // ID must remain stable
                morningTime,
                eveningTime,
                scheduledTime,
              };
            }
            return s;
          });
        } else if (editingStoppage) {
          const morningTime = updatedFields.morningTime ?? editingStoppage.morningTime ?? editingStoppage.scheduledTime;
          const eveningTime = updatedFields.eveningTime ?? editingStoppage.eveningTime ?? editingStoppage.scheduledTime;
          const scheduledTime = activeShift === 'morning' ? morningTime : eveningTime;
          updated = [
            ...currentList,
            {
              ...editingStoppage,
              ...updatedFields,
              id: editingStoppage.id,
              morningTime,
              eveningTime,
              scheduledTime,
            },
          ];
        } else {
          updated = currentList;
        }

        // Handle sequence re-ordering if sequence changed
        if (updatedFields.sequence !== undefined && updated.length > 1) {
          const foundIdx = updated.findIndex((s) => s.id === targetId || (editingStoppage && s.id === editingStoppage.id));
          if (foundIdx !== -1) {
            const [targetStop] = updated.splice(foundIdx, 1);
            const targetSeq = Math.max(1, Math.min(updatedFields.sequence, updated.length + 1));
            updated.splice(targetSeq - 1, 0, targetStop);
            updated = updated.map((s, idx) => ({
              ...s,
              sequence: idx + 1,
            }));
          }
        }

        saveStoppages(updated, { text: '✏️ स्टॉपेज विवरण संशोधित हो गया!', type: 'success' });
        return updated;
      });

      setEditingStoppage(null);
      setIsCreationModalOpen(false);
      setTempPinCoords(null);
    },
    [activeShift, editingStoppage, saveStoppages]
  );

  const handleUpdateStoppageCoords = useCallback(
    (stopId: string, lat: number, lng: number) => {
      const updated = stoppages.map((s) =>
        s.id === stopId ? { ...s, lat, lng } : s
      );
      saveStoppages(updated, { text: '📍 स्टॉपेज लोकेशन अपडेट हो गई!', type: 'info' });
    },
    [stoppages, saveStoppages]
  );

  const handleDeleteStoppage = useCallback(
    (stopId: string) => {
      const filtered = stoppages.filter((s) => s.id !== stopId);
      // Re-sequence 1, 2, 3...
      const resequenced = filtered.map((s, idx) => ({
        ...s,
        sequence: idx + 1,
      }));
      saveStoppages(resequenced, { text: '🗑️ स्टॉपेज हटा दिया गया!', type: 'info' });
      if (focusedStoppage?.id === stopId) {
        setFocusedStoppage(null);
      }
      if (editingStoppage?.id === stopId) {
        setEditingStoppage(null);
        setIsCreationModalOpen(false);
      }
    },
    [stoppages, saveStoppages, focusedStoppage, editingStoppage]
  );

  // One-click: capture vehicle's current GPS location to add a new stoppage
  const handleAddStopAtCurrentGps = useCallback(() => {
    setEditingStoppage(null);
    setTempPinCoords({
      lat: activeTelemetry.latitude,
      lng: activeTelemetry.longitude,
    });
    setIsCreationModalOpen(true);
  }, [activeTelemetry.latitude, activeTelemetry.longitude]);

  // Clear all stoppages for starting completely fresh
  const handleClearAllStoppages = useCallback(() => {
    saveStoppages([], { text: 'रूट के सभी स्टॉपेज हटा दिए गए!', type: 'info' });
    setFocusedStoppage(null);
    setIsPinDropActive(false);
  }, [saveStoppages]);

  const handleResetToDefault = useCallback(() => {
    handleClearAllStoppages();
  }, [handleClearAllStoppages]);

  // Next upcoming or active stoppage (strictly excluding all passed stops)
  const upcomingStoppage = useMemo(() => {
    const unpassedStops = etaCalculation.stoppages.filter((s) => s.status !== 'passed');
    if (unpassedStops.length === 0) return null;

    return (
      unpassedStops.find((s) => s.status === 'at_stop' || s.status === 'approaching') ||
      unpassedStops.find((s) => s.status === 'upcoming') ||
      unpassedStops[0]
    );
  }, [etaCalculation.stoppages]);

  // Distance in meters to upcoming/active stoppage
  const activeDistanceMeters = useMemo(() => {
    if (!upcomingStoppage) return 0;
    if (typeof upcomingStoppage.distanceFromVanKm === 'number' && upcomingStoppage.distanceFromVanKm > 0) {
      return Math.round(upcomingStoppage.distanceFromVanKm * 1000);
    }
    if (typeof upcomingStoppage.straightLineDistanceKm === 'number') {
      return Math.round(upcomingStoppage.straightLineDistanceKm * 1000);
    }
    return 0;
  }, [upcomingStoppage]);

  // Automatic Delhi-Metro style voice and chime announcement effect
  // Strictly speaks only the NEXT upcoming stop and NEVER repeats passed stops
  useEffect(() => {
    if (!voiceAnnouncementEnabled || !upcomingStoppage) return;

    // Safety: Never announce a stop that has already been passed
    if (upcomingStoppage.status === 'passed') return;

    const status = upcomingStoppage.status;
    const stopKey = `${upcomingStoppage.id}_${status}`;

    // Announce when approaching or when arriving at a stop (only once per status)
    if ((status === 'approaching' || status === 'at_stop') && lastAnnouncedStopKeyRef.current !== stopKey) {
      lastAnnouncedStopKeyRef.current = stopKey;
      announceStationVoice(upcomingStoppage.name, status === 'at_stop');
    }
  }, [upcomingStoppage, voiceAnnouncementEnabled, announceStationVoice]);

  const handleTestAnnouncement = () => {
    const name = upcomingStoppage?.name || 'कतला खुर्द (Katla Khurd)';
    announceStationVoice(name, upcomingStoppage?.status === 'at_stop');
  };

  const handleToggleVoice = () => {
    setVoiceAnnouncementEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('evs_metro_voice_enabled', String(next));
      } catch {}
      return next;
    });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 animate-fadeIn">
      {/* 1. CLEAN MODERN HEADER & CONTROLS */}
      <div className="bg-[#0c2340] rounded-2xl p-4 sm:p-5 text-white shadow-lg space-y-4">
        {/* Top Line: Title & Quick Driver Status */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center text-lg font-black shrink-0 shadow-md">
              <i className="fa-solid fa-van-shuttle"></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black tracking-tight text-white">
                  स्कूल वैन लाइव GPS ट्रैकर
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold border border-emerald-400/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping"></span>
                  <span>लाइव</span>
                </span>
              </div>
              <p className="text-xs text-slate-300">
                चालक: <strong className="text-white">{activeTelemetry.driverName}</strong> ({activeTelemetry.driverPhone})
                {' '}• गति: <strong className="text-amber-300">{activeTelemetry.speed ? `${Math.round(activeTelemetry.speed)} km/h` : '0 km/h'}</strong>
              </p>
            </div>
          </div>

          {/* Live Speedometer & Quick Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Live Speedometer Cockpit Badge */}
            <div className="bg-slate-900/90 border border-amber-400/40 rounded-2xl px-3.5 py-1.5 flex items-center gap-2.5 shadow-inner">
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm ${
                (activeTelemetry.speed || 0) > 40
                  ? 'bg-rose-500 text-white animate-bounce'
                  : (activeTelemetry.speed || 0) > 0
                  ? 'bg-emerald-500 text-slate-950 animate-pulse'
                  : 'bg-slate-800 text-slate-400'
              }`}>
                <i className="fa-solid fa-gauge-high"></i>
              </div>
              <div>
                <span className="text-[9px] uppercase font-bold text-slate-400 block tracking-wider">
                  ड्राइवर गति (Speed)
                </span>
                <div className="flex items-center gap-1.5 leading-none">
                  <span className="text-base sm:text-lg font-black font-mono text-amber-300">
                    {activeTelemetry.speed ? Math.round(activeTelemetry.speed) : 0}
                  </span>
                  <span className="text-[10px] text-slate-300 font-bold">km/h</span>
                  <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                    (activeTelemetry.speed || 0) === 0
                      ? 'bg-slate-800 text-slate-300'
                      : (activeTelemetry.speed || 0) <= 30
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                  }`}>
                    {(activeTelemetry.speed || 0) === 0
                      ? 'रुकी हुई'
                      : (activeTelemetry.speed || 0) <= 30
                      ? 'सामान्य गति'
                      : 'सड़क गति'}
                  </span>
                </div>
              </div>
            </div>

            <a
              href={`tel:${activeTelemetry.driverPhone}`}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 border border-slate-700 cursor-pointer"
            >
              <i className="fa-solid fa-phone text-emerald-400"></i>
              <span>कॉल</span>
            </a>

            <div className="inline-flex items-center rounded-xl overflow-hidden border border-emerald-500/60 shadow-xs">
              <a
                href={`https://wa.me/91${String(activeTelemetry.driverPhone || '').replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                  `नमस्ते ${activeTelemetry.driverName} जी,\nवैन (${selectedBusId}) की लाइव लोकेशन चालू करने के लिए बस नीचे दिया लिंक 1 बार दबाएं (ऑटो लॉगिन + GPS शुरू हो जाएगा):\n\n${driverMagicLinkUrl}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1.5"
                title="ड्राइवर को WhatsApp पर 1-क्लिक GPS लिंक भेजें"
              >
                <i className="fa-brands fa-whatsapp"></i>
                <span>ड्राइवर लिंक</span>
              </a>
              <button
                type="button"
                onClick={handleCopyDriverMagicLink}
                className="px-2.5 py-1.5 bg-teal-700 hover:bg-teal-600 text-white text-xs font-black transition-all flex items-center gap-1 border-l border-emerald-400/40 cursor-pointer"
                title="ड्राइवर का सीधा 1-क्लिक लॉगिन + ऑटो GPS लिंक कॉपी करें"
              >
                <i className={`fa-solid ${copiedDriverLink ? 'fa-check' : 'fa-copy'}`}></i>
                <span>{copiedDriverLink ? 'कॉपी!' : 'कॉपी'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyTrackingLink}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-bold transition-all flex items-center gap-1.5 border border-slate-700 cursor-pointer"
              title="अभिभावकों के साथ लाइव लिंक शेयर करें"
            >
              <i className={`fa-solid ${copiedLink ? 'fa-check' : 'fa-share-nodes'}`}></i>
              <span>{copiedLink ? 'कॉपी हुआ!' : 'मैप शेयर'}</span>
            </button>

            {onOpenDriverPortal && (
              <button
                type="button"
                onClick={onOpenDriverPortal}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-satellite-dish"></i>
                <span>ड्राइवर GPS</span>
              </button>
            )}
          </div>
        </div>

        {/* Middle Line: Route & Shift Selector Pills + Essential Field Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-white/10">
          {/* Route & Shift Pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="bg-slate-900/90 p-1 rounded-xl border border-slate-700 flex items-center gap-1 flex-wrap">
              {/* Auto Route Switcher Button */}
              <button
                type="button"
                onClick={() => {
                  setAutoRouteEnabled(true);
                  try { localStorage.setItem('evs_auto_route_enabled', 'true'); } catch {}
                  setActionToast({
                    text: '⚡ ऑटो-डिटेक्ट रूट सक्रिय: वाहन की लाइव लोकेशन अनुसार रूट स्वतः बदलेगा!',
                    type: 'info',
                  });
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  autoRouteEnabled
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black shadow-md ring-2 ring-emerald-300'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title="गाड़ी की लाइव लोकेशन के आधार पर रूट 1 या रूट 2 अपने आप बदलेगा"
              >
                <i className={`fa-solid fa-wand-magic-sparkles text-xs ${autoRouteEnabled ? 'text-amber-300 animate-pulse' : ''}`}></i>
                <span>⚡ ऑटो-रूट</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoRouteEnabled(false);
                  try { localStorage.setItem('evs_auto_route_enabled', 'false'); } catch {}
                  handleSelectRoute('route-1');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  !autoRouteEnabled && activeRouteId === 'route-1'
                    ? 'bg-amber-400 text-slate-950 font-black shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🚐 {routeLabels.r1}
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoRouteEnabled(false);
                  try { localStorage.setItem('evs_auto_route_enabled', 'false'); } catch {}
                  handleSelectRoute('route-2');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  !autoRouteEnabled && activeRouteId === 'route-2'
                    ? 'bg-blue-500 text-white font-black shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🚐 {routeLabels.r2}
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoRouteEnabled(false);
                  try { localStorage.setItem('evs_auto_route_enabled', 'false'); } catch {}
                  handleSelectRoute('all');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  !autoRouteEnabled && activeRouteId === 'all'
                    ? 'bg-indigo-600 text-white font-black shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="सभी रूटों के स्टॉपेज एक साथ देखें"
              >
                🌐 सभी स्टॉप्स
              </button>
            </div>

            <div className="bg-slate-900/90 p-1 rounded-xl border border-slate-700 flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleSelectShift('morning')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeShift === 'morning'
                    ? 'bg-emerald-600 text-white font-black shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🌅 सुबह
              </button>
              <button
                type="button"
                onClick={() => handleSelectShift('evening')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeShift === 'evening'
                    ? 'bg-orange-600 text-white font-black shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🌇 शाम
              </button>
            </div>
          </div>

          {/* Essential Action Buttons + Van Settings Drawer Toggle */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleAddStopAtCurrentGps}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
              title="वर्तमान में जहां वाहन खड़ा है, वहां नया स्टॉपेज बनाएं"
            >
              <i className="fa-solid fa-location-crosshairs text-amber-300"></i>
              <span>📍 वाहन लोकेशन स्टॉप</span>
            </button>

            <button
              type="button"
              onClick={handleTogglePinDrop}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs ${
                isPinDropActive
                  ? 'bg-rose-500 text-white animate-pulse ring-2 ring-rose-400'
                  : 'bg-amber-400 hover:bg-amber-300 text-slate-950 font-black'
              }`}
            >
              <i className={`fa-solid ${isPinDropActive ? 'fa-xmark' : 'fa-map-pin'}`}></i>
              <span>{isPinDropActive ? 'रद्द करें' : '📌 स्टॉप पिन'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !(showVanSettings || showSchedulePanel);
                setShowVanSettings(next);
                if (next && !showSchedulePanel) handleOpenSchedulePanel();
                if (!next) setShowSchedulePanel(false);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer active:scale-95 ${
                showVanSettings || showSchedulePanel
                  ? 'bg-amber-400 text-slate-950 border-amber-300 font-black ring-2 ring-amber-300/60'
                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-400/40'
              }`}
              title="समय सेटिंग, स्कूल पिन, Route_Stops सिंक, रूट नाम व Driver APK"
            >
              <i className="fa-solid fa-sliders"></i>
              <span>⚙️ वैन व रूट सेटिंग</span>
            </button>
          </div>
        </div>
      </div>

      {/* UNIFIED VAN & ROUTE SETTINGS DRAWER */}
      {(showVanSettings || showSchedulePanel) && (
        <div className="bg-white rounded-3xl border-2 border-amber-400 shadow-xl p-4 sm:p-5 space-y-4 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center text-base font-black">
                <i className="fa-solid fa-sliders"></i>
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  ⚙️ वैन, GPS शेड्यूल, स्कूल पिन व रूट सेटिंग्स
                </h3>
                <p className="text-xs text-slate-500">
                  गर्मी/सर्दी GPS समय, स्कूल कैंपस पिन, Google Sheet स्टॉप सिंक, रूट नाम व ड्राइवर Android APK
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowVanSettings(false);
                setShowSchedulePanel(false);
              }}
              className="self-end sm:self-center px-3 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              ✕ बंद करें
            </button>
          </div>

          {/* Quick Admin Setup Tools Strip */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <button
              type="button"
              onClick={() => setIsSchoolPinMode(!isSchoolPinMode)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                isSchoolPinMode
                  ? 'bg-indigo-600 text-white border-indigo-400 ring-2 ring-indigo-300 font-black'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              <i className="fa-solid fa-school text-indigo-600"></i>
              <span>{isSchoolPinMode ? '🏫 स्कूल पिन मोड ON (मैप पर क्लिक करें)' : '🏫 स्कूल पिन बदलें'}</span>
            </button>

            <button
              type="button"
              onClick={handleSyncStoppagesToSheet}
              disabled={sheetSyncingStops}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer active:scale-95 ${
                sheetStopsSyncSuccess
                  ? 'bg-emerald-600 text-white border-emerald-500 font-black'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              <i className={`fa-solid ${sheetSyncingStops ? 'fa-spinner fa-spin' : sheetStopsSyncSuccess ? 'fa-check' : 'fa-cloud-arrow-up'} text-emerald-600`}></i>
              <span>{sheetSyncingStops ? 'सिंक हो रहा...' : sheetStopsSyncSuccess ? 'शीट में सुरक्षित!' : "💾 'Route_Stops' Sheet सिंक"}</span>
            </button>

            <a
              href={apkZipDownloadUrl}
              download={apkZipFileName}
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black transition-all flex items-center gap-1.5 border border-emerald-500 cursor-pointer shadow-xs"
            >
              <i className="fa-brands fa-android text-amber-300"></i>
              <span>📲 Driver APK (.zip)</span>
            </a>
          </div>

          {/* Customizable Route Display Names (White-Label Safe) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <label className="block">
              <span className="text-[11px] font-bold text-slate-600 block mb-1">रूट #1 का नाम (Display Label)</span>
              <input
                type="text"
                value={routeLabels.r1}
                onChange={(e) => {
                  const next = { ...routeLabels, r1: e.target.value };
                  setRouteLabels(next);
                  try { localStorage.setItem(routeLabelStorageKey, JSON.stringify(next)); } catch {}
                }}
                placeholder="रूट #1"
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold text-slate-600 block mb-1">रूट #2 का नाम (Display Label)</span>
              <input
                type="text"
                value={routeLabels.r2}
                onChange={(e) => {
                  const next = { ...routeLabels, r2: e.target.value };
                  setRouteLabels(next);
                  try { localStorage.setItem(routeLabelStorageKey, JSON.stringify(next)); } catch {}
                }}
                placeholder="रूट #2"
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900"
              />
            </label>
          </div>

          {/* Season Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-600 mr-1">त्वरित प्रीसेट:</span>
            <button
              type="button"
              onClick={() =>
                setScheduleDraft((prev) => ({
                  ...prev,
                  startTime: '06:00',
                  stopTime: '15:00',
                  seasonLabel: 'गर्मी का समय',
                }))
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                scheduleDraft.startTime === '06:00' && scheduleDraft.stopTime === '15:00'
                  ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                  : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
              }`}
            >
              ☀️ गर्मी (06:00 AM – 03:00 PM)
            </button>
            <button
              type="button"
              onClick={() =>
                setScheduleDraft((prev) => ({
                  ...prev,
                  startTime: '07:30',
                  stopTime: '15:30',
                  seasonLabel: 'सर्दी का समय',
                }))
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                scheduleDraft.startTime === '07:30' && scheduleDraft.stopTime === '15:30'
                  ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                  : 'bg-blue-50 hover:bg-blue-100 text-blue-900 border-blue-200'
              }`}
            >
              ❄️ सर्दी (07:30 AM – 03:30 PM)
            </button>
            <button
              type="button"
              onClick={() =>
                setScheduleDraft((prev) => ({
                  ...prev,
                  startTime: '06:30',
                  stopTime: '15:30',
                  seasonLabel: 'सामान्य समय',
                }))
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                scheduleDraft.startTime === '06:30' && scheduleDraft.stopTime === '15:30'
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-200'
              }`}
            >
              🏫 सामान्य (06:30 AM – 03:30 PM)
            </button>
          </div>

          {/* Time & Threshold Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <span className="text-[11px] font-bold text-slate-600 block mb-1">
                🟢 सुबह शुरू होने का समय (Start Time)
              </span>
              <input
                type="time"
                value={scheduleDraft.startTime}
                onChange={(e) =>
                  setScheduleDraft((prev) => ({ ...prev, startTime: e.target.value, seasonLabel: 'कस्टम समय' }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-black text-slate-900"
              />
            </label>

            <label className="block bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <span className="text-[11px] font-bold text-slate-600 block mb-1">
                🔴 दोपहर/शाम बंद होने का समय (Stop Time)
              </span>
              <input
                type="time"
                value={scheduleDraft.stopTime}
                onChange={(e) =>
                  setScheduleDraft((prev) => ({ ...prev, stopTime: e.target.value, seasonLabel: 'कस्टम समय' }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-black text-slate-900"
              />
            </label>

            <label className="block bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <span className="text-[11px] font-bold text-slate-600 block mb-1">
                🔔 ऑफलाइन अलर्ट सीमा (Offline Alert)
              </span>
              <select
                value={scheduleDraft.offlineAlertMinutes}
                onChange={(e) =>
                  setScheduleDraft((prev) => ({
                    ...prev,
                    offlineAlertMinutes: Math.max(1, Number(e.target.value) || 2),
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-black text-slate-900"
              >
                <option value={1}>1 मिनट से सिग्नल न आए</option>
                <option value={2}>2 मिनट से सिग्नल न आए (सुझावित)</option>
                <option value={3}>3 मिनट से सिग्नल न आए</option>
                <option value={5}>5 मिनट से सिग्नल न आए</option>
              </select>
            </label>
          </div>

          {/* Switches */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleDraft.enabled}
                onChange={(e) => setScheduleDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="w-4 h-4 accent-emerald-600"
              />
              <span className="font-bold text-slate-800">ऑटो-शेड्यूल चालू रखें</span>
            </label>

            <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleDraft.skipSunday}
                onChange={(e) => setScheduleDraft((prev) => ({ ...prev, skipSunday: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
              <span className="font-bold text-slate-800">रविवार (Sunday) ऑटो-बंद</span>
            </label>

            <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleDraft.lockDriverStop}
                onChange={(e) => setScheduleDraft((prev) => ({ ...prev, lockDriverStop: e.target.checked }))}
                className="w-4 h-4 accent-rose-600"
              />
              <span className="font-bold text-slate-800">स्कूल समय में Stop चेतावनी</span>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-600 flex items-center gap-2">
              <span className={`inline-block w-2.5 h-2.5 rounded-full ${scheduleStatus.isWithinWindow ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
              <span>
                अभी की स्थिति:{' '}
                <strong className="text-slate-900">
                  {!busSchedule.enabled
                    ? 'ऑटो-शेड्यूल बंद है'
                    : scheduleStatus.isSunday && busSchedule.skipSunday
                    ? 'आज रविवार है (ट्रैकिंग बंद)'
                    : scheduleStatus.isWithinWindow
                    ? `स्कूल शिफ्ट सक्रिय (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)})`
                    : `स्कूल समय से बाहर (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)})`}
                </strong>
              </span>
            </div>

            <button
              type="button"
              onClick={handleSaveSchedule}
              disabled={savingSchedule}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <i className={`fa-solid ${savingSchedule ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
              <span>{savingSchedule ? 'सेव हो रहा है...' : '💾 समय सेटिंग सेव करें'}</span>
            </button>
          </div>

          {/* Standalone Android Driver APK (GitHub Auto-Build) Download Card */}
          <div className="p-3.5 rounded-2xl bg-slate-900 text-white border border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1 text-xs">
              <div className="font-black text-amber-300 flex items-center gap-2 text-sm">
                <i className="fa-brands fa-android text-emerald-400 text-base"></i>
                <span>अलग Android ड्राइवर ऐप (APK) — GitHub ऑटो-बिल्ड पैकेज</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                <strong>1.</strong> दाईं तरफ से <strong className="text-white">.zip डाउनलोड</strong> करके Extract करें (या AI Studio से इस प्रोजेक्ट को सीधे GitHub पर Push करें)।{' '}
                <strong>2.</strong> GitHub के <strong className="text-white">Actions</strong> टैब में <strong className="text-amber-300">Build EVS Driver APK</strong> चलाएं।{' '}
                <strong>3.</strong> 2 मिनट में तैयार <strong className="text-emerald-300">EVS-Driver-Tracker-APK (.apk)</strong> डाउनलोड करके ड्राइवर के फ़ोन में इंस्टॉल कर दें।
              </p>
            </div>
            <a
              href={apkZipDownloadUrl}
              download={apkZipFileName}
              className="shrink-0 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-2 shadow-md"
            >
              <i className="fa-solid fa-download"></i>
              <span>APK प्रोजेक्ट (.zip) डाउनलोड</span>
            </a>
          </div>
        </div>
      )}

      {/* REAL-TIME DRIVER OFFLINE ALERT BANNER (Active during school hours if driver stops or signal goes stale) */}
      {driverOfflineInfo.isOffline && (
        nowTickMs >= offlineMutedUntilMs ? (
          <div className="p-4 bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 text-white rounded-2xl shadow-xl border-2 border-rose-300 flex flex-col md:flex-row md:items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center text-xl shrink-0 animate-bounce">
                <i className="fa-solid fa-satellite-dish"></i>
              </div>
              <div className="text-xs space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <strong className="text-sm sm:text-base font-black">
                    ⚠️ ड्राइवर ऑफलाइन अलर्ट: {activeTelemetry.driverName} (वैन {activeTelemetry.busId})
                  </strong>
                  <span className="px-2 py-0.5 rounded-full bg-amber-300 text-slate-950 font-black text-[10px]">
                    {driverOfflineInfo.durationBadge}
                  </span>
                </div>
                <p className="text-rose-100 font-medium">{driverOfflineInfo.reasonText}</p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {activeTelemetry.driverPhone && (
                <a
                  href={`tel:${activeTelemetry.driverPhone}`}
                  className="px-3 py-2 rounded-xl bg-white text-rose-700 hover:bg-rose-50 font-black text-xs flex items-center gap-1.5 shadow-sm"
                >
                  <i className="fa-solid fa-phone"></i>
                  <span>कॉल करें</span>
                </a>
              )}

              {activeTelemetry.driverPhone && (
                <a
                  href={`https://wa.me/91${String(activeTelemetry.driverPhone || '').replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                    `नमस्ते ${activeTelemetry.driverName} जी,\nस्कूल समय (${formatHHMM12Hr(busSchedule.startTime)} – ${formatHHMM12Hr(busSchedule.stopTime)}) चालू है लेकिन वैन (${activeTelemetry.busId}) की लोकेशन बंद दिख रही है। कृपया तुरंत नीचे लिंक दबाकर GPS चालू करें:\n\n${driverMagicLinkUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm"
                >
                  <i className="fa-brands fa-whatsapp"></i>
                  <span>1-क्लिक लिंक भेजें</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => setOfflineMutedUntilMs(Date.now() + 10 * 60 * 1000)}
                className="px-3 py-2 rounded-xl bg-rose-900/60 hover:bg-rose-900 text-rose-100 font-bold text-xs border border-rose-300/40 cursor-pointer"
                title="10 मिनट के लिए यह अलर्ट बैनर और अलार्म चुप करें"
              >
                🔕 10 मिनट चुप करें
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-2 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center justify-between gap-2">
            <span>
              🔕 ड्राइवर ऑफलाइन अलर्ट 10 मिनट के लिए म्यूट है ({activeTelemetry.driverName} — वैन {activeTelemetry.busId})
            </span>
            <button
              type="button"
              onClick={() => setOfflineMutedUntilMs(0)}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px] cursor-pointer"
            >
              फिर दिखाएं
            </button>
          </div>
        )
      )}

      {/* SOS Alert (Only if active) */}
      {activeTelemetry.sosAlert && (
        <div className="p-3.5 bg-red-600 text-white rounded-2xl shadow-lg flex items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-2.5">
            <i className="fa-solid fa-triangle-exclamation text-xl"></i>
            <div className="text-xs">
              <strong className="block text-sm">🚨 SOS अलर्ट: चालक {activeTelemetry.driverName}</strong>
              <span>{activeTelemetry.sosMessage || 'तुरंत सहायता की आवश्यकता है!'}</span>
            </div>
          </div>
          <a
            href={`tel:${activeTelemetry.driverPhone}`}
            className="px-3 py-1.5 rounded-xl bg-white text-red-700 font-black text-xs hover:bg-red-50"
          >
            कॉल करें
          </a>
        </div>
      )}

      {/* SCHOOL PIN ADJUSTMENT TOOLBAR (Shown when active) */}
      {isSchoolPinMode && (
        <div className="p-3.5 bg-indigo-950/90 text-indigo-100 rounded-2xl border-2 border-indigo-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md animate-fadeIn">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="w-8 h-8 rounded-xl bg-indigo-500 text-white flex items-center justify-center text-sm font-bold shrink-0">
              🏫
            </span>
            <div>
              <strong className="text-white block text-sm">स्कूल पिन मोड सक्रिय</strong>
              <span>नक्शे पर कहीं भी क्लिक करें, या पीले स्कूल मार्कर को खींचकर (Drag करके) सही गेट/बिल्डिंग पर रखें।</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSetCurrentGpsAsSchool}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
              title="ड्राइवर की वर्तमान GPS लोकेशन को स्कूल बनाएं"
            >
              <i className="fa-solid fa-location-crosshairs"></i>
              <span>वाहन की जगह स्कूल बनाएं</span>
            </button>
            <button
              type="button"
              onClick={handleResetSchoolToDefault}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all border border-slate-700 cursor-pointer"
              title={`सत्यापित स्कूल लोकेशन (${schoolCfg.campusLat.toFixed(5)}, ${schoolCfg.campusLng.toFixed(5)}) पर रीसेट करें`}
            >
              डिफ़ॉल्ट
            </button>
            <button
              type="button"
              onClick={() => setIsSchoolPinMode(false)}
              className="px-3 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold cursor-pointer"
            >
              ✓ पूरा हुआ
            </button>
          </div>
        </div>
      )}

      {/* School Pin Success Toast */}
      {schoolPinSuccess && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-md animate-fadeIn">
          <i className="fa-solid fa-circle-check text-base"></i>
          <span>✓ {getSchoolConfig().schoolDisplayName} की लोकेशन सफलतापूर्वक अपडेट हो गई! नक्शा व रूट स्वतः अपडेट हो गए हैं।</span>
        </div>
      )}

      {/* 2.8 DELHI-METRO STYLE TRANSIT ANNOUNCEMENT HUD & LIVE STATION STRIP */}
      <div className="bg-gradient-to-br from-slate-950 via-[#071527] to-slate-900 text-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-5 relative overflow-hidden">
        {/* Subtle Metro train car ambient top strip */}
        <div className={`absolute top-0 left-0 right-0 h-1.5 ${activeRouteId === 'route-1' ? 'bg-amber-400' : 'bg-blue-500'}`}></div>

        {/* HUD Top Control Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className={`px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase flex items-center gap-1.5 shadow-sm ${
              activeRouteId === 'all'
                ? 'bg-indigo-600 text-white font-black'
                : activeRouteId === 'route-1'
                ? 'bg-amber-400 text-slate-950 font-black'
                : 'bg-blue-500 text-white font-black'
            }`}>
              <i className="fa-solid fa-train-subway"></i>
              <span>
                {autoRouteEnabled
                  ? `⚡ ऑटो: ${activeRouteId === 'route-2' ? 'रूट #2 (इब्राहिमपुरा)' : 'रूट #1 (नरेला - सीकरी)'}`
                  : activeRouteId === 'all'
                  ? '🌐 मास्टर रूट (सभी स्टॉप्स)'
                  : activeRouteId === 'route-1'
                  ? 'रूट #1 (नरेला - सीकरी खुर्द)'
                  : 'रूट #2 (इब्राहिमपुरा)'}
              </span>
            </span>

            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold border border-emerald-500/30 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
              <span>लाइव जीपीएस सक्रिय</span>
            </span>

            <span className="text-slate-400 text-xs font-medium hidden sm:inline">
              गति: <strong className="text-white">{activeTelemetry.speed ? `${Math.round(activeTelemetry.speed)} km/h` : '0 km/h'}</strong>
            </span>
          </div>

          {/* Voice Toggle, Test Audio & Sheet Sync Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Voice Announcement Toggle */}
            <button
              type="button"
              onClick={handleToggleVoice}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border ${
                voiceAnnouncementEnabled
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400 shadow-md font-black'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
              title="मेट्रो जैसी ऑडियो उद्घोषणा चालू या बंद करें"
            >
              <i className={`fa-solid ${voiceAnnouncementEnabled ? 'fa-volume-high' : 'fa-volume-xmark'}`}></i>
              <span>{voiceAnnouncementEnabled ? '🔊 मेट्रो उद्घोषणा ON' : '🔇 म्यूट'}</span>
            </button>

            {/* Test Voice Chime Button */}
            <button
              type="button"
              onClick={handleTestAnnouncement}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 border border-slate-700 cursor-pointer active:scale-95"
              title="मेट्रो घंटी व आवाज़ टेस्ट करें"
            >
              <i className="fa-solid fa-bullhorn text-amber-400"></i>
              <span>टेस्ट वॉइस</span>
            </button>

            {/* Sync Route_Stops to Google Sheets button */}
            <button
              type="button"
              onClick={handleSyncStoppagesToSheet}
              disabled={sheetSyncingStops}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer active:scale-95 ${
                sheetStopsSyncSuccess
                  ? 'bg-emerald-600 text-white border-emerald-500 font-black'
                  : 'bg-[#0c2340] hover:bg-slate-800 text-amber-300 border-amber-400/40'
              }`}
              title="गूगल शीट 'Route_Stops' टैब में सभी स्टॉपेज सुरक्षित करें"
            >
              <i className={`fa-solid ${sheetSyncingStops ? 'fa-spinner fa-spin' : sheetStopsSyncSuccess ? 'fa-check' : 'fa-cloud-arrow-up'}`}></i>
              <span>{sheetSyncingStops ? 'शीट में सिंक हो रहा...' : sheetStopsSyncSuccess ? 'शीट में सुरक्षित!' : "शीट 'Route_Stops' सिंक"}</span>
            </button>
          </div>
        </div>

        {/* Central Metro High-Visibility Digital Display Board */}
        <div className={`p-4 sm:p-5 rounded-2xl border transition-all ${
          upcomingStoppage?.status === 'at_stop'
            ? 'bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-950 border-emerald-400/60 shadow-lg shadow-emerald-950/50'
            : upcomingStoppage?.status === 'approaching'
            ? 'bg-gradient-to-r from-amber-950 via-amber-900/90 to-yellow-950 border-amber-400/70 shadow-lg shadow-amber-950/50 animate-pulse'
            : 'bg-slate-900/90 border-slate-700/80'
        }`}>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {upcomingStoppage?.status === 'at_stop' ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-black text-[11px] tracking-wide uppercase flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-white animate-ping"></span>
                    <span>🟢 स्टॉपेज पर मौजूद (At Station)</span>
                  </span>
                ) : upcomingStoppage?.status === 'approaching' ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black text-[11px] tracking-wide uppercase flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-950 animate-bounce"></span>
                    <span>📢 अगला स्टॉप निकट है (&lt; 500m)</span>
                  </span>
                ) : upcomingStoppage ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-blue-500/30 text-blue-300 font-bold text-[11px] tracking-wide uppercase border border-blue-400/30 flex items-center gap-1.5">
                    <i className="fa-solid fa-angles-right text-xs"></i>
                    <span>🚆 अगला स्टेशन / स्टॉपेज (Next Stop)</span>
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold text-[11px] uppercase border border-emerald-400/30 flex items-center gap-1.5">
                    <i className="fa-solid fa-circle-check text-emerald-400"></i>
                    <span>✓ सभी स्टॉप पूरे (Completed)</span>
                  </span>
                )}
                {upcomingStoppage && (
                  <span className="text-slate-400 text-xs font-medium">
                    {activeShift === 'morning' ? 'पिकअप समय:' : 'ड्रॉप समय:'} <strong className="text-white">{upcomingStoppage.scheduledTime || '07:30 AM'}</strong>
                  </span>
                )}
              </div>

              {/* Station Name Heading */}
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center gap-2.5 pt-1">
                {upcomingStoppage ? (
                  <>
                    <span className="text-amber-400">#{upcomingStoppage.sequence}.</span>
                    <span>{upcomingStoppage.name}</span>
                  </>
                ) : (
                  <>
                    <span className="text-emerald-400">✓</span>
                    <span>रूट के सभी स्टॉप पूरे हो चुके हैं</span>
                  </>
                )}
              </h2>

              <p className="text-xs sm:text-sm text-slate-300 font-medium">
                {upcomingStoppage ? (
                  upcomingStoppage.status === 'at_stop' ? (
                    <span>विद्यार्थी वाहन में चढ़/उतर रहे हैं • अनुमानित ठहराव: <strong>60 सेकंड</strong></span>
                  ) : (
                    <span>
                      वाहन से दूरी: <strong className="text-amber-300">{activeDistanceMeters > 1000 ? `${(activeDistanceMeters / 1000).toFixed(1)} km` : `${activeDistanceMeters} मीटर`}</strong>
                      {' '}• अनुमानित आगमन: <strong className="text-emerald-300">{upcomingStoppage.etaFormatted || 'पहुँच रही है'}</strong>
                      {upcomingStoppage.studentCount ? ` • 🎒 ${upcomingStoppage.studentCount} छात्र` : ''}
                    </span>
                  )
                ) : (
                  <span>वाहन सभी निर्धारित स्टॉप पार कर चुका है और स्कूल केंद्र की ओर वापस लौट रहा है।</span>
                )}
              </p>
            </div>

            {/* Quick action buttons for this stoppage */}
            <div className="flex items-center gap-2 shrink-0 self-start md:self-center">
              {upcomingStoppage && (
                <button
                  type="button"
                  onClick={() => setFocusedStoppage(upcomingStoppage)}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all border border-white/20 flex items-center gap-1.5 cursor-pointer"
                  title="मैप को इस स्टॉप पर फोकस करें"
                >
                  <i className="fa-solid fa-crosshairs text-amber-400"></i>
                  <span>मैप पर देखें</span>
                </button>
              )}

              <a
                href={`tel:${activeTelemetry.driverPhone}`}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition-all flex items-center gap-1.5 shadow-md"
              >
                <i className="fa-solid fa-phone"></i>
                <span>ड्राइवर कॉल</span>
              </a>
            </div>
          </div>
        </div>

        {/* DELHI METRO TRAIN-CAR HORIZONTAL STATION TIMELINE STRIP */}
        <div className="bg-black/40 rounded-2xl p-4 border border-white/10 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-300 px-1">
            <span className="flex items-center gap-2">
              <i className="fa-solid fa-route text-amber-400"></i>
              <span>मेट्रो स्टेशन लाइन (Station Route Map - किसी भी स्टॉप पर क्लिक करें):</span>
            </span>
            <span className="text-[11px] text-slate-400">
              कुल {stoppages.length} स्टॉप • {etaCalculation.passedCount} पूरे
            </span>
          </div>

          <div className="overflow-x-auto pb-3 pt-2 scrollbar-thin">
            {etaCalculation.stoppages.length === 0 ? (
              <div className="py-6 px-4 text-center text-slate-300 w-full flex flex-col items-center justify-center gap-2 bg-white/5 rounded-xl border border-dashed border-white/10">
                <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/30 flex items-center justify-center text-amber-400 text-lg">
                  <i className="fa-solid fa-map-pin"></i>
                </div>
                <div className="font-bold text-sm text-amber-300">
                  इस रूट पर अभी कोई स्टॉप नहीं है
                </div>
                <p className="text-xs text-slate-400 max-w-lg">
                  नक्शे पर क्लिक करके या ऊपर <strong>'📍 वाहन की लोकेशन पर स्टॉप जोड़ें'</strong> / <strong>'📌 नया स्टॉप पिन गिराएं'</strong> बटन दबाकर स्टॉप बनाएं। वह तुरंत आपकी Google Sheet के <strong>'Route_Stops'</strong> टैब में दर्ज हो जाएगा।
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={handleAddStopAtCurrentGps}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <i className="fa-solid fa-location-crosshairs text-amber-300"></i>
                    <span>📍 वाहन लोकेशन पर स्टॉप जोड़ें</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePinDrop}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <i className="fa-solid fa-map-pin"></i>
                    <span>📌 नया स्टॉप पिन गिराएं</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center min-w-max px-2">
                {etaCalculation.stoppages.map((stop, idx) => {
                  const isPassed = stop.status === 'passed';
                  const isAt = stop.status === 'at_stop';
                  const isApproaching = stop.status === 'approaching';
                  const isFocused = focusedStoppage?.id === stop.id;
                  const isLast = idx === etaCalculation.stoppages.length - 1;

                return (
                  <React.Fragment key={stop.id}>
                    {/* Station Node Box */}
                    <div
                      onClick={() => setFocusedStoppage(stop)}
                      className={`flex flex-col items-center cursor-pointer group transition-all p-2 rounded-xl ${
                        isFocused
                          ? 'bg-white/15 ring-2 ring-amber-400'
                          : isAt
                          ? 'bg-emerald-950/60 ring-2 ring-emerald-400'
                          : isApproaching
                          ? 'bg-amber-950/60 ring-2 ring-amber-400'
                          : 'hover:bg-white/5'
                      }`}
                      style={{ minWidth: '120px', maxWidth: '150px' }}
                    >
                      {/* Top Label Tag */}
                      <div className="h-5 flex items-center justify-center">
                        {isAt ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[9px] font-black uppercase tracking-wider animate-pulse">
                            स्टॉप पर
                          </span>
                        ) : isApproaching ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-black uppercase tracking-wider animate-bounce">
                            अगला स्टॉप
                          </span>
                        ) : isPassed ? (
                          <span className="text-[10px] text-emerald-400 font-bold">✓ निकला</span>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-bold">#{stop.sequence}</span>
                        )}
                      </div>

                      {/* Station Circular Icon Indicator */}
                      <div className="my-1.5 relative">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-black transition-all shadow-md ${
                            isAt
                              ? 'bg-emerald-500 text-slate-950 ring-4 ring-emerald-400/40 animate-pulse scale-110'
                              : isApproaching
                              ? 'bg-amber-400 text-slate-950 ring-4 ring-amber-300/40 animate-pulse scale-110'
                              : isPassed
                              ? 'bg-emerald-700 text-white ring-2 ring-emerald-500/50'
                              : 'bg-slate-800 text-slate-300 border-2 border-slate-600'
                          }`}
                        >
                          {isAt ? (
                            <i className="fa-solid fa-van-shuttle"></i>
                          ) : isApproaching ? (
                            <i className="fa-solid fa-bullhorn text-xs"></i>
                          ) : isPassed ? (
                            <i className="fa-solid fa-check"></i>
                          ) : (
                            stop.sequence
                          )}
                        </div>
                      </div>

                      {/* Station Name */}
                      <div className="text-center w-full">
                        <div className={`text-xs font-black truncate leading-tight ${
                          isAt ? 'text-emerald-300' : isApproaching ? 'text-amber-300' : isPassed ? 'text-slate-300' : 'text-white'
                        }`} title={stop.name}>
                          {stop.name.split('(')[0].trim()}
                        </div>
                        <div className="text-[10px] text-slate-400 font-medium truncate mt-0.5">
                          {stop.scheduledTime || stop.morningTime || '07:30 AM'}
                          {stop.studentCount ? ` • 🎒${stop.studentCount}` : ''}
                        </div>
                      </div>
                    </div>

                    {/* Connecting Route Track Line */}
                    {!isLast && (
                      <div className="w-8 sm:w-12 h-1 relative self-center mb-6">
                        <div className={`h-full w-full rounded-full ${
                          isPassed
                            ? 'bg-emerald-500'
                            : isApproaching || isAt
                            ? 'bg-gradient-to-r from-emerald-500 to-amber-400'
                            : 'bg-slate-700'
                        }`}></div>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>

      {/* 3. MAIN INTERACTIVE MAP & TIMELINE SIDEBAR GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* MAP COLUMN (2 Cols on lg) */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3.5">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <i className="fa-solid fa-map-location-dot text-blue-900"></i>
                  <span>इंटरैक्टिव रूट व स्कूल मैप</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  क्रमबद्ध स्टॉपेज, वैन मार्कर, और स्कूल पिन। किसी भी स्टॉप या स्कूल पिन को खींचकर स्थान बदल सकते हैं।
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoRefresh(!autoRefresh)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    autoRefresh
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {autoRefresh ? '🟢 15s ऑटो-रिफ्रेश On' : '⚪ ऑटो-रिफ्रेश Off'}
                </button>
              </div>
            </div>

            {/* Floating Toast Notification for Instant Feedback */}
            {actionToast && (
              <div
                className={`mb-3 p-3 rounded-2xl shadow-lg border text-xs font-black flex items-center justify-between gap-2 transition-all animate-fadeIn ${
                  actionToast.type === 'success'
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : actionToast.type === 'error'
                    ? 'bg-rose-600 text-white border-rose-500'
                    : 'bg-slate-900 text-amber-300 border-amber-400'
                }`}
              >
                <div className="flex items-center gap-2">
                  <i
                    className={`fa-solid ${
                      actionToast.type === 'success'
                        ? 'fa-circle-check'
                        : actionToast.type === 'error'
                        ? 'fa-circle-xmark'
                        : 'fa-circle-info'
                    }`}
                  ></i>
                  <span>{actionToast.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActionToast(null)}
                  className="w-5 h-5 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-[10px] cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Interactive Leaflet Map Component */}
            <InteractiveRouteMap
              currentGps={currentGpsPoint}
              routeConfig={routeConfig}
              stoppages={etaCalculation.stoppages}
              isStaleSignal={etaCalculation.isStaleSignal}
              staleSeconds={etaCalculation.staleSeconds}
              isPinDropActive={isPinDropActive}
              onTogglePinDrop={handleTogglePinDrop}
              onMapClickDropPin={handleMapClickDropPin}
              onAddStopAtCurrentGps={handleAddStopAtCurrentGps}
              onUpdateStoppageCoords={handleUpdateStoppageCoords}
              onEditStoppage={handleOpenEditStop}
              onDeleteStoppage={handleDeleteStoppage}
              onUpdateSchoolCoords={handleUpdateSchoolLocation}
              isSchoolPinMode={isSchoolPinMode}
              onToggleSchoolPinMode={() => setIsSchoolPinMode(!isSchoolPinMode)}
              focusedStoppage={focusedStoppage}
              driverName={activeTelemetry.driverName}
              driverPhone={activeTelemetry.driverPhone}
            />
          </div>
        </div>

        {/* TIMELINE SIDEBAR COLUMN (1 Col on lg) */}
        <div className="lg:col-span-1">
          <StoppageTimelineSidebar
            routeConfig={routeConfig}
            stoppages={etaCalculation.stoppages}
            passedCount={etaCalculation.passedCount}
            totalStudents={etaCalculation.totalStudents}
            isPinDropActive={isPinDropActive}
            onTogglePinDrop={handleTogglePinDrop}
            onResetToDefault={handleResetToDefault}
            onClearAllStoppages={handleClearAllStoppages}
            onAddStopAtCurrentGps={handleAddStopAtCurrentGps}
            onSelectStoppage={(stoppage) => setFocusedStoppage(stoppage)}
            onEditStoppage={handleOpenEditStop}
            onDeleteStoppage={handleDeleteStoppage}
            activeStoppageId={focusedStoppage?.id}
            selectedBusName={`वैन ${selectedBusId} (${activeTelemetry.driverName})`}
            activeRouteId={activeRouteId}
            onSelectRoute={handleSelectRoute}
            activeShift={activeShift}
            onSelectShift={handleSelectShift}
          />
        </div>
      </div>

      {/* 5. GOOGLE SHEET "BUS_TRACKING" VERIFICATION TABLE (Preserved 100%) */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <i className="fa-solid fa-table text-blue-900"></i>
              <span>Google Sheet 'Bus_Tracking' रिकॉर्ड्स</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              आपकी लिंक की गई Google Sheet के Bus_Tracking टैब से सीधे प्राप्त लाइव डेटा
            </p>
          </div>

          <button
            type="button"
            onClick={fetchSheetData}
            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
          >
            <i className={`fa-solid fa-rotate ${loadingSheet ? 'animate-spin' : ''}`}></i>
            <span>शीट पुनः लोड करें</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                <th className="py-2.5 px-4">Bus_ID</th>
                <th className="py-2.5 px-4">Driver_Name</th>
                <th className="py-2.5 px-4">Current_Location</th>
                <th className="py-2.5 px-4">Last_Updated</th>
                <th className="py-2.5 px-4 text-right">कार्रवाई</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {sheetBuses.map((b) => {
                const isCurrent = b.Bus_ID === selectedBusId;
                return (
                  <tr
                    key={b.Bus_ID}
                    className={`hover:bg-slate-50 transition-colors ${
                      isCurrent ? 'bg-blue-50/60 font-bold' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {b.Bus_ID}
                      {isCurrent && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-black">
                          चयनित
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {b.Driver_Name}
                      {String(b.Driver_Name || '').toLowerCase().includes('amjad') && (
                        <span className="ml-1.5 text-[10px] text-emerald-600 font-bold">
                          (मुख्य चालक)
                        </span>
                      )}
                      {isTestBusRecord(b.Bus_ID, b.Driver_Name) && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                          टेस्ट
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {b.Current_Location}
                    </td>
                    <td className="py-3 px-4 text-slate-500">
                      {b.Last_Updated}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedBusId(b.Bus_ID)}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-blue-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {isCurrent ? 'ट्रैक हो रहा है' : 'मैप पर देखें'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await deleteBusTrackingRecord(b.Bus_ID);
                            if (ok) {
                              setSheetBuses((prev) => {
                                const next = prev.filter((item) => item.Bus_ID !== b.Bus_ID);
                                if (selectedBusId === b.Bus_ID) {
                                  const nextReal = next.find((item) => !isTestBusRecord(item.Bus_ID, item.Driver_Name));
                                  setSelectedBusId(nextReal?.Bus_ID || next[0]?.Bus_ID || '');
                                }
                                return next;
                              });
                              setLiveTelemetry((prev) => {
                                const copy = { ...prev };
                                delete copy[b.Bus_ID];
                                return copy;
                              });
                            }
                          }}
                          title="यह पुराना / टेस्ट रिकॉर्ड हटाएं"
                          className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                        >
                          <i className="fa-solid fa-trash"></i>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* STOP CREATION & EDIT MODAL */}
      {tempPinCoords && (
        <StopCreationModal
          isOpen={isCreationModalOpen}
          onClose={() => {
            setIsCreationModalOpen(false);
            setTempPinCoords(null);
            setIsPinDropActive(false);
            setEditingStoppage(null);
          }}
          lat={tempPinCoords.lat}
          lng={tempPinCoords.lng}
          suggestedSequence={editingStoppage ? editingStoppage.sequence : stoppages.length + 1}
          activeShift={activeShift}
          editingStop={editingStoppage}
          totalStoppagesCount={stoppages.length}
          onSaveStop={handleSaveNewStop}
          onUpdateStop={handleUpdateStopDetails}
        />
      )}
    </div>
  );
};
