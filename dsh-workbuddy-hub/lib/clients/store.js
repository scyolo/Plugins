import os from 'node:os'
import path from 'node:path'

// Existing installations keep user data here independently of their plugin folders.
export const DATA_DIR_NAME = 'our-free-model'

export function resolveDshHome() {
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
}
