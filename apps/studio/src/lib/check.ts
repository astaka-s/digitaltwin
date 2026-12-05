import type { PackageDef } from '@platform/contracts';
import { catalog } from '@platform/connectors';
import { validate } from './model';
import { secrets } from './sources';
import { FUNCTION_IDS } from '../state/studio';

/** All publish checks for a definition, with what this Studio knows about connectors and secrets. */
export const check = (def: PackageDef) => validate(def, { functionIds: FUNCTION_IDS, connectors: catalog, hasSecret: (n) => secrets.get(n) !== undefined });
