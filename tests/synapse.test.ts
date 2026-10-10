import { it, expect } from "vitest";
import { seedHospitals } from "../src/data";
import { evaluate } from "../src/engine";
import { reduceEvent, type Context } from "../src/domain";
import {
  contractVersion,
  mockSynapseLvoScript,
  toGuidanceCards,
  translateEnvelope,
} from "../src/integration/synapse";

const syn006 = seedHospitals.find((h) => h.id === "SYN-006")!;

function replay(envs: unknown[]) {
  let c: Context | undefined;
  const all = [];
  for (const env of envs) {
    const { next, event } = translateEnvelope(env, syn006, c);
    c = reduceEvent(next, event);
    all.push({ event, results: evaluate(syn006, c, event), c });
  }
  return all;
}

it("mock Synapse LVO stream fires this hospital's transfer pathway at 19:30 local", () => {
  // Tue 2026-03-17 19:30 America/Chicago = 2026-03-18T00:30Z
  const script = mockSynapseLvoScript(syn006, "2026-03-18T00:24:00Z");
  const steps = replay(script);
  const lvo = steps.find((s) => s.event.fieldId === "lvo_present")!;
  const lvoCard = lvo.results.find((r) => r.title === "LVO Protocol");
  expect(lvoCard).toBeTruthy();
  expect(lvoCard!.hospitalId).toBe("SYN-006");
  expect(lvoCard!.citations.length).toBeGreaterThan(0);
  const cards = toGuidanceCards(lvo.c, lvo.results);
  expect(cards[0].contract).toBe(contractVersion);
  expect(cards[0].encounterToken).toBe(script[0].encounterToken);
});

it("rejects out-of-order, cross-hospital, unknown-field and identity-bearing events", () => {
  const script = mockSynapseLvoScript(syn006, "2026-03-18T00:24:00Z");
  const first = translateEnvelope(script[0], syn006, undefined);
  const c = reduceEvent(first.next, first.event);
  // skip sequence 2
  expect(() => translateEnvelope(script[2], syn006, c)).toThrow(/Out-of-order/);
  // wrong hospital
  expect(() =>
    translateEnvelope({ ...script[1], hospitalId: "SYN-001" }, syn006, c),
  ).toThrow(/different hospital/);
  // unknown field
  expect(() =>
    translateEnvelope(
      { ...script[2], sequence: 2, field: { id: "made_up", value: { state: "unknown" } } },
      syn006,
      c,
    ),
  ).toThrow(/Unknown caselog field/);
  // patient identity must never enter the guidance layer
  expect(() =>
    translateEnvelope(
      { ...script[2], sequence: 2, field: { id: "patient_name", value: { state: "known", value: "x" } } },
      syn006,
      c,
    ),
  ).toThrow();
  // non-synthetic data refused in this prototype
  expect(() =>
    translateEnvelope({ ...script[1], synthetic: false }, syn006, c),
  ).toThrow();
});

it("completion request over Synapse still hits the hospital's hard-stop gates", () => {
  const script = mockSynapseLvoScript(syn006, "2026-03-18T00:24:00Z");
  const steps = replay(script);
  const last = steps.at(-1)!;
  expect(last.event.type).toBe("completion_requested");
  expect(last.c.step).toBe("sign_off");
});
