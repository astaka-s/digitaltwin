import type { ObjectTypeDef, PackageDef } from '@platform/contracts';
import { coalMiningVision } from './industries/coal-mining';
import type { VisionIndustry } from './industries/types';

/**
 * The industry Vision runs with: the one line to change for another industry
 * (Studio picks the same package in its own lib/industry.ts). Vision itself
 * speaks in general terms: asset, vehicle, area, site.
 */
export const INDUSTRY: VisionIndustry = coalMiningVision;

export const INDUSTRY_PACKAGE: PackageDef = INDUSTRY.package;
export const INDUSTRY_FUNCTIONS = INDUSTRY.functions;
export const VOCABULARY = INDUSTRY.vocabulary;
export const INDUSTRY_DEMO_SOURCE: string | undefined = INDUSTRY.demo?.source;
export const DEMO_FAULTS = INDUSTRY.demo?.faults ?? [];

/** The interface of types that move with a GNSS position. */
export const VEHICLE_INTERFACE = 'vehicle';
export const vehicleTypes = (def: PackageDef): ObjectTypeDef[] => def.objectTypes.filter((t) => t.interfaces?.includes(VEHICLE_INTERFACE));

/** An area's name for people (the industry's label, else the id with a capital). */
export const areaLabel = (id: string | undefined) => (id ? (VOCABULARY.areas.find((a) => a.id === id)?.label ?? id.replace(/^\w/, (c) => c.toUpperCase())) : '');
