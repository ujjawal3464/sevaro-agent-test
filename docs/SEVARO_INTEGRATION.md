# Sevaro Synapse integration contract (proposed)

Sevaro has not published a field-event API for the hackathon. This is the contract the companion is built against, and the one to ask Sevaro to implement. All code that touches Synapse lives in `src/integration/synapse.ts`; when real callbacks exist, only the transport changes.

## Inbound: Synapse → companion

One envelope per caselog event, delivered in order.

```json
{
  "contract": "synapse.event/0.1-proposed",
  "eventId": "uuid",
  "encounterToken": "enc-3f9a1c0b7d2e",
  "hospitalId": "SYN-006",
  "sequence": 6,
  "type": "field.changed",
  "occurredAt": "2026-03-18T00:30:00Z",
  "field": { "id": "lvo_present", "value": { "state": "known", "value": true } },
  "synthetic": true
}
```

| Type | Required extra | Engine event |
|---|---|---|
| `encounter.opened` | `sequence: 1`, optional `consultType`, `encounterType` | `encounter_opened` |
| `step.opened` | `step` | `step_changed` |
| `field.changed` | `field` | `field_changed` |
| `field.focused` | `field` | `field_focused` (early order guidance) |
| `completion.requested` | | `completion_requested` (hard-stop gates) |

Rules enforced by `translateEnvelope`:

- **Ordering:** `sequence` must be exactly previous + 1. Gaps or replays are rejected, never guessed.
- **Scope:** `hospitalId` must match the active guide. No cross-hospital fallback.
- **Known fields only:** built-in caselog fields plus fields declared by that hospital's imported mappings.
- **No patient identity:** `encounterToken` is opaque. Field ids that look like identity (`patient*`, `name`, `mrn`, `dob`, `address`, `phone`, `email`, `ssn`) are rejected. Identity resolution stays inside Synapse.
- **Prototype only:** `synthetic: true` is required until a BAA, hosting and validation exist.

## Outbound: companion → Synapse

`toGuidanceCards()` returns what Synapse would render: `tier` (`info` / `advisory` / `hard_stop`), `status` (answered, not in guide, time-dependent, stale, conflict), `flags`, `title`, `message`, `blocksCompletion`, the `anchorField` to highlight, and citations as source id + field + version + locator. A hard stop is advice to Synapse's completion transaction; Synapse remains the authority that actually blocks sign-off.

## Demo

Encounter → Demo controls → **Replay Synapse LVO stream at this hospital**. Seven envelopes stream through the contract into the same engine; the log shows which events produced guidance and which stayed silent. Tested in `tests/synapse.test.ts`.

## What to ask Sevaro for

Approved event schema and field registry, an embed surface for cards, SSO/encounter context, read/write permissions, where saved charge and plan-confirmation evidence lives, transcript/dictation export, data residency/BAA policy, and a synthetic sandbox. See `docs/SEVARO_ALIGNMENT_REVIEW.md` for the full gap list.
