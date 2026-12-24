import { describe, expect, it } from "vitest";
import { routeDelegateInput, shortIdFor } from "../src/tool.js";
import { getDelegate, registerDelegate, runningIds, unregisterDelegate } from "../src/registry.js";

describe("shortIdFor", () => {
	it("is deterministic", () => {
		expect(shortIdFor("call-abc")).toBe(shortIdFor("call-abc"));
	});

	it("differs for different tool call ids", () => {
		expect(shortIdFor("call-abc")).not.toBe(shortIdFor("call-xyz"));
	});

	it("is always 5 characters from the unambiguous alphabet", () => {
		const allowed = "23456789abcdefghjkmnpqrstvwxyz";
		for (const id of ["call-1", "toolu_01Xyz", "", "x".repeat(500), "id-ünïcøde-✓"]) {
			const short = shortIdFor(id);
			expect(short).toHaveLength(5);
			for (const ch of short) {
				expect(allowed).toContain(ch);
			}
			// Explicit check that ambiguous characters never appear.
			expect(short).not.toMatch(/[ilou01]/);
		}
	});

	it("produces a spread of ids over many inputs", () => {
		const ids = new Set<string>();
		for (let i = 0; i < 2000; i++) ids.add(shortIdFor(`tool-call-${i}`));
		// 30^5 ≈ 24.3M ids; 2000 samples should be almost all unique.
		expect(ids.size).toBeGreaterThan(1990);
	});
});

describe("routeDelegateInput", () => {
	it("errors when no delegates are running", () => {
		const routed = routeDelegateInput("hello", []);
		expect(routed).toEqual({ kind: "error", message: "No delegates are running." });
	});

	it("errors on empty input even when one delegate runs", () => {
		const routed = routeDelegateInput("   ", ["k3f9"]);
		expect(routed.kind).toBe("error");
	});

	it("routes to the single running delegate with the whole input", () => {
		expect(routeDelegateInput("do more please", ["k3f9"])).toEqual({
			kind: "routed",
			id: "k3f9",
			message: "do more please",
		});
	});

	it("trims the input when routing to the single running delegate", () => {
		expect(routeDelegateInput("  \n do more please \n", ["k3f9"])).toEqual({
			kind: "routed",
			id: "k3f9",
			message: "do more please",
		});
	});

	it("routes to the known id when multiple delegates run", () => {
		expect(routeDelegateInput("k3f9 stop the bash command", ["a2b3", "k3f9"])).toEqual({
			kind: "routed",
			id: "k3f9",
			message: "stop the bash command",
		});
	});

	it("errors with usage guidance when the id prefix has no message", () => {
		const routed = routeDelegateInput("k3f9", ["a2b3", "k3f9"]);
		expect(routed.kind).toBe("error");
		if (routed.kind === "error") expect(routed.message).toContain("k3f9");
	});

	it("errors with usage guidance for an empty message after the id", () => {
		const routed = routeDelegateInput("k3f9    ", ["a2b3", "k3f9"]);
		expect(routed.kind).toBe("error");
	});

	it("errors and lists running ids for an unknown id with multiple running", () => {
		const routed = routeDelegateInput("zzzz do it", ["a2b3", "k3f9"]);
		expect(routed.kind).toBe("error");
		if (routed.kind === "error") {
			expect(routed.message).toContain("a2b3");
			expect(routed.message).toContain("k3f9");
			expect(routed.message).toContain("/delegate <id> <message>");
		}
	});

	it("ignores an id that happens to be a substring of the message (single running)", () => {
		// "k3" is not a running id (the whole first token must match), so the
		// single-running rule applies and the whole input is the message.
		expect(routeDelegateInput("k3f9 please", ["k3f9x"])).toEqual({
			kind: "routed",
			id: "k3f9x",
			message: "k3f9 please",
		});
	});

	it("handles whitespace-only running id lists defensively", () => {
		const routed = routeDelegateInput("hello", [""]);
		expect(routed.kind).toBe("error");
	});
});

describe("delegate registry", () => {
	it("registers, looks up, and unregisters steer handles", () => {
		const handle = { steer: async () => {}, onSteerSettled: () => {} };
		registerDelegate("tst1", handle);
		expect(getDelegate("tst1")).toBe(handle);
		expect(runningIds()).toContain("tst1");
		unregisterDelegate("tst1");
		expect(getDelegate("tst1")).toBeUndefined();
		expect(runningIds()).not.toContain("tst1");
	});

	it("unregister is safe when the id is absent", () => {
		expect(() => unregisterDelegate("never-registered")).not.toThrow();
	});
});