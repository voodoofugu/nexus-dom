export function runDisposal(run: (attempt: (cleanup: () => void) => void) => void) {
  let errors: unknown[] | undefined;
  const attempt = (cleanup: () => void) => {
    try {
      cleanup();
    } catch (error) {
      (errors ??= []).push(error);
    }
  };
  attempt(() => run(attempt));
  if (errors?.length === 1) throw errors[0];
  if (errors) throw new AggregateError(errors, "nexus-dom: Multiple errors during cleanup.");
}

export function disposeAfterFailure(error: unknown, cleanup: () => void) {
  try {
    cleanup();
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], "nexus-dom: Rendering and cleanup failed.");
  }
}

export function throwAfterDisposal(error: unknown, cleanup: () => void): never {
  disposeAfterFailure(error, cleanup);
  throw error;
}

export function disposeNodes(owner: { dispose(): void } | undefined, nodes: readonly Node[]) {
  try {
    owner?.dispose();
  } finally {
    for (const node of nodes) node.parentNode?.removeChild(node);
  }
}
