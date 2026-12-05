/**
 * Floating-origin coordinate normalisation.
 *
 * Site survey data arrives in UTM Zone 50S (Kalimantan) metres, e.g. an easting
 * of ~512 000 m and a northing of ~9 941 000 m. Feeding those magnitudes into a
 * 32-bit float GPU pipeline causes vertex jitter (float32 has ~7 significant
 * digits), so every survey coordinate is rebased to a local site origin before
 * it reaches Three.js. Scene axes: +X = east, +Z = south, +Y = up.
 */

export const SITE_ORIGIN = {
  easting: 512_340.0,
  northing: 9_941_820.0,
  elevation: 38.0, // m AHD of local datum (pit crest)
  lat: -0.52713,
  lon: 117.11121,
  zone: '50S',
};

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON = 111_320 * Math.cos((SITE_ORIGIN.lat * Math.PI) / 180);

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

/** Local tangent-plane approximation, accurate to centimetres over a 2 km site. */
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
 * Rebase threshold: if the camera ever drifts further than this from the
 * render origin, the SceneManager shifts the world root back so precision
 * stays sub-millimetre near the viewer.
 */
export const REBASE_DISTANCE = 4000;
