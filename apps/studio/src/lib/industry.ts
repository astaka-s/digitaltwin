import type { ObjectTypeDef, PackageDef } from '@platform/contracts';
import { coalMining, coalMiningVocabulary, functions } from '@platform/coal-mining';

/**
 * The industry this Studio is built with. Studio itself speaks in general
 * terms (asset, vehicle, equipment, site); the industry package brings the
 * starting definition, its functions and its words. To serve another
 * industry, point these three at that industry's package.
 */
export const INDUSTRY_PACKAGE: PackageDef = coalMining;
export const INDUSTRY_FUNCTIONS = functions;
export const VOCABULARY = coalMiningVocabulary;

/** The interface of types that move with a GNSS position (Vision draws them as moving vehicles). */
export const VEHICLE_INTERFACE = 'vehicle';

/** Types that move on the site with their GPS. */
export const vehicleTypes = (def: PackageDef): ObjectTypeDef[] => def.objectTypes.filter((t) => t.interfaces?.includes(VEHICLE_INTERFACE));

/** Types someone drives or operates: the vehicles, plus machines the industry names (excavators, loaders). */
export const drivenTypes = (def: PackageDef): ObjectTypeDef[] => def.objectTypes.filter((t) => t.interfaces?.includes(VEHICLE_INTERFACE) || VOCABULARY.drivenTypes.includes(t.id));

/** A type to use in examples (API calls, embeds): a vehicle if there is one, else the first asset type. */
export const exampleType = (def: PackageDef): ObjectTypeDef | undefined =>
  vehicleTypes(def)[0] ?? def.objectTypes.find((t) => t.id !== 'site' && t.id !== 'alert') ?? def.objectTypes[0];
