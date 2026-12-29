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
  fetchCustomRoutePath,
  readCachedCustomRoute,
} from '../utils/customRoutePathHelper';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { buildManagerContactLinks } from '../utils/parentExtrasHelper';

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
  const [loading, setLoading] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const vanMarkerRef = useRef<L.Marker | null>(null);
  const stopLayerRef = useRef<L.LayerGroup | null>(null);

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

  // Initialize Leaflet read-only map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const initialLat = activeBus?.latitude || DEFAULT_SCHOOL_COORDS.lat;
    const initialLng = activeBus?.longitude || DEFAULT_SCHOOL_COORDS.lng;
    const map = L.map(mapContainerRef.current, {
      center: [initialLat, initialLng],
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

    // School Campus marker
    const schoolIcon = L.divIcon({
      className: '',
      html: '<div style="width:30px;height:30px;border-radius:10px;background:#0c2340;color:#fbbf24;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;box-shadow:0 3px 8px rgba(0,0,0,0.35);">S</div>',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    L.marker([DEFAULT_SCHOOL_COORDS.lat, DEFAULT_SCHOOL_COORDS.lng], { icon: schoolIcon })
      .addTo(map)
      .bindPopup(schoolCfg.schoolDisplayName || 'School');

    return () => {
      map.remove();
      mapRef.current = null;
      vanMarkerRef.current = null;
      stopLayerRef.current = null;
    };
  }, []);

  // Switch tile style
  useEffect(() => {
    if (!mapRef.current) return;
    if (tileRef.current) {
      mapRef.current.removeLayer(tileRef.current);
    }
    const url =
      mapStyle === 'satellite'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    tileRef.current = L.tileLayer(url, {
      maxZoom: mapStyle === 'satellite' ? 20 : 19,
    }).addTo(mapRef.current);
  }, [mapStyle]);

  // Update van marker & stop markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (stopLayerRef.current) {
      stopLayerRef.current.clearLayers();
      const polylinePoints: [number, number][] = [];
      stops.forEach((s, idx) => {
        if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
        polylinePoints.push([s.lat, s.lng]);
        const isChildStop = matchedStop?.id === s.id;
        const stopIcon = L.divIcon({
          className: '',
          html: `<div style="width:${isChildStop ? 28 : 22}px;height:${isChildStop ? 28 : 22}px;border-radius:999px;background:${isChildStop ? '#f59e0b' : '#2563eb'};color:${isChildStop ? '#0c2340' : '#fff'};border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${idx + 1}</div>`,
          iconSize: [isChildStop ? 28 : 22, isChildStop ? 28 : 22],
          iconAnchor: [isChildStop ? 14 : 11, isChildStop ? 14 : 11],
        });
        L.marker([s.lat, s.lng], { icon: stopIcon })
          .addTo(stopLayerRef.current!)
          .bindPopup(`<b>${s.name}</b>${s.morningTime ? `<br/>${s.morningTime}` : ''}`);
      });
      if (customRoute && Array.isArray(customRoute.coordinates) && customRoute.coordinates.length >= 2) {
        L.polyline(customRoute.coordinates, { color: '#000000', weight: 7, opacity: 0.25 }).addTo(stopLayerRef.current);
        L.polyline(customRoute.coordinates, { color: '#059669', weight: 4.5, opacity: 0.95 }).addTo(stopLayerRef.current);
      } else if (polylinePoints.length >= 2) {
        L.polyline(polylinePoints, { color: '#1d4ed8', weight: 4, opacity: 0.7 }).addTo(stopLayerRef.current);
      }
    }

    if (activeBus && Number.isFinite(activeBus.latitude) && Number.isFinite(activeBus.longitude)) {
      const vanIcon = L.divIcon({
        className: '',
        html: `<div style="width:36px;height:36px;border-radius:12px;background:${liveStatus.isOnline ? '#059669' : '#64748b'};color:#fff;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:16px;box-shadow:0 4px 12px rgba(0,0,0,0.4);">🚐</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });
      if (vanMarkerRef.current) {
        vanMarkerRef.current.setLatLng([activeBus.latitude, activeBus.longitude]).setIcon(vanIcon);
      } else {
        vanMarkerRef.current = L.marker([activeBus.latitude, activeBus.longitude], { icon: vanIcon })
          .addTo(map)
          .bindPopup(`<b>${activeBus.busId}</b>`);
      }
      map.setView([activeBus.latitude, activeBus.longitude], Math.max(map.getZoom(), 13), { animate: true });
    }
  }, [activeBus, stops, customRoute, matchedStop, liveStatus.isOnline]);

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

        {/* Strictly Manager / School Office contact ONLY — never driver or teacher phone */}
        {managerContact && (
          <div className="flex items-center gap-2 shrink-0">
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
          </div>
        )}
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
                onClick={() => setRouteId(r)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  routeId === r ? 'bg-[#0c2340] text-amber-300' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {r === 'route-1' ? (isEn ? 'Route 1' : 'रूट 1') : isEn ? 'Route 2' : 'रूट 2'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMapStyle((s) => (s === 'streets' ? 'satellite' : 'streets'))}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
          >
            {mapStyle === 'streets' ? (isEn ? 'Satellite' : 'सैटेलाइट') : isEn ? 'Map' : 'मैप'}
          </button>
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
