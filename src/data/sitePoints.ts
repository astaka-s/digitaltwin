import { latLonToScene } from '../scene/core/geo';

/**
 * Surveyed site points (WGS84 decimal degrees). Everything else in the layout
 * is derived from these: edit a coordinate here and re-run the app.
 */
export const SITE_POINTS_LATLON = {
  /** Pit crest outline, clockwise from the north-west corner. */
  pit: [
    [-3.6159323296564936, 115.61357936685545],
    [-3.616839030892953, 115.63642249193414],
    [-3.635466535593097, 115.63648645800107],
    [-3.6319090411909034, 115.61184875423059],
  ],
  posMartani: [-3.639774665352237, 115.65287622290873],
  simpangTelkom: [-3.6925143027126754, 115.64437323500513],
  northStockpile: [-3.728954367388185, 115.64503740245635],
  stockpileBunati: [-3.743639945477291, 115.6440471502508],
  conveyorPort: [-3.7463940233911206, 115.6459059860009],
  jetty: [-3.752697733464163, 115.64833415715411],
} as const;

const s = (p: readonly [number, number]) => latLonToScene(p[0], p[1]);

/** The same points in scene metres (x east, z south of the pit centre). */
export const SITE_POINTS = {
  pit: SITE_POINTS_LATLON.pit.map(s),
  posMartani: s(SITE_POINTS_LATLON.posMartani),
  simpangTelkom: s(SITE_POINTS_LATLON.simpangTelkom),
  northStockpile: s(SITE_POINTS_LATLON.northStockpile),
  stockpileBunati: s(SITE_POINTS_LATLON.stockpileBunati),
  conveyorPort: s(SITE_POINTS_LATLON.conveyorPort),
  jetty: s(SITE_POINTS_LATLON.jetty),
  /**
   * Not surveyed: the CPP pad centre, placed on the cleared industrial
   * compound between the pit's south-east corner and Pos Martani.
   */
  cpp: { x: 2330, z: 1640 },
};
