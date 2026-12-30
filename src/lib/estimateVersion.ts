/** Assign each displayed estimate to the latest request/basket revision.
 * Marking a new revision invalidates all in-flight work from older inputs.
 */
export function createEstimateVersion() {
  let revision = 0;
  return {
    next: () => ++revision,
    isCurrent: (candidate: number) => candidate === revision,
  };
}
