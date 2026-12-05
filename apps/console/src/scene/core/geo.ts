/**
 * Floating-origin coordinate normalisation.
 *
 * The site lies in UTM Zone 50S (Tanah Bumbu, South Kalimantan). Survey
 * coordinates have magnitudes of ~347 000 m easting and ~9 599 000 m northing,
 * and feeding those into a 32-bit float GPU pipeline causes vertex jitter
 * (float32 has ~7 significant digits). So every coordinate is rebased to a
 * local site origin before it reaches Three.js: the centre of the pit outline.
 * Scene axes: +X = east, +Z = south, +Y = up, metres.
 *
 * Vertical datum: scene y = 0 is the CPP pad level (≈ 15 m above sea level),
 * set once the elevation model has loaded (see terrain/siteData.ts).
 */

export const SITE_ORIGIN = {
  easting: 347_240.2,
  northing: 9_599_203.2,
  /** Metres above sea level of scene y = 0 (set from the DEM at load). */
  elevation: 15,
  lat: -3.625036734333362,
  lon: 115.62458426775531,
  zone: '50S',
};

// Local tangent plane (east/south metres from the origin); map tiles are placed through it.
const M_PER_DEG_LAT = 111_132.92 - 559.82 * Math.cos((2 * SITE_ORIGIN.lat * Math.PI) / 180);
const M_PER_DEG_LON = 111_412.84 * Math.cos((SITE_ORIGIN.lat * Math.PI) / 180);

export function utmToScene(easting: number, northing: number, elevation = SITE_ORIGIN.elevation) {
  return {
    x: easting - SITE_ORIGIN.easting,
    y: elevation - SITE_ORIGIN.elevation,
    z: -(northing - SITE_ORIGIN.northing),
  };
}

export function sceneToUtm(x: number, y: number, z: number) {
  return {
    easting: SITE_ORIGIN.easting + x,
    northing: SITE_ORIGIN.northing - z,
    elevation: SITE_ORIGIN.elevation + y,
  };
}

/** Local tangent-plane approximation: decimetre-accurate across the 17 km site. */
export function sceneToLatLon(x: number, z: number) {
  return {
    lat: SITE_ORIGIN.lat + -z / M_PER_DEG_LAT,
    lon: SITE_ORIGIN.lon + x / M_PER_DEG_LON,
  };
}

export function latLonToScene(lat: number, lon: number) {
  return {
    x: (lon - SITE_ORIGIN.lon) * M_PER_DEG_LON,
    z: -(lat - SITE_ORIGIN.lat) * M_PER_DEG_LAT,
  };
}

/**
 * Rebase threshold: if the camera target drifts further than this from the
 * render origin, the SceneManager shifts the world root back. The whole site
 * fits inside it: at 17 km float32 still resolves ~2 mm, and three.js forms
 * camera-relative matrices in double precision, so scene and site coordinates
 * stay identical (zone code relies on that).
 */
export const REBASE_DISTANCE = 60_000;

// ── Web Mercator (XYZ map tiles) ───────────────────────────────────────────

/** Fractional tile column of `lon` at zoom `z`. */
export const lonToTileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
/** Fractional tile row of `lat` at zoom `z` (row 0 at the north edge). */
export const latToTileY = (lat: number, z: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;
export const tileXToLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
export const tileYToLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
