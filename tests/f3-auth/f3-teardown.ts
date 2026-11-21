import { deleteDisposableIdentity, listDisposableIdentities } from "./_f3";

/**
 * Run-level sweep for the F3 suite.
 *
 * Individual tests delete their own fixture in `finally`, but a killed worker
 * (timeout, Ctrl-C, sandbox restart) can leave a `cc-f3-*` identity behind.
 * This teardown deletes anything still matching that prefix, so repeated runs
 * cannot accumulate fixtures. It never touches a non-fixture account: the
 * prefix is the only match, and the accounts are throwaway by construction.
 */
export default async function globalTeardown(): Promise<void> {
  try {
    const leftovers = await listDisposableIdentities();
    for (const identity of leftovers) {
      await deleteDisposableIdentity(identity);
    }
    if (leftovers.length) {
      console.log(`[f3-teardown] removed ${leftovers.length} leftover fixture(s)`);
    }
  } catch (error) {
    // Never fail a run on cleanup: a missing management token is a supported
    // configuration (local-only journeys), and the message is not a secret.
    console.log(`[f3-teardown] skipped: ${(error as Error).message}`);
  }
}
