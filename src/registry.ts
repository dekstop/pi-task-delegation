/**
 * Registry of running delegate steer handles.
 *
 * Module-level Map populated by runDelegateTask (via the executor's
 * onSessionReady hook) and drained when each delegate finishes, so the
 * /delegate command can route steering messages to running delegates.
 * Pure module — no SDK imports.
 */

/** Handle for steering a running delegate's child session. */
export interface DelegateHandle {
	/** Queue a user message for the delegate (delivered after the current turn's tool calls). */
	steer: (text: string) => Promise<void>;
	/**
	 * Register a callback fired once every steering message queued so far
	 * has been delivered to the delegate (the steering queue has drained) —
	 * or once the run ends with messages still queued (finished/aborted) —
	 * or immediately if nothing is pending at registration time (e.g. the
	 * message was already delivered between steer() and this call). Each
	 * callback fires at most once; multiple registrations are all fired on
	 * settle.
	 */
	onSteerSettled: (callback: () => void) => void;
}

const registry = new Map<string, DelegateHandle>();

/** Register a delegate's steer handle under `id`. */
export function registerDelegate(id: string, handle: DelegateHandle): void {
	registry.set(id, handle);
}

/** Remove a delegate's steer handle. Safe to call when absent. */
export function unregisterDelegate(id: string): void {
	registry.delete(id);
}

/** The steer handle for `id`, if a delegate is running. */
export function getDelegate(id: string): DelegateHandle | undefined {
	return registry.get(id);
}

/** Ids of all running delegates (unordered). */
export function runningIds(): string[] {
	return [...registry.keys()];
}