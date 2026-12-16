import type { IndustryVocabulary, PackageDef } from '@platform/contracts';
import type { Connector, PackageFunction } from '@platform/runtime';

/** A fault the industry's demo can inject (Simulation panel). */
export interface DemoFault {
  kind: string;
  label: string;
  where: string;
  icon: string;
}

/**
 * What an industry brings to Vision: its package (starting definition and
 * functions), its words, and its demo (simulator connectors and the faults
 * they can inject). Vision's own code stays general.
 */
export interface VisionIndustry {
  package: PackageDef;
  functions: Record<string, PackageFunction>;
  vocabulary: IndustryVocabulary;
  demo?: {
    /** The simulator's source id, which takes the "triggerFault" command. */
    source: string;
    connectors: Connector[];
    faults: DemoFault[];
  };
}
