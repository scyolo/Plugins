/**
 * Prism mascot-only integration, adapted for dsh-pet on 2026-12-22.
 * Original: Obsidian Prism / RMvdesi; GPL-3.0-only. See third_party/prism.
 * @module dsh-pet/src/client/prism
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FunctionComponent } from 'react';
import type { PrismPreferenceStore } from './preferences.ts';
import type { PrismRigEngine, PrismRuntime, PrismStageProps } from './stage.ts';
import { makePrismStage } from './stage.ts';

// Build-time embedding keeps the UMD engine out of the browser's global scope.
// The compiled lib/client.js has no filesystem dependency.
const engineSource = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), 'vendor/dual-mascot-rig.js'),
  'utf8',
);
const engine = new Function('module', 'exports', `${engineSource}\nreturn module.exports;`)({
  exports: {},
}) as PrismRigEngine;

export interface PrismIntegration {
  Stage: FunctionComponent<PrismStageProps>;
  preferences: PrismPreferenceStore;
}

export function makePrismIntegration(rt: PrismRuntime, preferences: PrismPreferenceStore): PrismIntegration {
  return { Stage: makePrismStage(rt, engine, preferences, (key) => key), preferences };
}
