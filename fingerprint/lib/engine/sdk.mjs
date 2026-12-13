// Keep the detector implementation bundled and version-pinned.
// Network data-bank updates remain available, while executable SDK updates do not.

import * as sdk from "../../vendor/lmfpd-sdk/index.js";
import manifest from "../../vendor/lmfpd-sdk/package.json" with { type: "json" };

export const SDK_PACKAGE = "lmfpd-sdk";
export const SDK_VERSION = "0.2.1";

const versions = new WeakMap();

export const sdkVersionOf = (value) =>
  value && typeof value === "object" ? versions.get(value) ?? null : null;

export async function loadSdk() {
  if (manifest.name !== SDK_PACKAGE || manifest.version !== SDK_VERSION) throw new Error("Unexpected detector SDK version");
  versions.set(sdk, SDK_VERSION);
  return { sdk, version: SDK_VERSION, source: "vendor" };
}
