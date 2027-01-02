import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Student } from '../types';
import type { CustomRoutePath, RouteStoppage } from '../types/routeTracking';
import {
  DEFAULT_SCHOOL_COORDS,
  VanTelemetry,
  calculateDistanceKm,
  fetchRouteStopsFromApi,
  fetchTelemetryFromSharedApi,
  subscribeToBusUpdates,
} from '../utils/busTrackingService';
import {
  CUSTOM_ROUTE_UPDATED_EVENT,
  calculatePathDistanceKm,
  fetchCustomRoutePath,
  readCachedCustomRoute,
} from '../utils/customRoutePathHelper';
import { fetchRoadSnappingRoute } from '../utils/roadRoutingService';
import {
  getActiveSchoolLocation,
  syncSchoolLocationFromServer,
} from '../utils/schoolLocationService';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { buildManagerContactLinks } from '../utils/parentExtrasHelper';
import { isSpeechSupported, speakParentText, stopParentVoice } from '../utils/parentVoice';

const PARENT_VAN_VOICE_ALERT_KEY = 'evs_parent_van_voice_alert_v1';

interface ParentVanTrackingViewProps {
  student: Student;
  currentLang: 'en' | 'hi';
}

export const ParentVanTrackingView: React.FC<ParentVanTrackingViewProps> = ({
  student,
  currentLang,
}) => {
  const isEn = currentLang === 'en';
  const schoolCfg = useSchoolConfig();

  const [telemetryMap, setTelemetryMap] = useState<Record<string, VanTelemetry>>({});
  const [selectedBusId, setSelectedBusId] = useState<string>('');
  const [routeId, setRouteId] = useState<'route-1' | 'route-2'>('route-1');
  const [stops, setStops] = useState<RouteStoppage[]>([]);
  const [customRoute, setCustomRoute] = useState<CustomRoutePath | null>(() => readCachedCustomRoute('route-1'));
  const [mapStyle, setMapStyle] = useState<'streets' | 'satellite'>('streets');
  const [schoolCoords, setSchoolCoords] = useState<{ lat: number; lng: number }>(() => {
    const loc = getActiveSchoolLocation();
    return {
      lat: Number.isFinite(loc.lat) ? loc.lat : DEFAULT_SCHOOL_COORDS.lat,
      lng: Number.isFinite(loc.lng) ? loc.lng : DEFAULT_SCHOOL_COORDS.lng,
    };
  });
  const [routeInfo, setRouteInfo] = useState<{
    loading: boolean;
    source: 'custom' | 'road' | 'straight' | 'none';
    distanceKm: number;
  }>({ loading: false, source: 'none', distanceKm: 0 });
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [voiceAlertEnabled, setVoiceAlertEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PARENT_VAN_VOICE_ALERT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const speechSupported = useMemo(() => isSpeechSupported(), []);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const schoolMarkerRef = useRef<L.Marker | null>(null);
  const vanMarkerRef = useRef<L.Marker | null>(null);
  const stopLayerRef = useRef<L.LayerGroup | null>(null);
  const routeHaloRef = useRef<L.Polyline | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const isFallbackDashedRef = useRef<boolean>(false);
  const isCustomLineRef = useRef<boolean>(false);
  const isEmptyRouteLineRef = useRef<boolean>(false);
  const latestGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const fittedRouteKeyRef = useRef<string>('');
  const userManuallyPickedRouteRef = useRef<boolean>(false);
  const lastSpokenMilestoneRef = useRef<string>('');
  const prevOnlineRef = useRef<boolean | null>(null);

  const studentVillage = String(student['Village/rRoute'] || student.Village || '').trim();

  const managerContact = useMemo(
    () =>
      buildManagerContactLinks(
        schoolCfg.schoolPhone,
        isEn
          ? `Hello School Office, inquiry regarding school van for ${student.Student_Name} (${studentVillage || 'route'}).`
          : `नमस्ते स्कूल ऑफिस, ${student.Student_Name} (${studentVillage || 'वैन रूट'}) की स्कूल वैन के बारे में जानकारी चाहिए।`
      ),
    [schoolCfg.schoolPhone, student.Student_Name, studentVillage, isEn]
  );

  // Live telemetry load + WebSocket updates (NO driver phone numbers exposed in UI)
  useEffect(() => {
    let active = true;
    const loadTelemetry = async () => {
      try {
        const data = await fetchTelemetryFromSharedApi();
        if (!active) return;
        setTelemetryMap(data || {});
        const keys = Object.keys(data || {});
        if (keys.length > 0) {
          setSelectedBusId((prev) => (prev && data[prev] ? prev : keys[0]));
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    loadTelemetry();
    const poll = window.setInterval(loadTelemetry, 12000);
    const clock = window.setInterval(() => setNowMs(Date.now()), 10000);
    const unsub = subscribeToBusUpdates((msg: any) => {
      if (msg?.type === 'BUS_UPDATE' && msg?.telemetry?.busId) {
        const t = msg.telemetry as VanTelemetry;
        setTelemetryMap((prev) => ({ ...prev, [t.busId]: t }));
        setSelectedBusId((prev) => prev || t.busId);
      }
    });
    return () => {
      active = false;
      window.clearInterval(poll);
      window.clearInterval(clock);
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  // Load route stoppages & saved custom real road path for selected route
  useEffect(() => {
    let active = true;
    fetchRouteStopsFromApi(routeId)
      .then((res) => {
        if (active && Array.isArray(res)) {
          setStops([...res].sort((a, b) => (a.sequence || 0) - (b.sequence || 0)));
        }
      })
      .catch(() => {
        if (active) setStops([]);
      });
    setCustomRoute(readCachedCustomRoute(routeId));
    fetchCustomRoutePath(routeId)
      .then((found) => {
        if (active) setCustomRoute(found);
      })
      .catch(() => {});
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.routeId === routeId) {
        setCustomRoute(detail.path || null);
      }
    };
    window.addEventListener(CUSTOM_ROUTE_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(CUSTOM_ROUTE_UPDATED_EVENT, onUpdated);
    };
  }, [routeId]);

  // Keep school campus pin synced with the manager's saved location
  useEffect(() => {
    let active = true;
    syncSchoolLocationFromServer()
      .then((loc) => {
        if (active && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
          setSchoolCoords({ lat: loc.lat, lng: loc.lng });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Auto-switch to the route that contains the child's village/stop (only once, before manual tap)
  useEffect(() => {
    if (!studentVillage || userManuallyPickedRouteRef.current) return;
    let active = true;
    const norm = studentVillage.toLowerCase();
    const matchesVillage = (list: RouteStoppage[]) =>
      list.some(
        (s) =>
          (s.villageName && norm.includes(s.villageName.toLowerCase())) ||
          (s.name && s.name.toLowerCase().includes(norm)) ||
          (s.villageName && s.villageName.toLowerCase().includes(norm))
      );

    Promise.all([
      fetchRouteStopsFromApi('route-1').catch(() => [] as RouteStoppage[]),
      fetchRouteStopsFromApi('route-2').catch(() => [] as RouteStoppage[]),
    ]).then(([r1, r2]) => {
      if (!active || userManuallyPickedRouteRef.current) return;
      if (!matchesVillage(r1) && matchesVillage(r2)) {
        setRouteId('route-2');
      }
    });
    return () => {
      active = false;
    };
  }, [studentVillage]);

  const busList = useMemo(() => Object.values(telemetryMap), [telemetryMap]);
  const activeBus: VanTelemetry | null = useMemo(() => {
    if (selectedBusId && telemetryMap[selectedBusId]) return telemetryMap[selectedBusId];
    return busList[0] || null;
  }, [selectedBusId, telemetryMap, busList]);

  const matchedStop = useMemo(() => {
    if (!studentVillage || stops.length === 0) return null;
    const norm = studentVillage.toLowerCase();
    return (
      stops.find(
        (s) =>
          (s.villageName && norm.includes(s.villageName.toLowerCase())) ||
          (s.name && s.name.toLowerCase().includes(norm)) ||
          (s.villageName && s.villageName.toLowerCase().includes(norm))
      ) || null
    );
  }, [studentVillage, stops]);

  const liveStatus = useMemo(() => {
    if (!activeBus) return { isOnline: false, staleSec: 9999 };
    const ts = activeBus.lastTelemetryEpochMs || Date.parse(activeBus.lastServerSync || '') || 0;
    const staleSec = ts > 0 ? Math.max(0, Math.floor((nowMs - ts) / 1000)) : 9999;
    return {
      isOnline: staleSec <= 180,
      staleSec,
    };
  }, [activeBus, nowMs]);

  const etaToChildStop = useMemo(() => {
    if (!activeBus || !matchedStop) return null;
    const distKm = calculateDistanceKm(activeBus.latitude, activeBus.longitude, matchedStop.lat, matchedStop.lng);
    const avgSpeed = activeBus.speed && activeBus.speed >= 8 ? Math.min(activeBus.speed, 45) : 22;
    const etaMin = Math.max(1, Math.round((distKm / avgSpeed) * 60));
    return { distKm, etaMin };
  }, [activeBus, matchedStop]);

  // Build crisp spoken live van status message for manual button
  const buildSpokenVanSummary = () => {
    const childName = student.Student_Name || (isEn ? 'your child' : 'आपके बच्चे');
    const stopName = matchedStop?.name || studentVillage;
    if (!activeBus || !liveStatus.isOnline) {
      if (isEn) {
        return matchedStop?.morningTime
          ? `The school van live signal is currently offline for ${childName}. Scheduled stop time for ${stopName} is ${matchedStop.morningTime}.`
          : `The school van live signal is currently offline for ${childName}. Please check again shortly or call the school manager.`;
      }
      return matchedStop?.morningTime
        ? `अभी ${childName} की स्कूल वैन का लाइव सिग्नल बंद है। ${stopName} स्टॉप का निर्धारित समय ${matchedStop.morningTime} है।`
        : `अभी ${childName} की स्कूल वैन का लाइव सिग्नल बंद है। कृपया थोड़ी देर बाद फिर देखें या स्कूल मैनेजर से संपर्क करें।`;
    }

    const speed = Math.round(activeBus.speed || 0);
    if (etaToChildStop && stopName) {
      if (etaToChildStop.distKm <= 0.25) {
        return isEn
          ? `The school van has nearly arrived at ${stopName}. Please be ready with ${childName}.`
          : `स्कूल वैन अभी ${stopName} स्टॉप के बिल्कुल पास पहुँच गई है। कृपया ${childName} को तैयार रखें।`;
      }
      const distStr = etaToChildStop.distKm.toFixed(1);
      return isEn
        ? `School van is live and running at ${speed} kilometers per hour. It is about ${distStr} kilometers from ${stopName} and should arrive in around ${etaToChildStop.etaMin} minutes.`
        : `स्कूल वैन अभी लाइव है और ${speed} किलोमीटर प्रति घंटे की रफ्तार से चल रही है। यह ${stopName} से लगभग ${distStr} किलोमीटर दूर है और करीब ${etaToChildStop.etaMin} मिनट में पहुँचेगी।`;
    }

    const distFromSchool = calculateDistanceKm(activeBus.latitude, activeBus.longitude, schoolCoords.lat, schoolCoords.lng);
    return isEn
      ? `School van is live and moving at ${speed} kilometers per hour. It is currently ${distFromSchool.toFixed(1)} kilometers from the school campus.`
      : `स्कूल वैन अभी लाइव है और ${speed} किलोमीटर प्रति घंटे की रफ्तार से चल रही है। यह अभी स्कूल से लगभग ${distFromSchool.toFixed(1)} किलोमीटर दूर है।`;
  };

  const handleToggleSpeakVanStatus = () => {
    if (isSpeaking) {
      stopParentVoice();
      setIsSpeaking(false);
      return;
    }
    const text = buildSpokenVanSummary();
    speakParentText(text, {
      lang: currentLang,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleToggleVoiceAlert = () => {
    setVoiceAlertEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PARENT_VAN_VOICE_ALERT_KEY, next ? '1' : '0');
      } catch {}
      if (next) {
        lastSpokenMilestoneRef.current = '';
        speakParentText(
          isEn
            ? 'Van voice alert is now enabled. You will hear an alert when the van is near your stop.'
            : 'वैन वॉइस अलर्ट चालू हो गया है। वैन आपके स्टॉप के पास आने पर बोलकर सूचना मिलेगी।',
          {
            lang: currentLang,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
            onError: () => setIsSpeaking(false),
          }
        );
      } else {
        stopParentVoice();
        setIsSpeaking(false);
      }
      return next;
    });
  };

  // Opt-in automatic milestone voice alerts while this screen stays open
  useEffect(() => {
    if (!voiceAlertEnabled || !speechSupported) {
      prevOnlineRef.current = liveStatus.isOnline;
      return;
    }

    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = liveStatus.isOnline;

    if (wasOnline === true && !liveStatus.isOnline) {
      if (lastSpokenMilestoneRef.current !== 'offline') {
        lastSpokenMilestoneRef.current = 'offline';
        speakParentText(
          isEn
            ? 'Notice: the school van live signal just went offline.'
            : 'ध्यान दें, स्कूल वैन का लाइव सिग्नल अभी बंद हो गया है।',
          {
            lang: currentLang,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
            onError: () => setIsSpeaking(false),
          }
        );
      }
      return;
    }

    if (!liveStatus.isOnline || !etaToChildStop) return;
    const stopName = matchedStop?.name || studentVillage || (isEn ? 'your stop' : 'आपके स्टॉप');

    if (etaToChildStop.distKm <= 0.25 && lastSpokenMilestoneRef.current !== 'arrived') {
      lastSpokenMilestoneRef.current = 'arrived';
      speakParentText(
        isEn
          ? `Attention! The school van has nearly arrived at ${stopName}.`
          : `ध्यान दें! स्कूल वैन अब ${stopName} के बिल्कुल पास पहुँच गई है।`,
        {
          lang: currentLang,
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        }
      );
    } else if (etaToChildStop.etaMin <= 5 && lastSpokenMilestoneRef.current !== 'near5' && lastSpokenMilestoneRef.current !== 'arrived') {
      lastSpokenMilestoneRef.current = 'near5';
      speakParentText(
        isEn
          ? `Attention! The school van is about ${etaToChildStop.etaMin} minutes away from ${stopName}.`
          : `ध्यान दें! स्कूल वैन अब ${stopName} से लगभग ${etaToChildStop.etaMin} मिनट दूर है।`,
        {
          lang: currentLang,
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        }
      );
    } else if (etaToChildStop.etaMin > 8) {
      lastSpokenMilestoneRef.current = '';
    }
  }, [voiceAlertEnabled, speechSupported, liveStatus.isOnline, etaToChildStop, matchedStop?.name, studentVillage, isEn, currentLang]);

  // Stop speech cleanly if parent leaves Van Tracking
  useEffect(() => {
    return () => {
      stopParentVoice();
    };
  }, []);

  // Keep latest valid bus GPS for 0-stop fallback routing
  useEffect(() => {
    if (activeBus && Number.isFinite(activeBus.latitude) && Number.isFinite(activeBus.longitude)) {
      latestGpsRef.current = { lat: activeBus.latitude, lng: activeBus.longitude };
    }
  }, [activeBus]);

  // Helper to fit full route + school + van nicely in viewport
  const fitFullRouteView = () => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = L.latLngBounds([[schoolCoords.lat, schoolCoords.lng]]);
    if (routeLineRef.current) {
      const lineBounds = routeLineRef.current.getBounds();
      if (lineBounds.isValid()) bounds.extend(lineBounds);
    }
    stops.forEach((s) => {
      if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
        bounds.extend([s.lat, s.lng]);
      }
    });
    if (activeBus && Number.isFinite(activeBus.latitude) && Number.isFinite(activeBus.longitude)) {
      bounds.extend([activeBus.latitude, activeBus.longitude]);
    }
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: true });
    }
  };

  // Initialize Leaflet read-only map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [schoolCoords.lat, schoolCoords.lng],
      zoom: 13,
      zoomControl: true,
    });
    const layer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    tileRef.current = layer;
    stopLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    setMapReady(true);

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      schoolMarkerRef.current = null;
      vanMarkerRef.current = null;
      stopLayerRef.current = null;
      routeHaloRef.current = null;
      routeLineRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Keep School Campus marker synced with latest saved schoolCoords
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const schoolIcon = L.divIcon({
      className: '',
      html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
        <div style="width:32px;height:32px;border-radius:10px;background:#0c2340;color:#fbbf24;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;box-shadow:0 3px 10px rgba(0,0,0,0.38);">S</div>
        <div style="background:#0c2340;color:#fde68a;padding:1px 6px;border-radius:5px;font-size:9px;font-weight:800;white-space:nowrap;margin-top:2px;box-shadow:0 2px 5px rgba(0,0,0,0.25);">स्कूल</div>
      </div>`,
      iconSize: [60, 48],
      iconAnchor: [30, 16],
    });
    if (schoolMarkerRef.current) {
      schoolMarkerRef.current.setLatLng([schoolCoords.lat, schoolCoords.lng]).setIcon(schoolIcon);
    } else {
      schoolMarkerRef.current = L.marker([schoolCoords.lat, schoolCoords.lng], {
        icon: schoolIcon,
        zIndexOffset: 900,
      })
        .addTo(map)
        .bindPopup(schoolCfg.schoolDisplayName || 'School');
    }
  }, [schoolCoords, mapReady, schoolCfg.schoolDisplayName]);

  // Switch tile style without resetting route geometry
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const url =
      mapStyle === 'satellite'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    tileRef.current = L.tileLayer(url, {
      maxZoom: mapStyle === 'satellite' ? 21 : 19,
    }).addTo(map);
  }, [mapStyle, mapReady]);

  // Stable signature so GPS ticks & map style switches don't re-query OSRM unnecessarily
  const sortedStopsSignature = useMemo(
    () =>
      [...stops]
        .sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
        .map((s) => `${s.id}:${s.sequence}:${Number(s.lat).toFixed(5)},${Number(s.lng).toFixed(5)}`)
        .join('|'),
    [stops]
  );

  // Quantize GPS cell only when route has 0 saved stoppages
  const emptyRouteGpsCell =
    stops.length === 0 && activeBus && Number.isFinite(activeBus.latitude) && Number.isFinite(activeBus.longitude)
      ? `${Math.round(activeBus.latitude / 0.0015)},${Math.round(activeBus.longitude / 0.0015)}`
      : stops.length === 0
      ? 'no-gps'
      : 'fixed-stops';

  // Draw the EXACT same road-snapped / custom route line with halo as Manager Portal
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    let alive = true;

    const clearRouteLines = () => {
      if (routeHaloRef.current) {
        routeHaloRef.current.remove();
        routeHaloRef.current = null;
      }
      if (routeLineRef.current) {
        routeLineRef.current.remove();
        routeLineRef.current = null;
      }
    };

    const drawStyledLine = (
      coords: [number, number][],
      opts: { isCustom: boolean; isSnapped: boolean; isEmpty: boolean }
    ) => {
      clearRouteLines();
      if (coords.length < 2) return;

      isCustomLineRef.current = opts.isCustom;
      isFallbackDashedRef.current = !opts.isCustom && !opts.isSnapped;
      isEmptyRouteLineRef.current = opts.isEmpty;

      const haloColor = opts.isCustom
        ? '#000000'
        : mapStyle === 'satellite'
        ? '#000000'
        : '#0c2340';
      const haloWeight = mapStyle === 'satellite' ? 10 : 8;
      const haloOpacity = mapStyle === 'satellite' ? 0.85 : 0.35;

      routeHaloRef.current = L.polyline(coords, {
        color: haloColor,
        weight: haloWeight,
        opacity: haloOpacity,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);

      const lineColor = opts.isCustom
        ? '#10b981'
        : !opts.isSnapped
        ? '#f59e0b'
        : opts.isEmpty
        ? '#10b981'
        : mapStyle === 'satellite'
        ? '#00e5ff'
        : '#2563eb';

      routeLineRef.current = L.polyline(coords, {
        color: lineColor,
        weight: opts.isCustom ? 5.5 : 5,
        opacity: 1,
        dashArray: opts.isCustom || opts.isSnapped ? undefined : '8, 8',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);

      // Fit full route once per routeId + line mode so arriving stops/custom routes frame cleanly
      const fitKey = `${routeId}:${opts.isCustom ? 'custom' : opts.isEmpty ? 'empty' : 'stops'}`;
      if (fittedRouteKeyRef.current !== fitKey) {
        fittedRouteKeyRef.current = fitKey;
        window.setTimeout(() => {
          if (alive) fitFullRouteView();
        }, 120);
      }
    };

    const buildRouteLine = async () => {
      // Priority 1: Saved custom route recorded by Driver / drawn by Manager
      if (customRoute && Array.isArray(customRoute.coordinates) && customRoute.coordinates.length >= 2) {
        const km = customRoute.distanceKm || calculatePathDistanceKm(customRoute.coordinates);
        drawStyledLine(customRoute.coordinates, { isCustom: true, isSnapped: true, isEmpty: false });
        setRouteInfo({ loading: false, source: 'custom', distanceKm: Math.round(km * 10) / 10 });
        return;
      }

      const sortedStops = [...stops]
        .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
        .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
      const isEmptyRoute = sortedStops.length === 0;
      const gpsFallback = latestGpsRef.current;

      const forwardWaypoints: Array<{ lat: number; lng: number }> = isEmptyRoute
        ? gpsFallback
          ? [{ lat: schoolCoords.lat, lng: schoolCoords.lng }, gpsFallback]
          : []
        : [
            { lat: schoolCoords.lat, lng: schoolCoords.lng },
            ...sortedStops.map((s) => ({ lat: s.lat, lng: s.lng })),
          ];

      if (forwardWaypoints.length < 2) {
        clearRouteLines();
        setRouteInfo({ loading: false, source: 'none', distanceKm: 0 });
        return;
      }

      setRouteInfo((prev) => ({ ...prev, loading: true }));
      const roadResult = await fetchRoadSnappingRoute(forwardWaypoints);
      if (!alive) return;

      const displayCoords: [number, number][] = isEmptyRoute
        ? roadResult.roadCoordinates
        : [...roadResult.roadCoordinates, ...[...roadResult.roadCoordinates].reverse()];
      const snapped = Boolean(roadResult.isSnappedToRoad);
      drawStyledLine(displayCoords, { isCustom: false, isSnapped: snapped, isEmpty: isEmptyRoute });
      setRouteInfo({
        loading: false,
        source: snapped ? 'road' : 'straight',
        distanceKm: Math.round((roadResult.distanceKm || 0) * 10) / 10,
      });
    };

    buildRouteLine();
    return () => {
      alive = false;
    };
  }, [customRoute, sortedStopsSignature, emptyRouteGpsCell, schoolCoords.lat, schoolCoords.lng, routeId, mapReady]);

  // Smoothly update polyline color/halo when switching Street ↔ Satellite
  useEffect(() => {
    if (routeHaloRef.current) {
      routeHaloRef.current.setStyle({
        color: isCustomLineRef.current || mapStyle === 'satellite' ? '#000000' : '#0c2340',
        weight: mapStyle === 'satellite' ? 10 : 8,
        opacity: mapStyle === 'satellite' ? 0.85 : 0.35,
      });
    }
    if (routeLineRef.current) {
      const color = isCustomLineRef.current
        ? '#10b981'
        : isFallbackDashedRef.current
        ? '#f59e0b'
        : isEmptyRouteLineRef.current
        ? '#10b981'
        : mapStyle === 'satellite'
        ? '#00e5ff'
        : '#2563eb';
      routeLineRef.current.setStyle({ color });
    }
  }, [mapStyle]);

  // Update stop markers with crisp name tags (matching Manager Portal)
  useEffect(() => {
    if (!mapReady || !stopLayerRef.current) return;
    stopLayerRef.current.clearLayers();
    stops.forEach((s, idx) => {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
      const isChildStop = matchedStop?.id === s.id;
      const bg = isChildStop ? '#f59e0b' : '#0284c7';
      const fg = isChildStop ? '#0c2340' : '#ffffff';
      const stopIcon = L.divIcon({
        className: '',
        html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
          <div style="width:${isChildStop ? 32 : 28}px;height:${isChildStop ? 32 : 28}px;border-radius:999px;background:${bg};color:${fg};border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;box-shadow:0 3px 10px rgba(0,0,0,0.3);">#${idx + 1}</div>
          <div style="background:${isChildStop ? '#92400e' : 'rgba(12,35,64,0.92)'};color:#fff;padding:1.5px 6px;border-radius:5px;font-size:10px;font-weight:800;white-space:nowrap;margin-top:2px;box-shadow:0 2px 5px rgba(0,0,0,0.25);max-width:130px;overflow:hidden;text-overflow:ellipsis;">${s.name}</div>
        </div>`,
        iconSize: [110, 54],
        iconAnchor: [55, isChildStop ? 16 : 14],
      });
      L.marker([s.lat, s.lng], { icon: stopIcon })
        .addTo(stopLayerRef.current!)
        .bindPopup(
          `<b>#${idx + 1} ${s.name}</b>${s.morningTime ? `<br/>${isEn ? 'Time' : 'समय'}: ${s.morningTime}` : ''}${
            isChildStop ? `<br/><span style="color:#b45309;font-weight:700;">★ ${isEn ? 'Your child stop' : 'आपके बच्चे का स्टॉप'}</span>` : ''
          }`
        );
    });
  }, [stops, matchedStop, mapReady, isEn]);

  // Update live van marker smoothly (without stealing user's map pan on every poll!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (activeBus && Number.isFinite(activeBus.latitude) && Number.isFinite(activeBus.longitude)) {
      const isAtSchool =
        Math.abs(activeBus.latitude - schoolCoords.lat) < 0.00025 &&
        Math.abs(activeBus.longitude - schoolCoords.lng) < 0.00025;
      const vanLatLng: [number, number] = isAtSchool
        ? [activeBus.latitude + 0.00035, activeBus.longitude + 0.00035]
        : [activeBus.latitude, activeBus.longitude];
      const vanIcon = L.divIcon({
        className: '',
        html: `<div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
          ${liveStatus.isOnline ? '<div style="position:absolute;width:54px;height:54px;border-radius:9999px;background:rgba(16,185,129,0.28);animation:ping 1.8s infinite;"></div>' : ''}
          <div style="position:relative;width:38px;height:38px;border-radius:12px;background:${liveStatus.isOnline ? '#059669' : '#64748b'};color:#facc15;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:17px;box-shadow:0 4px 14px rgba(0,0,0,0.42);">
            <i class="fa-solid fa-van-shuttle"></i>
          </div>
        </div>`,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      });
      if (vanMarkerRef.current) {
        vanMarkerRef.current.setLatLng(vanLatLng).setIcon(vanIcon);
      } else {
        vanMarkerRef.current = L.marker(vanLatLng, { icon: vanIcon, zIndexOffset: 1000 })
          .addTo(map)
          .bindPopup(`<b>${activeBus.busId}</b>`);
      }
    }
  }, [activeBus, liveStatus.isOnline, schoolCoords.lat, schoolCoords.lng, mapReady]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-[#0c2340] text-white rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-400 text-[#0c2340] flex items-center justify-center text-lg shrink-0">
            <i className="fa-solid fa-van-shuttle" aria-hidden="true"></i>
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-black text-amber-300">
              {isEn ? 'Live School Van Tracking' : 'लाइव स्कूल वैन / बस लोकेशन'}
            </h3>
            <p className="text-xs text-blue-100 mt-0.5">
              {student.Student_Name}
              {studentVillage ? ` · ${isEn ? 'Stop/Village:' : 'गाँव/स्टॉप:'} ${studentVillage}` : ''}
            </p>
          </div>
        </div>

        {/* Voice Update + Strictly Manager / School Office contact ONLY — never driver or teacher phone */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {speechSupported && (
            <>
              <button
                type="button"
                onClick={handleToggleSpeakVanStatus}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-all ${
                  isSpeaking
                    ? 'bg-amber-400 text-[#0c2340] shadow-sm'
                    : 'bg-white/15 hover:bg-white/25 text-amber-200 border border-amber-300/40'
                }`}
                title={isEn ? 'Hear live van status aloud' : 'वैन का लाइव स्टेटस बोलकर सुनें'}
              >
                <i className={`fa-solid ${isSpeaking ? 'fa-stop' : 'fa-volume-high'}`} aria-hidden="true"></i>
                <span>
                  {isSpeaking
                    ? isEn ? 'Stop' : 'रोकें'
                    : isEn ? 'Listen Status' : 'बोलकर सुनें'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleToggleVoiceAlert}
                className={`px-2.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1 cursor-pointer transition-all border ${
                  voiceAlertEnabled
                    ? 'bg-emerald-500/25 border-emerald-300/60 text-emerald-100'
                    : 'bg-white/10 hover:bg-white/20 border-white/20 text-slate-200'
                }`}
                title={
                  isEn
                    ? 'Auto speak alert when van nears your stop (while app is open)'
                    : 'ऐप खुला होने पर वैन पास आने की बोलकर सूचना (चालू/बंद)'
                }
              >
                <i className={`fa-solid ${voiceAlertEnabled ? 'fa-bell' : 'fa-bell-slash'} text-[11px]`} aria-hidden="true"></i>
                <span className="hidden sm:inline">
                  {voiceAlertEnabled
                    ? isEn ? 'Auto Alert ON' : 'ऑटो अलर्ट चालू'
                    : isEn ? 'Auto Alert' : 'ऑटो अलर्ट'}
                </span>
              </button>
            </>
          )}
          {managerContact && (
            <>
              <a
                href={managerContact.telHref}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                <i className="fa-solid fa-phone" aria-hidden="true"></i>
                <span>{isEn ? 'Call Manager' : 'मैनेजर को कॉल'}</span>
              </a>
              <a
                href={managerContact.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                <i className="fa-brands fa-whatsapp text-emerald-300 text-sm" aria-hidden="true"></i>
                <span>{isEn ? 'WhatsApp' : 'WhatsApp'}</span>
              </a>
            </>
          )}
        </div>
      </div>

      {/* Bus Selector + Route Selector + Live Status */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold text-slate-500">{isEn ? 'Live Status' : 'लाइव स्थिति'}</div>
            <div className={`font-black text-sm mt-0.5 ${liveStatus.isOnline ? 'text-emerald-700' : 'text-slate-600'}`}>
              {loading
                ? isEn ? 'Checking...' : 'जाँच हो रही है...'
                : liveStatus.isOnline
                ? isEn ? 'Live Signal Active' : 'लाइव सिग्नल चालू'
                : isEn ? 'Currently Offline' : 'अभी वैन ऑफ़लाइन है'}
            </div>
          </div>
          {activeBus && (
            <span className="text-xs font-black text-[#0c2340] tabular-nums">
              {Math.round(activeBus.speed || 0)} km/h
            </span>
          )}
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[11px] font-semibold text-slate-500">{isEn ? 'Estimated Arrival (ETA)' : 'आपके स्टॉप पर पहुँच'}</div>
          <div className="font-black text-sm text-[#0c2340] mt-0.5 tabular-nums">
            {etaToChildStop && liveStatus.isOnline
              ? isEn
                ? `~${etaToChildStop.etaMin} min (${etaToChildStop.distKm} km)`
                : `~${etaToChildStop.etaMin} मिनट (${etaToChildStop.distKm} km)`
              : matchedStop?.morningTime
              ? `${matchedStop.morningTime}`
              : isEn
              ? 'Waiting for live GPS'
              : 'लाइव लोकेशन की प्रतीक्षा'}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(['route-1', 'route-2'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  userManuallyPickedRouteRef.current = true;
                  fittedRouteKeyRef.current = '';
                  setRouteId(r);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  routeId === r ? 'bg-[#0c2340] text-amber-300' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {r === 'route-1' ? (isEn ? 'Route 1' : 'रूट 1') : isEn ? 'Route 2' : 'रूट 2'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={fitFullRouteView}
              className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
              title={isEn ? 'Fit full route' : 'पूरा रूट देखें'}
            >
              <i className="fa-solid fa-expand text-[10px]" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              onClick={() => setMapStyle((s) => (s === 'streets' ? 'satellite' : 'streets'))}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
            >
              {mapStyle === 'streets' ? (isEn ? 'Satellite' : 'सैटेलाइट') : isEn ? 'Map' : 'मैप'}
            </button>
          </div>
        </div>
      </div>

      {busList.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {busList.map((b) => (
            <button
              key={b.busId}
              type="button"
              onClick={() => setSelectedBusId(b.busId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                activeBus?.busId === b.busId
                  ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {b.busId}
            </button>
          ))}
        </div>
      )}

      {/* Read-Only Leaflet Map */}
      <div className="rounded-2xl overflow-hidden border border-slate-200 shadow-xs bg-slate-100">
        <div ref={mapContainerRef} className="w-full h-[320px] sm:h-[380px] z-0" />
        {(routeInfo.loading || routeInfo.source !== 'none') && (
          <div className="px-3 py-2 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 font-bold text-slate-700">
              <span
                className={`inline-block w-4 h-1 rounded-full ${
                  routeInfo.source === 'custom'
                    ? 'bg-emerald-500'
                    : routeInfo.source === 'road'
                    ? mapStyle === 'satellite'
                      ? 'bg-cyan-400'
                      : 'bg-blue-600'
                    : routeInfo.source === 'straight'
                    ? 'bg-amber-500'
                    : 'bg-slate-300'
                }`}
              />
              <span>
                {routeInfo.loading
                  ? isEn ? 'Loading real road route...' : 'सड़क रूट लाइन लोड हो रही है...'
                  : routeInfo.source === 'custom'
                  ? isEn ? 'Saved Road Route' : 'सेव किया गया असली रूट'
                  : routeInfo.source === 'road'
                  ? isEn ? 'Real Road Route Line' : 'असली सड़क रूट लाइन'
                  : isEn ? 'Estimated Direct Line' : 'अनुमानित सीधी लाइन'}
              </span>
              {routeInfo.distanceKm > 0 && !routeInfo.loading && (
                <span className="text-slate-500 font-semibold tabular-nums">
                  · {routeInfo.distanceKm} km
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={fitFullRouteView}
              className="text-blue-700 hover:text-blue-900 font-extrabold cursor-pointer"
            >
              {isEn ? 'Fit Full Route' : 'पूरा रूट देखें'}
            </button>
          </div>
        )}
      </div>

      {/* Stoppage Timeline */}
      {stops.length > 0 && (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-2">
          <div className="text-xs font-black text-slate-900">
            {isEn ? 'Route Stops Schedule' : 'रूट स्टॉपेज सूची'} ({stops.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {stops.map((s, idx) => {
              const isMine = matchedStop?.id === s.id;
              return (
                <div
                  key={s.id}
                  className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    isMine
                      ? 'bg-amber-50 border-amber-400 text-amber-950 font-bold'
                      : 'bg-white border-slate-200 text-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${
                        isMine ? 'bg-amber-500 text-slate-950' : 'bg-blue-100 text-blue-900'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate">{s.name}</span>
                  </div>
                  <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                    {s.morningTime || s.scheduledTime || ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        {isEn
          ? 'Note: For any transport issue or delay query, please contact the School Manager / Office using the button above.'
          : 'नोट: वैन या समय से जुड़ी किसी भी जानकारी के लिए ऊपर दिए बटन से केवल स्कूल मैनेजर / ऑफिस से संपर्क करें।'}
      </p>
    </div>
  );
};

export default ParentVanTrackingView;
