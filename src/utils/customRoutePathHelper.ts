// Lightweight Custom Route Path Helper (GPS Recording + Manual Draw + <= 10 KB Cap)
// Stores simplified polyline coordinates in existing Supabase `app_module_records`
// via /api/van/custom-routes — strictly overwritten per (school_id, routeId).

import { CustomRoutePath, CustomRouteSource } from '../types/routeTracking';
import { getStaffAuthHeaders } from './feeRecoveryHelper';
import { getSchoolConfig, getScopedStorageKey } from '../config/schoolConfig';

export const CUSTOM_ROUTE_MAX_POINTS = 450;
export const CUSTOM_ROUTE_MIN_STEP_METERS = 20;
export const CUSTOM_ROUTE_MAX_ACCURACY_METERS = 65;

const round5 = (n: number): number => Math.round(n * 100000) / 100000;

export const haversineMeters = (
  a: [number, number],
  b: [number, number]
): number => {
  const R = 6371000;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

export const calculatePathDistanceKm = (coords: [number, number][]): number => {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let totalM = 0;
  for (let i = 1; i < coords.length; i++) {
    totalM += haversineMeters(coords[i - 1], coords[i]);
  }
  return Math.round((totalM / 1000) * 100) / 100;
};

// Perpendicular distance from point p to segment (a, b) in meters using local equirectangular projection
const pointToSegmentMeters = (
  p: [number, number],
  a: [number, number],
  b: [number, number]
): number => {
  const latRad = (((a[0] + b[0]) / 2) * Math.PI) / 180;
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos(latRad);

  const ax = 0;
  const ay = 0;
  const bx = (b[1] - a[1]) * mPerDegLng;
  const by = (b[0] - a[0]) * mPerDegLat;
  const px = (p[1] - a[1]) * mPerDegLng;
  const py = (p[0] - a[0]) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px, py);

  let t = (px * dx + py * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  return Math.hypot(px - t * dx, py - t * dy);
};

// Iterative Douglas-Peucker polyline simplification (stack-safe for long GPS drives)
const douglasPeucker = (
  points: [number, number][],
  toleranceMeters: number
): [number, number][] => {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = pointToSegmentMeters(points[i], points[start], points[end]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > toleranceMeters && index > start && index < end) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const result: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) result.push(points[i]);
  }
  return result;
};

/**
 * Simplifies raw GPS/manual coordinates into a compact road line strictly <= maxPoints (<= ~10 KB JSON).
 */
export const simplifyRouteCoordinates = (
  rawCoords: [number, number][],
  options?: { toleranceMeters?: number; maxPoints?: number }
): [number, number][] => {
  const maxPoints = Math.min(options?.maxPoints ?? CUSTOM_ROUTE_MAX_POINTS, CUSTOM_ROUTE_MAX_POINTS);
  const valid: [number, number][] = [];

  for (const pt of rawCoords || []) {
    const lat = Number(pt?.[0]);
    const lng = Number(pt?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
    const rounded: [number, number] = [round5(lat), round5(lng)];
    if (valid.length === 0 || haversineMeters(valid[valid.length - 1], rounded) >= 4) {
      valid.push(rounded);
    }
  }

  if (valid.length <= 2) return valid;

  let tolerance = options?.toleranceMeters ?? 14;
  let simplified = douglasPeucker(valid, tolerance);
  let guard = 0;
  while (simplified.length > maxPoints && guard < 12) {
    tolerance *= 1.45;
    simplified = douglasPeucker(valid, tolerance);
    guard++;
  }

  // Final uniform safety cap if extremely noisy
  if (simplified.length > maxPoints) {
    const stride = (simplified.length - 1) / (maxPoints - 1);
    const capped: [number, number][] = [];
    for (let i = 0; i < maxPoints - 1; i++) {
      capped.push(simplified[Math.round(i * stride)]);
    }
    capped.push(simplified[simplified.length - 1]);
    return capped;
  }

  return simplified;
};

export const estimateRouteBytes = (coords: [number, number][]): number => {
  try {
    return JSON.stringify(coords).length;
  } catch {
    return coords.length * 20;
  }
};

// Local cache keys (strictly scoped by school)
const getCacheKey = (routeId: string) => {
  const cfg = getSchoolConfig();
  return getScopedStorageKey(`custom_route_path_${routeId}`, cfg);
};

export const getDraftRecordingKey = (routeId: string) => {
  const cfg = getSchoolConfig();
  return getScopedStorageKey(`route_recording_draft_${routeId}`, cfg);
};

export interface RouteRecordingDraft {
  routeId: string;
  busId?: string;
  isRecording: boolean;
  startedAt: string;
  points: [number, number][];
}

export const loadRecordingDraft = (routeId: string): RouteRecordingDraft | null => {
  try {
    const raw = localStorage.getItem(getDraftRecordingKey(routeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.points)) return null;
    return {
      routeId,
      busId: parsed.busId || '',
      isRecording: Boolean(parsed.isRecording),
      startedAt: String(parsed.startedAt || ''),
      points: parsed.points.filter(
        (p: any) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))
      ),
    };
  } catch {
    return null;
  }
};

export const saveRecordingDraft = (draft: RouteRecordingDraft | null, routeId: string) => {
  try {
    const key = getDraftRecordingKey(routeId);
    if (!draft) {
      localStorage.removeItem(key);
    } else {
      // Keep local draft bounded to 2500 raw pts before simplification on Save
      const bounded =
        draft.points.length > 2500
          ? simplifyRouteCoordinates(draft.points, { toleranceMeters: 10, maxPoints: 400 })
          : draft.points;
      localStorage.setItem(key, JSON.stringify({ ...draft, points: bounded }));
    }
  } catch {}
};

export const appendGpsPointToDraft = (
  currentPoints: [number, number][],
  lat: number,
  lng: number,
  accuracy?: number
): { added: boolean; points: [number, number][] } => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { added: false, points: currentPoints };
  if (typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > CUSTOM_ROUTE_MAX_ACCURACY_METERS) {
    return { added: false, points: currentPoints };
  }
  const nextPt: [number, number] = [round5(lat), round5(lng)];
  if (currentPoints.length === 0) {
    return { added: true, points: [nextPt] };
  }
  const last = currentPoints[currentPoints.length - 1];
  const movedM = haversineMeters(last, nextPt);
  if (movedM < CUSTOM_ROUTE_MIN_STEP_METERS) {
    return { added: false, points: currentPoints };
  }
  // Reject extreme single-tick GPS jumps (> 1.5 km in one tick)
  if (movedM > 1500) {
    return { added: false, points: currentPoints };
  }
  return { added: true, points: [...currentPoints, nextPt] };
};

export const readCachedCustomRoute = (routeId: string): CustomRoutePath | null => {
  try {
    const raw = localStorage.getItem(getCacheKey(routeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
      return parsed as CustomRoutePath;
    }
  } catch {}
  return null;
};

export const writeCachedCustomRoute = (routeId: string, path: CustomRoutePath | null) => {
  try {
    const key = getCacheKey(routeId);
    if (!path) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(path));
  } catch {}
};

export const CUSTOM_ROUTE_UPDATED_EVENT = 'evs_custom_route_updated';

const emitCustomRouteUpdated = (routeId: string, path: CustomRoutePath | null) => {
  try {
    window.dispatchEvent(new CustomEvent(CUSTOM_ROUTE_UPDATED_EVENT, { detail: { routeId, path } }));
  } catch {}
};

export async function fetchCustomRoutePath(routeId: string): Promise<CustomRoutePath | null> {
  const cleanId = String(routeId || 'route-1').trim();
  try {
    const res = await fetch(`/api/van/custom-routes?routeId=${encodeURIComponent(cleanId)}&_t=${Date.now()}`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        const found: CustomRoutePath | null = data.route || null;
        writeCachedCustomRoute(cleanId, found);
        return found;
      }
    }
  } catch {}
  return readCachedCustomRoute(cleanId);
}

export async function saveCustomRoutePath(params: {
  routeId: string;
  routeName?: string;
  busId?: string;
  source: CustomRouteSource;
  coordinates: [number, number][];
}): Promise<{ success: boolean; route?: CustomRoutePath; error?: string }> {
  const cleanId = String(params.routeId || 'route-1').trim();
  const simplified = simplifyRouteCoordinates(params.coordinates, {
    toleranceMeters: params.source === 'manual' ? 6 : 14,
    maxPoints: CUSTOM_ROUTE_MAX_POINTS,
  });
  if (simplified.length < 2) {
    return { success: false, error: 'कम से कम 2 सही लोकेशन पॉइंट ज़रूरी हैं।' };
  }
  const distanceKm = calculatePathDistanceKm(simplified);
  try {
    const res = await fetch(`/api/van/custom-routes/${encodeURIComponent(cleanId)}`, {
      method: 'POST',
      headers: getStaffAuthHeaders(true),
      body: JSON.stringify({
        routeName: params.routeName || '',
        busId: params.busId || '',
        source: params.source,
        coordinates: simplified,
        distanceKm,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        success: false,
        error: data?.error || 'रूट सेव नहीं हो पाया — कृपया दोबारा लॉगिन करके प्रयास करें।',
      };
    }
    const saved = data.route as CustomRoutePath;
    writeCachedCustomRoute(cleanId, saved);
    emitCustomRouteUpdated(cleanId, saved);
    return { success: true, route: saved };
  } catch (err: any) {
    return { success: false, error: err?.message || 'नेटवर्क त्रुटि — रूट सेव नहीं हो पाया।' };
  }
}

export async function deleteCustomRoutePath(
  routeId: string
): Promise<{ success: boolean; error?: string }> {
  const cleanId = String(routeId || 'route-1').trim();
  try {
    const res = await fetch(`/api/van/custom-routes/${encodeURIComponent(cleanId)}`, {
      method: 'DELETE',
      headers: getStaffAuthHeaders(false),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return { success: false, error: data?.error || 'रूट हटाया नहीं जा सका।' };
    }
    writeCachedCustomRoute(cleanId, null);
    emitCustomRouteUpdated(cleanId, null);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'नेटवर्क त्रुटि।' };
  }
}
