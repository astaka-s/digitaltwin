import { coalMining, coalMiningVocabulary, DEMO_SOURCE, functions } from '@platform/coal-mining';
import { edgeAiConnector } from '../../demo/edgeAiConnector';
import { simulatorConnector } from '../../demo/simulatorConnector';
import type { VisionIndustry } from '../types';

/** Coal mining for Vision: the package, its words, and the pit-to-port demo. */
export const coalMiningVision: VisionIndustry = {
  package: coalMining,
  functions,
  vocabulary: coalMiningVocabulary,
  demo: {
    source: DEMO_SOURCE,
    connectors: [simulatorConnector, edgeAiConnector],
    faults: [
      { kind: 'chute-blockage', label: 'Chute Blockage', where: 'Conveyor CV-02', icon: 'layers' },
      { kind: 'thermal-hotspot', label: 'Thermal Hotspot >65°C', where: 'Clean coal stockpile', icon: 'flame' },
      { kind: 'highwall-movement', label: 'Highwall Slope Movement', where: 'North wall · RAD-01', icon: 'slope' },
      { kind: 'truck-speeding', label: 'Truck Speeding', where: 'Haul road HR-1', icon: 'truck' },
      { kind: 'truck-fatigue', label: 'Driver Fatigue', where: 'In-cab DSS', icon: 'gauge' },
    ],
  },
};
