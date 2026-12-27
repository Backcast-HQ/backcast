import type { Logger } from "@backcast/core";
import type { SystemDatabase } from "@backcast/db";

/**
 * Warns at start when data keys are still wrapped by a master key other than the current one: a
 * rotation whose `backcast rewrap-keys` hasn't run, so the old key can't come off
 * BACKCAST_MASTER_KEY_PREVIOUS yet (ADR 0006). One grouped count as backcast_system; never fails
 * the start.
 */
export async function warnDataKeysOffMasterKey(deps: {
  system: Pick<SystemDatabase, "dataKeysOffMasterKey">;
  currentId: string;
  log: Logger;
}): Promise<void> {
  try {
    const off = await deps.system.dataKeysOffMasterKey(deps.currentId);
    if (!off.length) return;
    deps.log.warn(
      "some data keys are still wrapped by an earlier master key: run `backcast rewrap-keys` before removing it from BACKCAST_MASTER_KEY_PREVIOUS",
      { masterKeys: off },
    );
  } catch (error) {
    deps.log.warn("could not check which master keys wrap the data keys", { error });
  }
}
