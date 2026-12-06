import type { SiteCrsDef } from '@platform/contracts';

/**
 * Coordinates for a site: WGS 84 latitude/longitude ↔ UTM (Krüger series,
 * sub-millimetre inside a zone) ↔ site metres (scene: x east, z south from the
 * origin) ↔ an optional local mine grid. Everything typed or imported goes
 * through here, so GPS, survey and CAD data line up.
 */

const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const N = F / (2 - F);
const AA = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64);
const ALPHA = [(1 / 2) * N - (2 / 3) * N ** 2 + (5 / 16) * N ** 3, (13 / 48) * N ** 2 - (3 / 5) * N ** 3, (61 / 240) * N ** 3];
const BETA = [(1 / 2) * N - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, (1 / 48) * N ** 2 + (1 / 15) * N ** 3, (17 / 480) * N ** 3];
const DELTA = [2 * N - (2 / 3) * N ** 2 - 2 * N ** 3, (7 / 3) * N ** 2 - (8 / 5) * N ** 3, (56 / 15) * N ** 3];
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const ECC = Math.sqrt(F * (2 - F));

const centralMeridian = (zone: number) => rad(zone * 6 - 183);

export function latLonToUtm(lat: number, lon: number, zone: number, hemisphere: 'N' | 'S') {
  const phi = rad(lat);
  const lam = rad(lon) - centralMeridian(zone);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - ECC * Math.atanh(ECC * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam));
  const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let x = eta;
  let y = xi;
  for (let j = 1; j <= 3; j++) {
    x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { easting: 500000 + K0 * AA * x, northing: (hemisphere === 'S' ? 10000000 : 0) + K0 * AA * y };
}

export function utmToLatLon(easting: number, northing: number, zone: number, hemisphere: 'N' | 'S') {
  const xi = (northing - (hemisphere === 'S' ? 10000000 : 0)) / (K0 * AA);
  const eta = (easting - 500000) / (K0 * AA);
  let xp = xi;
  let ep = eta;
  for (let j = 1; j <= 3; j++) {
    xp -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    ep -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xp) / Math.cosh(ep));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lam = Math.atan2(Math.sinh(ep), Math.cos(xp));
  return { lat: deg(phi), lon: deg(lam + centralMeridian(zone)) };
}

export interface SitePoint {
  /** Scene metres: east and south of the origin, up from the origin's elevation. */
  x: number;
  z: number;
  y?: number;
}

export function utmToSite(crs: SiteCrsDef, easting: number, northing: number, elevation?: number): SitePoint {
  return { x: easting - crs.origin.easting, z: -(northing - crs.origin.northing), y: elevation === undefined ? undefined : elevation - crs.origin.elevation };
}

export function siteToUtm(crs: SiteCrsDef, x: number, z: number) {
  return { easting: crs.origin.easting + x, northing: crs.origin.northing - z };
}

export const latLonToSite = (crs: SiteCrsDef, lat: number, lon: number) => {
  const u = latLonToUtm(lat, lon, crs.zone, crs.hemisphere);
  return utmToSite(crs, u.easting, u.northing);
};

export const siteToLatLon = (crs: SiteCrsDef, x: number, z: number) => {
  const u = siteToUtm(crs, x, z);
  return utmToLatLon(u.easting, u.northing, crs.zone, crs.hemisphere);
};

export function utmToGrid(g: NonNullable<SiteCrsDef['localGrid']>, easting: number, northing: number) {
  const r = rad(g.rotation);
  const de = easting - g.anchorEasting;
  const dn = northing - g.anchorNorthing;
  // Rotating the axes clockwise by r turns a vector counter-clockwise in grid terms.
  return { east: g.gridEasting + g.scale * (de * Math.cos(r) - dn * Math.sin(r)), north: g.gridNorthing + g.scale * (de * Math.sin(r) + dn * Math.cos(r)) };
}

export function gridToUtm(g: NonNullable<SiteCrsDef['localGrid']>, east: number, north: number) {
  const r = rad(g.rotation);
  const de = (east - g.gridEasting) / g.scale;
  const dn = (north - g.gridNorthing) / g.scale;
  return { easting: g.anchorEasting + de * Math.cos(r) + dn * Math.sin(r), northing: g.anchorNorthing - de * Math.sin(r) + dn * Math.cos(r) };
}

export type CoordSystem = 'site' | 'utm' | 'latlon' | 'grid';

/** Any supported coordinate pair to site metres. Order: site (east, south), utm (easting, northing), latlon (lat, lon), grid (east, north). */
export function toSite(crs: SiteCrsDef, sys: CoordSystem, a: number, b: number): SitePoint {
  if (sys === 'site') return { x: a, z: b };
  if (sys === 'utm') return utmToSite(crs, a, b);
  if (sys === 'latlon') return latLonToSite(crs, a, b);
  if (!crs.localGrid) throw new Error('This site has no local grid.');
  const u = gridToUtm(crs.localGrid, a, b);
  return utmToSite(crs, u.easting, u.northing);
}

export function fromSite(crs: SiteCrsDef, x: number, z: number) {
  const utm = siteToUtm(crs, x, z);
  const ll = utmToLatLon(utm.easting, utm.northing, crs.zone, crs.hemisphere);
  const grid = crs.localGrid ? utmToGrid(crs.localGrid, utm.easting, utm.northing) : undefined;
  return { site: { x, z }, utm, latlon: ll, grid };
}

/**
 * Guess which system a pair of numbers is in from their size: lat/lon are
 * within ±90/±180, UTM eastings are 160–840 km with northings in the millions,
 * anything else small is site metres.
 */
export function guessSystem(a: number, b: number, crs?: SiteCrsDef): CoordSystem {
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180 && (!Number.isInteger(a) || !Number.isInteger(b)) && Math.abs(a) < 90) return 'latlon';
  if (a > 100_000 && a < 900_000 && b > 0 && b < 10_000_000) return 'utm';
  if (crs?.localGrid && Math.abs(a - crs.localGrid.gridEasting) < 50_000 && Math.abs(b - crs.localGrid.gridNorthing) < 50_000 && (Math.abs(a) > 20_000 || Math.abs(b) > 20_000)) return 'grid';
  return 'site';
}

/** Point in polygon (ray casting) for site coordinates. */
export function inPolygonXZ(x: number, z: number, pts: [number, number][]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
