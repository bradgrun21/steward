// Turning a phone's GPS reading into a spot on a site picture. Pure maths, so
// it runs in the browser (the pin picker) and on the server alike.

export type GeoRef = { x: number; y: number; lat: number; lng: number };
/** Two known spots on the picture, and the picture's width divided by its height. */
export type MapGeo = { a: GeoRef; b: GeoRef; aspect: number };

const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LNG = 111_320;

/** Metres east and north of `from`. Accurate to well under a metre across one property. */
function offset(from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  return {
    e: (to.lng - from.lng) * M_PER_DEG_LNG * Math.cos((from.lat * Math.PI) / 180),
    n: (to.lat - from.lat) * M_PER_DEG_LAT,
  };
}

export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const o = offset(a, b);
  return Math.hypot(o.e, o.n);
}

/** "33.4484, -112.0740" (as copied from a maps app) to numbers. */
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const m = text.trim().match(/^\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Why two reference spots can't be used, or null when they are fine. */
export function geoProblem(geo: MapGeo): string | null {
  if (!(geo.aspect > 0.05 && geo.aspect < 20)) return "The picture's shape couldn't be read. Reload and try again.";
  if (Math.hypot((geo.b.x - geo.a.x) * geo.aspect, geo.b.y - geo.a.y) < 0.15)
    return "The two spots are too close together on the picture. Pick spots far apart, like opposite corners of the property.";
  if (metresBetween(geo.a, geo.b) < 15) return "The two locations are less than 50 feet apart. Pick spots farther apart.";
  return null;
}

/**
 * Where a GPS reading falls on the picture (0..1 across and down), or null
 * when it is off the picture. Works for pictures that aren't north-up: the
 * two reference spots fix the scale and the rotation.
 */
export function gpsToSpot(geo: MapGeo, lat: number, lng: number): { x: number; y: number } | null {
  if (geoProblem(geo)) return null;
  // picture y runs down the page while north runs up, hence the minus signs
  const gb = offset(geo.a, geo.b);
  const gp = offset(geo.a, { lat, lng });
  const [gbx, gby, gpx, gpy] = [gb.e, -gb.n, gp.e, -gp.n];
  const ibx = (geo.b.x - geo.a.x) * geo.aspect;
  const iby = geo.b.y - geo.a.y;
  // s = i / g as complex numbers: one scale and one rotation for the whole picture
  const d = gbx * gbx + gby * gby;
  const sr = (ibx * gbx + iby * gby) / d;
  const si = (iby * gbx - ibx * gby) / d;
  const x = geo.a.x + (sr * gpx - si * gpy) / geo.aspect;
  const y = geo.a.y + (si * gpx + sr * gpy);
  if (x < -0.03 || x > 1.03 || y < -0.03 || y > 1.03) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}
