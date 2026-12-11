// What hindsight needs from the machine it runs on. Kept free of anything newer than old Node, so
// the CLI can load it and explain the problem before loading the rest.

export const MIN_NODE = 22;

// A message when this Node is too old, else null.
export function nodeProblem(version = process.versions.node) {
  const major = Number(version.split('.')[0]);
  if (major >= MIN_NODE) return null;
  return `hindsight needs Node ${MIN_NODE} or later; this is Node ${version}. Install a newer Node from https://nodejs.org.`;
}
