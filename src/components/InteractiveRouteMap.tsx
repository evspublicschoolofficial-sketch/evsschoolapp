import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { RouteStoppage, RouteConfig, GpsPoint, CustomRoutePath } from '../types/routeTracking';
import { fetchRoadSnappingRoute } from '../utils/roadRoutingService';
import {
  CUSTOM_ROUTE_UPDATED_EVENT,
  calculatePathDistanceKm,
  deleteCustomRoutePath,
  estimateRouteBytes,
  fetchCustomRoutePath,
  readCachedCustomRoute,
  saveCustomRoutePath,
} from '../utils/customRoutePathHelper';

export type MapStyleMode = 'satellite' | 'streets' | 'dark';

export const MAP_TILE_CONFIGS: Record<
  MapStyleMode,
  { name: string; shortName: string; icon: string; url: string; options: L.TileLayerOptions }
> = {
  satellite: {
    name: 'गूगल सैटेलाइट (Google Satellite HD)',
    shortName: 'सैटेलाइट',
    icon: 'fa-satellite',
    url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    options: {
      maxZoom: 21,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      attribution: '&copy; Google Satellite Imagery with Roads & Places',
    },
  },
  streets: {
    name: 'सड़क मैप (Street Map)',
    shortName: 'सड़क',
    icon: 'fa-map',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
  dark: {
    name: 'कॉकपिट नाइट (Dark Cockpit HUD)',
    shortName: 'डार्क HUD',
    icon: 'fa-moon',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    options: {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; CARTO Dark Matter',
    },
  },
};

interface InteractiveRouteMapProps {
  currentGps: GpsPoint;
  routeConfig: RouteConfig;
  stoppages: RouteStoppage[];
  isStaleSignal: boolean;
  staleSeconds: number;
  isPinDropActive: boolean;
  onTogglePinDrop: () => void;
  onMapClickDropPin: (lat: number, lng: number) => void;
  onAddStopAtCurrentGps?: () => void;
  onUpdateStoppageCoords: (stopId: string, lat: number, lng: number) => void;
  onEditStoppage?: (stoppage: RouteStoppage) => void;
  onDeleteStoppage: (stopId: string) => void;
  onUpdateSchoolCoords?: (lat: number, lng: number) => void;
  isSchoolPinMode?: boolean;
  onToggleSchoolPinMode?: () => void;
  focusedStoppage?: RouteStoppage | null;
  driverName?: string;
  driverPhone?: string;
}

export const InteractiveRouteMap: React.FC<InteractiveRouteMapProps> = ({
  currentGps,
  routeConfig,
  stoppages,
  isStaleSignal,
  staleSeconds,
  isPinDropActive,
  onTogglePinDrop,
  onMapClickDropPin,
  onAddStopAtCurrentGps,
  onUpdateStoppageCoords,
  onEditStoppage,
  onDeleteStoppage,
  onUpdateSchoolCoords,
  isSchoolPinMode = false,
  onToggleSchoolPinMode,
  focusedStoppage,
  driverName = 'Driver',
  driverPhone = '',
}) => {
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const vanMarkerRef = useRef<L.Marker | null>(null);
  const lastMarkerStateRef = useRef<{ speed: string; heading: number } | null>(null);
  const schoolMarkerRef = useRef<L.Marker | null>(null);
  const stoppageMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const routeHaloPolylineRef = useRef<L.Polyline | null>(null);
  const drawPreviewLineRef = useRef<L.Polyline | null>(null);
  const drawMarkersLayerRef = useRef<L.LayerGroup | null>(null);
  const tempPinMarkerRef = useRef<L.Marker | null>(null);
  const activeTileLayerRef = useRef<L.TileLayer | null>(null);

  // Satellite view by default!
  const [mapStyle, setMapStyle] = useState<MapStyleMode>(() => {
    try {
      return (localStorage.getItem('evs_preferred_map_style') as MapStyleMode) || 'satellite';
    } catch {
      return 'satellite';
    }
  });

  const [followVan, setFollowVan] = useState<boolean>(true);
  const [mapInitialized, setMapInitialized] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Toggle fullscreen mode
  const toggleFullscreen = useCallback(() => {
    if (!mapWrapperRef.current) return;
    if (!document.fullscreenElement) {
      mapWrapperRef.current.requestFullscreen().catch(() => {
        setIsFullscreen((prev) => !prev);
      });
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
      }, 200);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Real road snapping metrics + saved custom route / manual draw mode
  const [isRoadSnapped, setIsRoadSnapped] = useState<boolean>(true);
  const [isDetourRejected, setIsDetourRejected] = useState<boolean>(false);
  const [roadDistanceKm, setRoadDistanceKm] = useState<number>(0);
  const [roadOneWayKm, setRoadOneWayKm] = useState<number>(0);
  const [roadDurationMin, setRoadDurationMin] = useState<number>(0);
  const [isRoutingLoading, setIsRoutingLoading] = useState<boolean>(false);
  const [routeRetryNonce, setRouteRetryNonce] = useState<number>(0);
  const isFallbackDashedRef = useRef<boolean>(false);

  const [savedCustomRoute, setSavedCustomRoute] = useState<CustomRoutePath | null>(() =>
    readCachedCustomRoute(routeConfig.routeId)
  );
  const [isDrawRouteMode, setIsDrawRouteMode] = useState<boolean>(false);
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const [drawSaving, setDrawSaving] = useState<boolean>(false);
  const [drawMsg, setDrawMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSavedCustomRoute(readCachedCustomRoute(routeConfig.routeId));
    fetchCustomRoutePath(routeConfig.routeId).then((found) => {
      if (active) setSavedCustomRoute(found);
    });
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.routeId === routeConfig.routeId) {
        setSavedCustomRoute(detail.path || null);
      }
    };
    window.addEventListener(CUSTOM_ROUTE_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(CUSTOM_ROUTE_UPDATED_EVENT, onUpdated);
    };
  }, [routeConfig.routeId]);
  const latestGpsForEmptyRouteRef = useRef<{ lat: number; lng: number }>({
    lat: currentGps.lat,
    lng: currentGps.lng,
  });
  useEffect(() => {
    latestGpsForEmptyRouteRef.current = { lat: currentGps.lat, lng: currentGps.lng };
  }, [currentGps.lat, currentGps.lng]);

  // Initialize Leaflet Map with robust container cleanup
  useEffect(() => {
    if (!mapContainerRef.current) return;

    // Prevent "Map container is already initialized" error
    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }
    if ((mapContainerRef.current as any)._leaflet_id) {
      delete (mapContainerRef.current as any)._leaflet_id;
    }

    const initialCenter: [number, number] = [
      currentGps.lat || routeConfig.schoolOrigin.lat,
      currentGps.lng || routeConfig.schoolOrigin.lng,
    ];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 14,
      zoomControl: false,
    });

    // Add high-resolution Satellite or active tile layer
    const cfg = MAP_TILE_CONFIGS[mapStyle] || MAP_TILE_CONFIGS.satellite;
    const tileLayer = L.tileLayer(cfg.url, cfg.options).addTo(map);
    activeTileLayerRef.current = tileLayer;

    // Zoom control in bottom right
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    mapInstanceRef.current = map;
    setMapInitialized(true);

    // Initial bounding fit between School and Vehicle
    setTimeout(() => {
      map.invalidateSize();
      try {
        const bounds = L.latLngBounds([
          [routeConfig.schoolOrigin.lat, routeConfig.schoolOrigin.lng],
          [currentGps.lat, currentGps.lng],
        ]);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
      } catch {}
    }, 250);

    // Watch for size changes (tab switches, responsive reflow)
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      if (mapContainerRef.current && (mapContainerRef.current as any)._leaflet_id) {
        delete (mapContainerRef.current as any)._leaflet_id;
      }
      stoppageMarkersRef.current.clear();
      vanMarkerRef.current = null;
      schoolMarkerRef.current = null;
      routePolylineRef.current = null;
      routeHaloPolylineRef.current = null;
      tempPinMarkerRef.current = null;
    };
  }, []);

  // Dynamically switch map tile layers (Satellite HD, Streets, Dark HUD)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapInitialized) return;

    if (activeTileLayerRef.current) {
      activeTileLayerRef.current.remove();
      activeTileLayerRef.current = null;
    }

    const cfg = MAP_TILE_CONFIGS[mapStyle] || MAP_TILE_CONFIGS.satellite;
    const newLayer = L.tileLayer(cfg.url, cfg.options).addTo(map);
    if ((newLayer as any).bringToBack) {
      (newLayer as any).bringToBack();
    }
    activeTileLayerRef.current = newLayer;

    try {
      localStorage.setItem('evs_preferred_map_style', mapStyle);
    } catch {}
  }, [mapStyle, mapInitialized]);

  // Handle map clicks for Pin Drop
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const handleMapClick = (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;

      // Mode 0: Manual Village Route Drawing Mode
      if (isDrawRouteMode) {
        const pt: [number, number] = [Math.round(lat * 100000) / 100000, Math.round(lng * 100000) / 100000];
        setDrawPoints((prev) => {
          if (prev.length === 0) {
            // Start cleanly from school origin if manager hasn't added a starting point
            return [
              [Math.round(routeConfig.schoolOrigin.lat * 100000) / 100000, Math.round(routeConfig.schoolOrigin.lng * 100000) / 100000],
              pt,
            ];
          }
          return [...prev, pt];
        });
        setDrawMsg(null);
        return;
      }

      // Mode 1: School Pin Repositioning Mode
      if (isSchoolPinMode && onUpdateSchoolCoords) {
        onUpdateSchoolCoords(lat, lng);
        return;
      }

      // Mode 2: Stoppage Pin Drop Mode
      if (!isPinDropActive) return;

      // Drop animated temporary pin
      if (tempPinMarkerRef.current) {
        tempPinMarkerRef.current.remove();
      }

      const tempIcon = L.divIcon({
        className: 'temp-pin-marker',
        html: `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center;">
            <div style="background: #ef4444; color: white; padding: 6px 12px; border-radius: 9999px; font-weight: 800; font-size: 11px; box-shadow: 0 4px 12px rgba(0,0,0,0.3); border: 2px solid white; display: flex; align-items: center; gap: 4px; animation: bounce 1s infinite;">
              <span>📌 नया स्टॉप</span>
            </div>
            <div style="width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-top: 8px solid #ef4444;"></div>
          </div>
        `,
        iconSize: [100, 40],
        iconAnchor: [50, 40],
      });

      const tempMarker = L.marker([lat, lng], { icon: tempIcon }).addTo(map);
      tempPinMarkerRef.current = tempMarker;

      onMapClickDropPin(lat, lng);
    };

    map.on('click', handleMapClick);

    // Change cursor style based on active mode
    if (mapContainerRef.current) {
      mapContainerRef.current.style.cursor = (isPinDropActive || isSchoolPinMode || isDrawRouteMode) ? 'crosshair' : 'grab';
    }

    return () => {
      map.off('click', handleMapClick);
    };
  }, [isPinDropActive, isSchoolPinMode, isDrawRouteMode, routeConfig.schoolOrigin.lat, routeConfig.schoolOrigin.lng, onMapClickDropPin, onUpdateSchoolCoords]);

  // Render live preview for Manual Village Route Draw Mode
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapInitialized) return;
    if (drawPreviewLineRef.current) {
      drawPreviewLineRef.current.remove();
      drawPreviewLineRef.current = null;
    }
    if (drawMarkersLayerRef.current) {
      drawMarkersLayerRef.current.clearLayers();
    } else {
      drawMarkersLayerRef.current = L.layerGroup().addTo(map);
    }

    if (!isDrawRouteMode || drawPoints.length === 0) return;

    drawPreviewLineRef.current = L.polyline(drawPoints, {
      color: '#f97316',
      weight: 5,
      dashArray: '8, 6',
      opacity: 0.95,
    }).addTo(map);

    drawPoints.forEach((pt, idx) => {
      const markerIcon = L.divIcon({
        className: '',
        html: `<div style="width:20px;height:20px;border-radius:999px;background:${idx === 0 ? '#0c2340' : '#f97316'};color:#fff;border:2px solid #fff;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.4);">${idx === 0 ? 'S' : idx}</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      L.marker(pt, { icon: markerIcon }).addTo(drawMarkersLayerRef.current!);
    });
  }, [isDrawRouteMode, drawPoints, mapInitialized]);

  // Clean up temp pin when pin drop becomes inactive
  useEffect(() => {
    if (!isPinDropActive && tempPinMarkerRef.current) {
      tempPinMarkerRef.current.remove();
      tempPinMarkerRef.current = null;
    }
  }, [isPinDropActive]);

  // Update School Campus Marker (Draggable so manager can place it anywhere precisely)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const schoolCoords: [number, number] = [
      routeConfig.schoolOrigin.lat,
      routeConfig.schoolOrigin.lng,
    ];

    if (!schoolMarkerRef.current) {
      const schoolIcon = L.divIcon({
        className: 'school-campus-marker',
        html: `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: grab;">
            <div style="background: #0c2340; color: #fde047; padding: 6px 10px; border-radius: 12px; font-weight: 900; font-size: 11px; box-shadow: 0 6px 18px rgba(12,35,64,0.4); border: 2.5px solid #fde047; display: flex; align-items: center; gap: 6px; white-space: nowrap;">
              <i class="fa-solid fa-school" style="font-size: 13px;"></i>
              <span>${routeConfig.schoolOrigin.name}</span>
            </div>
            <div style="width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-top: 7px solid #0c2340;"></div>
          </div>
        `,
        iconSize: [160, 40],
        iconAnchor: [80, 40],
      });

      const marker = L.marker(schoolCoords, { icon: schoolIcon, draggable: true }).addTo(map);

      marker.on('dragend', (e) => {
        const newPos = (e.target as L.Marker).getLatLng();
        if (onUpdateSchoolCoords) {
          onUpdateSchoolCoords(newPos.lat, newPos.lng);
        }
      });

      marker.bindPopup(`
        <div style="padding: 4px; font-family: sans-serif; font-size: 12px; min-width: 200px;">
          <strong style="color: #0c2340; font-size: 13px; display: block; margin-bottom: 2px;">🏫 ${routeConfig.schoolOrigin.name}</strong>
          <span style="color: #64748b; font-size: 11px; display: block;">प्रस्थान एवं वापसी केंद्र (Origin & Hub)</span>
          <span style="color: #0f766e; font-weight: 700; font-size: 11px; display: block; margin-top: 4px;">निर्देशांक: ${routeConfig.schoolOrigin.lat.toFixed(6)}, ${routeConfig.schoolOrigin.lng.toFixed(6)}</span>
          <span style="color: #b45309; font-size: 10px; font-weight: bold; display: block; margin-top: 4px;">💡 इस पिन को खींचकर (Drag करके) सही जगह रख सकते हैं</span>
        </div>
      `);
      schoolMarkerRef.current = marker;
    } else {
      schoolMarkerRef.current.setLatLng(schoolCoords);
    }
  }, [routeConfig.schoolOrigin, onUpdateSchoolCoords, mapInitialized]);

  // Update Live Van Marker with Bearing & Radar Pulse
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    // If van is sitting directly at school campus, offset marker slightly so both School & Van icons are clearly visible
    const isAtSchoolExact =
      Math.abs(currentGps.lat - routeConfig.schoolOrigin.lat) < 0.0004 &&
      Math.abs(currentGps.lng - routeConfig.schoolOrigin.lng) < 0.0004;
    const vanCoords: [number, number] = isAtSchoolExact
      ? [currentGps.lat + 0.00028, currentGps.lng + 0.00028]
      : [currentGps.lat, currentGps.lng];
    const heading = currentGps.heading || 0;
    const speedNum =
      currentGps.speed !== null && currentGps.speed !== undefined
        ? Math.round(currentGps.speed)
        : 0;
    const speed = `${speedNum} km/h`;

    const createVanIcon = (spdNum: number, hdg: number) => {
      const moving = spdNum > 0;
      const spdBadgeBg = moving
        ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)'
        : 'linear-gradient(135deg, #d97706 0%, #b45309 100%)';
      const spdBadgeBorder = moving ? '#34d399' : '#fde68a';
      const spdIcon = moving ? '⚡' : '⏹️';
      const statusLabel = moving ? `${spdNum} km/h • चल रहा है` : '0 km/h (खड़ी है)';

      return L.divIcon({
        className: 'live-van-marker',
        html: `
        <div style="position: relative; width: 104px; height: 96px; display: flex; flex-direction: column; align-items: center; justify-content: center; pointer-events: none;">
          <!-- 1. TOP LIVE GPS SIGNAL BEACON (Always indicates active connection) -->
          <div style="position: absolute; top: 0; background: rgba(12, 35, 64, 0.95); backdrop-filter: blur(4px); color: #ecfdf5; border: 1.5px solid ${isStaleSignal ? '#f43f5e' : '#10b981'}; border-radius: 9999px; padding: 2px 8px; font-size: 9px; font-weight: 800; white-space: nowrap; box-shadow: 0 4px 12px rgba(0,0,0,0.45); display: flex; align-items: center; gap: 4px; z-index: 20;">
            <span style="width: 7px; height: 7px; border-radius: 9999px; background: ${isStaleSignal ? '#f43f5e' : '#10b981'}; display: inline-block; box-shadow: 0 0 8px ${isStaleSignal ? '#f43f5e' : '#10b981'};"></span>
            <span>${isStaleSignal ? '⚠️ सिग्नल इंतज़ार' : '🟢 LIVE GPS • 4G'}</span>
          </div>

          <!-- 2. Gentle Radar Pulse Halo -->
          <div class="van-radar-pulse" style="position: absolute; width: 62px; height: 62px; border-radius: 9999px; background: ${moving ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.35)'};"></div>

          <!-- 3. Rotating Vehicle Body Container -->
          <div style="position: relative; width: 44px; height: 44px; margin-top: 6px; border-radius: 14px; background: #0c2340; color: #fde047; display: flex; align-items: center; justify-content: center; box-shadow: 0 10px 25px rgba(0,0,0,0.45); border: 2.8px solid white; z-index: 10;">
            <!-- Heading Direction Needle -->
            <div style="position: absolute; top: -7px; width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 8px solid #fde047; transform: rotate(${hdg}deg); transform-origin: 6px 29px;"></div>
            <i class="fa-solid fa-van-shuttle" style="font-size: 19px; color: #facc15;"></i>
          </div>

          <!-- 4. HIGH VISIBILITY SPEEDOMETER BADGE -->
          <div style="position: absolute; bottom: 0; background: ${spdBadgeBg}; color: white; border: 2px solid ${spdBadgeBorder}; border-radius: 9999px; padding: 2px 8px; font-size: 10px; font-weight: 900; white-space: nowrap; box-shadow: 0 4px 12px rgba(0,0,0,0.45); display: flex; align-items: center; gap: 4px; z-index: 20;">
            <span>${spdIcon}</span>
            <span style="font-family: monospace; letter-spacing: 0.5px;">${statusLabel}</span>
          </div>
        </div>
      `,
        iconSize: [104, 96],
        iconAnchor: [52, 48],
      });
    };

    if (!vanMarkerRef.current) {
      const marker = L.marker(vanCoords, { icon: createVanIcon(speedNum, heading), zIndexOffset: 1000 }).addTo(map);
      marker.bindPopup(`
        <div style="padding: 4px; font-family: sans-serif; font-size: 12px; min-width: 190px;">
          <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px;">
            <span style="background: #ecfdf5; color: #047857; font-weight: 800; font-size: 10px; padding: 2px 6px; border-radius: 4px;">
              ● लाइव जीपीएस सक्रिय (Live GPS)
            </span>
          </div>
          <strong style="color: #0c2340; font-size: 13px; display: block;">🚐 चालक: ${driverName}</strong>
          <span style="color: #475569; font-size: 11px; display: block;">📞 मोबाइल: ${driverPhone}</span>
          <span style="color: #0284c7; font-weight: 800; font-size: 12px; display: block; margin-top: 4px;">गति: ${speed} • दिशा: ${Math.round(heading)}°</span>
        </div>
      `);
      vanMarkerRef.current = marker;
      lastMarkerStateRef.current = { speed, heading };
    } else {
      // Smoothly update location without destroying DOM elements
      vanMarkerRef.current.setLatLng(vanCoords);

      // Only update icon DOM when speed or heading genuinely changes (prevents blinking/flashing!)
      const lastState = lastMarkerStateRef.current;
      if (!lastState || lastState.speed !== speed || Math.abs(lastState.heading - heading) >= 4) {
        vanMarkerRef.current.setIcon(createVanIcon(speedNum, heading));
        lastMarkerStateRef.current = { speed, heading };
      }
    }

    // Auto follow van if enabled
    if (followVan) {
      map.panTo(vanCoords, { animate: true, duration: 0.8 });
    }
  }, [currentGps, isStaleSignal, staleSeconds, driverName, driverPhone, followVan, mapInitialized]);

  // Stable signature so 5-second GPS ticks & mapStyle switches NEVER re-trigger OSRM queries unnecessarily
  const sortedStoppagesSignature = stoppages
    .slice()
    .sort((a, b) => a.sequence - b.sequence)
    .map((s) => `${s.id}:${s.sequence}:${s.lat.toFixed(5)},${s.lng.toFixed(5)}`)
    .join('|');

  // Quantize GPS to ~160m cells ONLY when route has 0 saved stoppages
  const emptyRouteGpsCell =
    stoppages.length === 0
      ? `${Math.round(currentGps.lat / 0.0015)},${Math.round(currentGps.lng / 0.0015)}`
      : 'fixed-stops';

  // =========================================================================
  // UPDATE REAL ROAD-SNAPPED ROUTE POLYLINE (Follows Actual Streets & Highways)
  // =========================================================================
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapInitialized) return;

    let isSubscribed = true;
    const isManualRetry = routeRetryNonce > 0;

    const buildRoadPolyline = async () => {
      setIsRoutingLoading(true);

      const sortedStops = [...stoppages].sort((a, b) => a.sequence - b.sequence);
      const isEmptyRoute = sortedStops.length === 0;
      const gpsFallback = latestGpsForEmptyRouteRef.current;

      const forwardWaypoints: Array<{ lat: number; lng: number }> = isEmptyRoute
        ? [
            { lat: routeConfig.schoolOrigin.lat, lng: routeConfig.schoolOrigin.lng },
            { lat: gpsFallback.lat, lng: gpsFallback.lng },
          ]
        : [
            { lat: routeConfig.schoolOrigin.lat, lng: routeConfig.schoolOrigin.lng },
            ...sortedStops.map((s) => ({ lat: s.lat, lng: s.lng })),
          ];

      // Priority 1: Saved real custom route (GPS recorded or manually drawn on Satellite map!)
      if (savedCustomRoute && Array.isArray(savedCustomRoute.coordinates) && savedCustomRoute.coordinates.length >= 2) {
        if (routeHaloPolylineRef.current) {
          routeHaloPolylineRef.current.remove();
          routeHaloPolylineRef.current = null;
        }
        if (routePolylineRef.current) {
          routePolylineRef.current.remove();
          routePolylineRef.current = null;
        }
        const customKm = savedCustomRoute.distanceKm || calculatePathDistanceKm(savedCustomRoute.coordinates);
        const estMin = Math.max(1, Math.round((customKm / 24) * 60));
        isFallbackDashedRef.current = false;
        setIsRoadSnapped(true);
        setIsDetourRejected(false);
        setRoadOneWayKm(customKm);
        setRoadDistanceKm(Math.round(customKm * 2 * 10) / 10);
        setRoadDurationMin(estMin * 2);
        setIsRoutingLoading(false);

        const halo = L.polyline(savedCustomRoute.coordinates, {
          color: '#000000',
          weight: mapStyle === 'satellite' ? 10 : 8,
          opacity: mapStyle === 'satellite' ? 0.85 : 0.35,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(map);
        routeHaloPolylineRef.current = halo;

        const line = L.polyline(savedCustomRoute.coordinates, {
          color: '#10b981',
          weight: 5.5,
          opacity: 1,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(map);
        routePolylineRef.current = line;
        return;
      }

      const roadResult = await fetchRoadSnappingRoute(forwardWaypoints, {
        bypassCache: isManualRetry,
      });
      if (!isSubscribed) return;

      // Remove existing polylines only AFTER the new geometry arrives (zero flicker!)
      if (routeHaloPolylineRef.current) {
        routeHaloPolylineRef.current.remove();
        routeHaloPolylineRef.current = null;
      }
      if (routePolylineRef.current) {
        routePolylineRef.current.remove();
        routePolylineRef.current = null;
      }

      const displayCoords: [number, number][] = isEmptyRoute
        ? roadResult.roadCoordinates
        : [...roadResult.roadCoordinates, ...[...roadResult.roadCoordinates].reverse()];

      const snapped = Boolean(roadResult.isSnappedToRoad);
      const detourBlocked = Boolean(roadResult.detourRejected);
      isFallbackDashedRef.current = !snapped;

      setIsRoadSnapped(snapped);
      setIsDetourRejected(detourBlocked);
      setRoadOneWayKm(roadResult.distanceKm);
      setRoadDistanceKm(isEmptyRoute ? roadResult.distanceKm : Math.round(roadResult.distanceKm * 2 * 10) / 10);
      setRoadDurationMin(isEmptyRoute ? roadResult.durationMinutes : Math.round(roadResult.durationMinutes * 2));
      setIsRoutingLoading(false);

      if (displayCoords.length < 2) return;

      const haloColor = mapStyle === 'satellite' ? '#000000' : '#0c2340';
      const haloWeight = mapStyle === 'satellite' ? 10 : 8;
      const haloOpacity = mapStyle === 'satellite' ? 0.85 : 0.35;

      const halo = L.polyline(displayCoords, {
        color: haloColor,
        weight: haloWeight,
        opacity: haloOpacity,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routeHaloPolylineRef.current = halo;

      const lineColor = !snapped
        ? '#f59e0b'
        : isEmptyRoute
        ? '#10b981'
        : mapStyle === 'satellite'
        ? '#00e5ff'
        : mapStyle === 'dark'
        ? '#38bdf8'
        : '#2563eb';

      const line = L.polyline(displayCoords, {
        color: lineColor,
        weight: 5,
        opacity: 1,
        dashArray: snapped ? undefined : '8, 8',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routePolylineRef.current = line;
    };

    buildRoadPolyline();

    return () => {
      isSubscribed = false;
    };
  }, [
    savedCustomRoute,
    sortedStoppagesSignature,
    emptyRouteGpsCell,
    routeConfig.schoolOrigin.lat,
    routeConfig.schoolOrigin.lng,
    routeConfig.routeId,
    routeConfig.shift,
    mapInitialized,
    routeRetryNonce,
  ]);

  // Smoothly update polyline colors on mapStyle switch without re-fetching OSRM
  useEffect(() => {
    if (routeHaloPolylineRef.current) {
      routeHaloPolylineRef.current.setStyle({
        color: mapStyle === 'satellite' ? '#000000' : '#0c2340',
        weight: mapStyle === 'satellite' ? 10 : 8,
        opacity: mapStyle === 'satellite' ? 0.85 : 0.35,
      });
    }
    if (routePolylineRef.current) {
      const snapped = !isFallbackDashedRef.current;
      const isEmptyRoute = stoppages.length === 0;
      const lineColor = savedCustomRoute
        ? '#10b981'
        : !snapped
        ? '#f59e0b'
        : isEmptyRoute
        ? '#10b981'
        : mapStyle === 'satellite'
        ? '#00e5ff'
        : mapStyle === 'dark'
        ? '#38bdf8'
        : '#2563eb';
      routePolylineRef.current.setStyle({
        color: lineColor,
      });
    }
  }, [mapStyle, stoppages.length, savedCustomRoute]);

  // Update Ordered Stoppage Markers with Dynamic States (Passed, Approaching, At Stop, Upcoming)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentMarkersMap = stoppageMarkersRef.current;
    const activeIds = new Set<string>();

    stoppages.forEach((stop) => {
      activeIds.add(stop.id);

      const isPassed = stop.status === 'passed';
      const isAtStop = stop.status === 'at_stop';
      const isApproaching = stop.status === 'approaching';

      let bgColor = '#0284c7'; // Sky-600 upcoming
      let textColor = '#ffffff';
      let borderColor = '#ffffff';
      let pulseRing = '';
      let badgeLabel = `#${stop.sequence}`;

      if (isPassed) {
        bgColor = '#64748b'; // Slate-500
        badgeLabel = '✓';
      } else if (isAtStop) {
        bgColor = '#059669'; // Emerald-600
        borderColor = '#ffffff';
        pulseRing = `
          <div style="position: absolute; inset: -4px; border-radius: 9999px; background: rgba(16, 185, 129, 0.4); animation: ping 1.8s infinite;"></div>
        `;
      } else if (isApproaching) {
        bgColor = '#f59e0b'; // Amber-500
        textColor = '#0f172a';
        borderColor = '#ffffff';
        pulseRing = `
          <div style="position: absolute; inset: -6px; border-radius: 9999px; background: rgba(245, 158, 11, 0.5); animation: ping 1.4s infinite;"></div>
        `;
      }

      const stopIcon = L.divIcon({
        className: `stop-marker-${stop.id}`,
        html: `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: grab;">
            ${pulseRing}
            <div style="position: relative; width: 34px; height: 34px; border-radius: 9999px; background: ${bgColor}; color: ${textColor}; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 900; box-shadow: 0 4px 14px rgba(0,0,0,0.3); border: 2.5px solid ${borderColor}; z-index: 10;">
              ${badgeLabel}
            </div>
            <!-- Name Label Tag -->
            <div style="background: rgba(12,35,64,0.92); color: white; padding: 2px 7px; border-radius: 6px; font-size: 10px; font-weight: 800; white-space: nowrap; margin-top: 2px; box-shadow: 0 2px 6px rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.2); max-width: 140px; overflow: hidden; text-overflow: ellipsis;">
              ${stop.name}
            </div>
          </div>
        `,
        iconSize: [120, 60],
        iconAnchor: [60, 17],
      });

      const popupContent = `
        <div style="padding: 6px; font-family: sans-serif; font-size: 12px; min-width: 200px;">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
            <span style="background: ${bgColor}; color: ${textColor}; padding: 2px 8px; border-radius: 9999px; font-weight: 900; font-size: 10px;">
              स्टॉप #${stop.sequence} • ${stop.status === 'passed' ? 'पार हो चुका' : stop.status === 'at_stop' ? 'वैन स्टॉप पर है' : stop.status === 'approaching' ? 'पहुँच रही है' : 'आगामी'}
            </span>
          </div>
          <strong style="color: #0c2340; font-size: 14px; display: block; margin-bottom: 2px;">${stop.name}</strong>
          <div style="color: #475569; font-size: 11px; margin-top: 4px;">
            <div>🕒 निर्धारित समय: <strong>${stop.scheduledTime}</strong></div>
            ${stop.morningTime ? `<div>🌅 सुबह पिकअप: <strong>${stop.morningTime}</strong></div>` : ''}
            ${stop.eveningTime ? `<div>🌇 शाम ड्रॉप: <strong>${stop.eveningTime}</strong></div>` : ''}
            <div>⏱️ लाइव ETA: <strong style="color: #b45309;">${stop.etaFormatted || 'गणना हो रही है'}</strong> ${stop.projectedArrival ? `(~${stop.projectedArrival})` : ''}</div>
            <div>👥 छात्र संख्या: <strong>${stop.studentCount} विद्यार्थी</strong></div>
            ${stop.landmark ? `<div>📍 पहचान: <em>${stop.landmark}</em></div>` : ''}
            <div style="margin-top: 3px; font-size: 10px; color: #94a3b8;">निर्देशांक: ${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)} (खींचकर बदलें)</div>
          </div>
          <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: flex-end; gap: 6px;">
            <button id="edit-btn-${stop.id}" style="background: #fef3c7; color: #92400e; border: 1px solid #fde68a; border-radius: 6px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">
              ✏️ संपादित करें (Edit)
            </button>
            <button id="del-btn-${stop.id}" style="background: #fee2e2; color: #dc2626; border: 1px solid #fecaca; border-radius: 6px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">
              🗑️ हटाएं
            </button>
          </div>
        </div>
      `;

      let marker = currentMarkersMap.get(stop.id);
      if (!marker) {
        marker = L.marker([stop.lat, stop.lng], {
          icon: stopIcon,
          draggable: true,
        }).addTo(map);

        marker.bindPopup(popupContent);

        // Drag to reposition stoppage
        marker.on('dragend', (e: any) => {
          const newPos = e.target.getLatLng();
          onUpdateStoppageCoords(stop.id, newPos.lat, newPos.lng);
        });

        // Popup buttons listener
        marker.on('popupopen', () => {
          const editBtn = document.getElementById(`edit-btn-${stop.id}`);
          if (editBtn && onEditStoppage) {
            editBtn.onclick = () => {
              onEditStoppage(stop);
            };
          }
          const delBtn = document.getElementById(`del-btn-${stop.id}`);
          if (delBtn) {
            delBtn.onclick = () => {
              onDeleteStoppage(stop.id);
            };
          }
        });

        currentMarkersMap.set(stop.id, marker);
      } else {
        marker.setLatLng([stop.lat, stop.lng]);
        marker.setIcon(stopIcon);
        marker.setPopupContent(popupContent);
        // Re-bind popupopen to capture latest stop data
        marker.off('popupopen');
        marker.on('popupopen', () => {
          const editBtn = document.getElementById(`edit-btn-${stop.id}`);
          if (editBtn && onEditStoppage) {
            editBtn.onclick = () => {
              onEditStoppage(stop);
            };
          }
          const delBtn = document.getElementById(`del-btn-${stop.id}`);
          if (delBtn) {
            delBtn.onclick = () => {
              onDeleteStoppage(stop.id);
            };
          }
        });
      }
    });

    // Remove markers that are no longer in stoppages list
    currentMarkersMap.forEach((marker, id) => {
      if (!activeIds.has(id)) {
        marker.remove();
        currentMarkersMap.delete(id);
      }
    });
  }, [stoppages, onUpdateStoppageCoords, onEditStoppage, onDeleteStoppage, mapInitialized]);

  // Handle focusing a specific stoppage when clicked from sidebar
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusedStoppage) return;

    map.flyTo([focusedStoppage.lat, focusedStoppage.lng], 16, {
      duration: 1.2,
      easeLinearity: 0.25,
    });

    const marker = stoppageMarkersRef.current.get(focusedStoppage.id);
    if (marker) {
      setTimeout(() => {
        marker.openPopup();
      }, 1200);
    }
  }, [focusedStoppage]);

  // Fit all route bounds (School origin, all stoppages, and current van position)
  const handleFitRoute = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const allPoints: [number, number][] = [
      [routeConfig.schoolOrigin.lat, routeConfig.schoolOrigin.lng],
      [currentGps.lat, currentGps.lng],
      ...stoppages.map((s) => [s.lat, s.lng] as [number, number]),
    ];

    try {
      const bounds = L.latLngBounds(allPoints);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    } catch {}
  }, [routeConfig.schoolOrigin, currentGps, stoppages]);

  return (
    <div
      ref={mapWrapperRef}
      className={`relative transition-all duration-300 overflow-hidden ${
        isFullscreen
          ? 'fixed inset-0 z-[99999] rounded-none border-0 h-screen w-screen bg-slate-950'
          : 'w-full h-[580px] rounded-3xl border-2 border-slate-300 shadow-xl bg-slate-900'
      }`}
    >
      {/* MAP CANVAS */}
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* Smooth Marker Movement & Non-Flickering Pulse Styles */}
      <style>{`
        .live-van-marker {
          transition: transform 0.6s cubic-bezier(0.25, 1, 0.5, 1) !important;
          will-change: transform;
        }
        @keyframes gentleRadar {
          0% { transform: scale(0.94); opacity: 0.55; }
          50% { transform: scale(1.18); opacity: 0.18; }
          100% { transform: scale(0.94); opacity: 0.55; }
        }
        .van-radar-pulse {
          animation: gentleRadar 2.5s ease-in-out infinite;
        }
      `}</style>

      {/* STALE / OFFLINE GPS WARNING BANNER */}
      {isStaleSignal && (
        <div className="absolute top-3 left-3 right-3 z-[1000] bg-rose-600/95 text-white p-3 sm:p-3.5 rounded-2xl shadow-2xl border border-rose-400 backdrop-blur-md flex items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white text-rose-600 flex items-center justify-center text-sm font-black shrink-0">
              <i className="fa-solid fa-triangle-exclamation"></i>
            </span>
            <div>
              <div className="font-black text-xs sm:text-sm">
                ⚠️ ऑफ़लाइन / पुराना जीपीएस सिग्नल चेतावनी (Offline / Stale GPS Signal)
              </div>
              <p className="text-[11px] text-rose-100 mt-0.5">
                चालक के फोन से पिछले <strong>{staleSeconds} सेकंड</strong> से कोई नया GPS पैकेट नहीं मिला। इंटरनेट या स्लीप मोड की जांच करें।
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-xl bg-white/20 text-white font-mono font-black text-xs shrink-0 border border-white/30">
            {staleSeconds}s Delayed
          </span>
        </div>
      )}

      {/* TOP FLOATING COCKPIT BAR: SATELLITE SWITCHER & ACTION BUTTONS */}
      <div
        className={`absolute left-3 right-3 z-[900] flex flex-wrap items-center justify-between gap-2 pointer-events-none ${
          isStaleSignal ? 'top-20' : 'top-3'
        }`}
      >
        {/* LEFT GROUP: SATELLITE / STREET / DARK HUD SELECTOR + FULLSCREEN */}
        <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-2xl bg-slate-950/85 backdrop-blur-md border border-white/20 shadow-2xl">
          {(['satellite', 'streets', 'dark'] as MapStyleMode[]).map((mode) => {
            const cfg = MAP_TILE_CONFIGS[mode];
            const isActive = mapStyle === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setMapStyle(mode)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                  isActive
                    ? mode === 'satellite'
                      ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/30 ring-2 ring-cyan-300'
                      : 'bg-white text-slate-950 shadow-md ring-2 ring-white/50'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title={cfg.name}
              >
                <i className={`fa-solid ${cfg.icon} ${isActive && mode === 'satellite' ? 'text-amber-300 animate-pulse' : ''}`}></i>
                <span>{cfg.shortName}</span>
              </button>
            );
          })}

          <div className="w-px h-5 bg-white/20 mx-0.5" />

          {/* FULLSCREEN BUTTON */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/15 text-xs font-bold transition flex items-center gap-1 cursor-pointer"
            title={isFullscreen ? 'सामान्य स्क्रीन पर लौटें' : 'बड़ी स्क्रीन (फुलस्क्रीन मोड) में खोलें'}
          >
            <i className={`fa-solid ${isFullscreen ? 'fa-compress' : 'fa-expand'} text-amber-300`}></i>
            <span className="hidden sm:inline">{isFullscreen ? 'छोटा' : 'फुलस्क्रीन'}</span>
          </button>
        </div>

        {/* RIGHT GROUP: GPS STOP, PIN-DROP, FOCUS & FIT CONTROLS */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 ml-auto">
          {/* ONE-TAP BUTTON: ADD STOP AT CURRENT VEHICLE GPS */}
          {onAddStopAtCurrentGps && (
            <button
              type="button"
              onClick={onAddStopAtCurrentGps}
              className="px-3.5 py-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white text-xs font-black flex items-center gap-2 shadow-xl cursor-pointer border border-emerald-400 active:scale-95 transition"
              title="वाहन वर्तमान में जहाँ खड़ा है, ठीक उसी स्थान को सड़क पर स्टॉपेज के रूप में जोड़ें"
            >
              <i className="fa-solid fa-location-crosshairs text-amber-300 animate-spin"></i>
              <span>📍 वाहन की लोकेशन पर स्टॉप बनाएं</span>
            </button>
          )}

          {/* PIN DROP BUTTON */}
          <button
            type="button"
            onClick={() => {
              setIsDrawRouteMode(false);
              onTogglePinDrop();
            }}
            className={`px-3.5 py-2 rounded-2xl text-xs font-black flex items-center gap-1.5 shadow-xl transition-all cursor-pointer backdrop-blur-md border ${
              isPinDropActive
                ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-300 ring-4 ring-rose-300/40'
                : 'bg-slate-950/85 hover:bg-slate-900 text-amber-300 border-white/20'
            }`}
            title="मैप पर किसी भी जगह क्लिक करके नया स्टॉप जोड़ें"
          >
            <i className={`fa-solid ${isPinDropActive ? 'fa-xmark' : 'fa-map-pin'}`}></i>
            <span>{isPinDropActive ? 'पिन रद्द करें' : '📌 पिन गिराएं'}</span>
          </button>

          {/* MANUAL VILLAGE ROAD DRAW BUTTON */}
          <button
            type="button"
            onClick={() => {
              if (!isDrawRouteMode) {
                if (isPinDropActive) onTogglePinDrop();
                setFollowVan(false);
                setDrawPoints([]);
                setDrawMsg(null);
              }
              setIsDrawRouteMode((v) => !v);
            }}
            className={`px-3 py-2 rounded-2xl text-xs font-black flex items-center gap-1.5 shadow-xl transition-all cursor-pointer backdrop-blur-md border ${
              isDrawRouteMode
                ? 'bg-orange-500 hover:bg-orange-600 text-white border-orange-200 ring-4 ring-orange-300/40'
                : 'bg-slate-950/85 hover:bg-slate-900 text-orange-300 border-white/20'
            }`}
            title="सैटेलाइट मैप पर पतली गाँव की सड़क पर क्लिक करके खुद छोटा रास्ता सेट करें"
          >
            <i className={`fa-solid ${isDrawRouteMode ? 'fa-xmark' : 'fa-pen-nib'}`}></i>
            <span>{isDrawRouteMode ? 'बंद करें' : 'रास्ता मोड़ें'}</span>
          </button>

          {/* FOLLOW VAN TOGGLE */}
          <button
            type="button"
            onClick={() => setFollowVan(!followVan)}
            className={`px-3 py-2 rounded-2xl text-xs font-bold flex items-center gap-1.5 shadow-lg transition-all cursor-pointer backdrop-blur-md border ${
              followVan
                ? 'bg-emerald-600 text-white border-emerald-400'
                : 'bg-slate-950/85 hover:bg-slate-900 text-slate-200 border-white/20'
            }`}
            title="गाड़ी के साथ-साथ मैप को केंद्रित रखें"
          >
            <i className="fa-solid fa-crosshairs text-xs"></i>
            <span className="hidden sm:inline">{followVan ? '✓ वैन ट्रैक' : 'वैन ट्रैक'}</span>
          </button>

          {/* FIT ROUTE BUTTON */}
          <button
            type="button"
            onClick={handleFitRoute}
            className="px-3 py-2 rounded-2xl bg-slate-950/85 hover:bg-slate-900 text-slate-200 text-xs font-bold flex items-center gap-1.5 shadow-lg transition-all cursor-pointer backdrop-blur-md border border-white/20"
            title="पूरा रूट और सभी स्टॉप एक साथ देखें"
          >
            <i className="fa-solid fa-arrows-to-eye text-cyan-400 text-xs"></i>
            <span className="hidden sm:inline">पूरा रूट</span>
          </button>
        </div>
      </div>

      {/* MANUAL ROUTE DRAW BAR */}
      {isDrawRouteMode && (
        <div className="absolute top-20 sm:top-16 left-1/2 -translate-x-1/2 z-[950] w-[94%] max-w-xl bg-slate-950/95 text-white px-3.5 py-2.5 rounded-2xl shadow-2xl border-2 border-orange-400 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold flex items-center gap-2">
            <i className="fa-solid fa-pen-nib text-orange-400"></i>
            <span>
              {drawPoints.length === 0
                ? 'मैप पर गाँव की सड़क पर क्लिक करें (स्कूल से शुरू होगा)'
                : `${drawPoints.length} बिंदु • ${calculatePathDistanceKm(drawPoints)} km`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {drawPoints.length > 0 && (
              <button
                type="button"
                onClick={() => setDrawPoints((prev) => prev.slice(0, -1))}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-bold cursor-pointer"
              >
                Undo
              </button>
            )}
            {drawPoints.length >= 2 && (
              <button
                type="button"
                disabled={drawSaving}
                onClick={async () => {
                  setDrawSaving(true);
                  setDrawMsg(null);
                  const kb = (estimateRouteBytes(drawPoints) / 1024).toFixed(1);
                  const res = await saveCustomRoutePath({
                    routeId: routeConfig.routeId,
                    routeName: routeConfig.routeName,
                    busId: routeConfig.assignedBusId,
                    source: 'manual',
                    coordinates: drawPoints,
                  });
                  setDrawSaving(false);
                  if (res.success && res.route) {
                    setSavedCustomRoute(res.route);
                    setIsDrawRouteMode(false);
                    setDrawPoints([]);
                    setDrawMsg(`✓ असली रास्ता सेव (${res.route.distanceKm} km, ${kb} KB)`);
                  } else {
                    setDrawMsg(res.error || 'सेव नहीं हो पाया');
                  }
                }}
                className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer disabled:opacity-50"
              >
                {drawSaving ? 'सेव हो रहा...' : 'रास्ता सेव करें'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsDrawRouteMode(false);
                setDrawPoints([]);
                setDrawMsg(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 font-bold cursor-pointer"
            >
              रद्द
            </button>
          </div>
          {drawMsg && <div className="w-full text-[11px] font-bold text-amber-300">{drawMsg}</div>}
        </div>
      )}

      {/* PIN DROP ACTIVE HINT BANNER */}
      {isPinDropActive && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[900] bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-black px-4 py-2 rounded-2xl shadow-2xl border-2 border-white flex items-center gap-2 text-xs animate-bounce">
          <i className="fa-solid fa-hand-pointer text-sm"></i>
          <span>मैप पर जिस जगह स्टॉप जोड़ना है, उस सड़क पर क्लिक करें!</span>
        </div>
      )}

      {/* EMPTY ROUTE NOTICE (When Stoppages == 0) */}
      {stoppages.length === 0 && !isPinDropActive && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[800] bg-slate-950/90 text-white px-4 py-3 rounded-2xl shadow-2xl border border-amber-400/50 backdrop-blur-md flex items-center gap-3 text-xs max-w-md text-center">
          <span className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-base shrink-0">
            <i className="fa-solid fa-route"></i>
          </span>
          <div className="text-left">
            <div className="font-extrabold text-amber-300">
              {routeConfig.routeName}: अभी कोई स्टॉपेज दर्ज नहीं है
            </div>
            <p className="text-[11px] text-slate-200 mt-0.5">
              वाहन जहाँ रुकेगा, ऊपर <strong>"📍 वाहन की लोकेशन पर स्टॉप बनाएं"</strong> दबाकर नया स्टॉपेज जोड़ें। सड़क की वास्तविक नेविगेशन लाइन स्वतः बनेगी।
            </p>
          </div>
        </div>
      )}

      {/* BOTTOM COCKPIT TELEMETRY HUD BAR */}
      <div className="absolute bottom-3 left-3 right-3 z-[800] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {/* MAP LEGEND BADGE (Left) */}
        <div className="pointer-events-auto bg-slate-950/90 text-white backdrop-blur-md p-2.5 rounded-2xl border border-white/20 shadow-xl text-[10px] space-y-1 hidden sm:block">
          <div className="font-black text-slate-200 border-b border-white/10 pb-1 mb-1 flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5">
              <i className="fa-solid fa-layer-group text-cyan-400"></i>
              <span>रूट संकेत (Legend)</span>
            </span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-500/30 text-cyan-300 font-mono border border-cyan-400/30">
              {routeConfig.shift === 'morning' ? '🌅 सुबह' : '🌇 शाम'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500"></span>
            <span>पार हो चुका (Passed)</span>
          </div>
          <div className="flex items-center gap-2 text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse"></span>
            <span>पहुँच रही है (Approaching)</span>
          </div>
          <div className="flex items-center gap-2 text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            <span>स्टॉप पर है (At Stop)</span>
          </div>
          <div className="flex items-center gap-2 text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
            <span>आगामी (Upcoming)</span>
          </div>
        </div>

        {/* TELEMETRY STRIP (Right) */}
        <div className="pointer-events-auto ml-auto flex flex-wrap items-center gap-2 bg-slate-950/95 backdrop-blur-md p-2 rounded-2xl border border-white/20 shadow-2xl text-white text-xs">
          {/* GPS SIGNAL STATUS WITH PULSING BEACON */}
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border font-bold text-[11px] ${
              isStaleSignal
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
            }`}
            title="लाइव जीपीएस कनेक्शन स्थिति"
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isStaleSignal ? 'bg-rose-500' : 'bg-emerald-400 animate-ping'
              }`}
            ></span>
            <span>{isStaleSignal ? '⚠️ सिग्नल इंतज़ार...' : '🟢 GPS लाइव • 100% सिग्नल'}</span>
          </div>

          {/* PROMINENT DIGITAL SPEEDOMETER HUD */}
          <div
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl border shadow-inner transition-all font-black ${
              (currentGps.speed || 0) > 0
                ? 'bg-gradient-to-r from-emerald-950/80 to-teal-900/80 border-emerald-400 text-white ring-2 ring-emerald-500/30'
                : 'bg-white/10 border-white/15 text-slate-300'
            }`}
            title="वाहन की लाइव गति (Speedometer)"
          >
            <i
              className={`fa-solid fa-gauge-high text-sm ${
                (currentGps.speed || 0) > 0 ? 'text-emerald-400 animate-pulse' : 'text-slate-400'
              }`}
            ></i>
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-base font-extrabold tracking-tight text-emerald-300">
                {currentGps.speed ? Math.round(currentGps.speed) : 0}
              </span>
              <span className="text-[10px] text-emerald-200/80 uppercase font-bold">km/h</span>
            </div>
            <span
              className={`text-[9px] px-1.5 py-0.5 rounded-md font-bold uppercase ${
                (currentGps.speed || 0) > 0
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-amber-500/30 text-amber-300 border border-amber-400/30'
              }`}
            >
              {(currentGps.speed || 0) > 0 ? 'चल रहा है' : 'खड़ा है'}
            </span>
          </div>

          {/* ROAD DISTANCE */}
          {(roadOneWayKm > 0 || roadDistanceKm > 0) && (
            <div
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/10 border border-white/10 font-bold"
              title="सबसे छोटा सीधा मार्ग (Shortest Direct Route)"
            >
              <i className="fa-solid fa-road text-amber-400"></i>
              <span className="font-mono text-amber-300">
                {roadOneWayKm > 0 ? roadOneWayKm : Math.round((roadDistanceKm / 2) * 10) / 10}
              </span>
              <span className="text-[10px] text-slate-300">km सीधा मार्ग</span>
              <span className="text-[9px] text-slate-400 font-normal">({roadDistanceKm} km कुल)</span>
            </div>
          )}

          {/* ROAD DURATION */}
          {roadDurationMin > 0 && (
            <div className="hidden md:flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 border border-white/10 font-bold">
              <i className="fa-solid fa-clock text-emerald-400"></i>
              <span className="font-mono text-emerald-300">{roadDurationMin}</span>
              <span className="text-[10px] text-slate-400">min</span>
            </div>
          )}

          {/* ROAD-SNAPPED / CUSTOM SAVED ROUTE STATUS */}
          {isRoutingLoading ? (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 font-bold text-[10px]">
              <i className="fa-solid fa-spinner animate-spin"></i>
              <span>सड़क रूट बन रहा है...</span>
            </div>
          ) : savedCustomRoute ? (
            <div className="flex items-center gap-1.5">
              <div
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 font-bold text-[10px]"
                title="आपका सेव किया हुआ असली रूट (Recorded / Manual)"
              >
                <i className="fa-solid fa-check-double text-emerald-300"></i>
                <span>
                  {savedCustomRoute.source === 'manual' ? 'हाथ से सेव रूट' : 'असली रिकॉर्ड रूट'} (
                  {(savedCustomRoute.approxBytes / 1024).toFixed(1)} KB)
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await deleteCustomRoutePath(routeConfig.routeId);
                  if (res.success) {
                    setSavedCustomRoute(null);
                    setRouteRetryNonce((n) => n + 1);
                  }
                }}
                className="px-2 py-1 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 text-rose-200 border border-rose-400/30 font-bold text-[10px] cursor-pointer"
                title="सेव किया गया असली रूट हटाएँ और ऑटो मैप पर लौटें"
              >
                हटाएँ
              </button>
            </div>
          ) : isDetourRejected ? (
            <div className="flex items-center gap-1.5">
              <div
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/25 text-amber-200 border border-amber-400/40 font-bold text-[10px]"
                title="OSRM बड़ा हाईवे चक्कर दे रहा था — उसे रोककर छोटा मार्ग दिखाया गया है"
              >
                <i className="fa-solid fa-shield-halved text-amber-300"></i>
                <span>लंबा चक्कर रोका गया</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isPinDropActive) onTogglePinDrop();
                  setFollowVan(false);
                  setDrawPoints([]);
                  setIsDrawRouteMode(true);
                }}
                className="px-2.5 py-1 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-black text-[10px] cursor-pointer"
              >
                रास्ता मोड़ें
              </button>
            </div>
          ) : isRoadSnapped ? (
            <div
              className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-xl bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 font-bold text-[10px]"
              title="रूट असली पक्की सड़कों पर सेट है"
            >
              <i className="fa-solid fa-route text-cyan-300"></i>
              <span>पक्की सड़क रूट</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setRouteRetryNonce((n) => n + 1)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] cursor-pointer transition-colors"
              title="सड़क नेटवर्क से दोबारा रूट जोड़ें"
            >
              <i className="fa-solid fa-rotate-right"></i>
              <span>सड़क रूट पुनः जोड़ें</span>
            </button>
          )}

          {/* TOTAL STOPS COUNT */}
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-600/30 text-blue-200 border border-blue-400/30 font-bold">
            <i className="fa-solid fa-location-dot text-blue-400"></i>
            <span>{stoppages.length} स्टॉप</span>
          </div>
        </div>
      </div>
    </div>
  );
};
