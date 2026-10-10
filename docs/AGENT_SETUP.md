# AI agent: AWS Bedrock + ElevenLabs

The agent adds four optional capabilities. The deterministic engine still makes every guidance decision and cites the guide; models only help with **input**.

| Capability | Service | Where in the app | Safety design |
|---|---|---|---|
| Guide ingester | Bedrock (Converse, PDF or text) | Guide library → *Convert any guide document* | Person supplies id/name/timezone/version. Every field needs a verbatim quote; for text uploads, unquoted fields are dropped. Dates are never invented. Output goes into the existing preview; a person activates. |
| Free-text routing | Bedrock | Ask the guide → *Match field with AI* (only after the deterministic resolver fails) | Model may only return a field name from this hospital's own list; the engine answers. |
| Voice drafts | ElevenLabs Scribe speech-to-text | Encounter → *Voice drafts* / *Upload consult audio* | Deterministic extraction (LVO, CTA done, last known well), negation/question/history aware, contradictions skipped. Doctor approves each fact. Gate fields can never be drafted. |
| Spoken hard stops | ElevenLabs text-to-speech | Demo controls → *Speak hard stops aloud* | Only hard stops speak; info/advisory stay silent to avoid alert fatigue. |

All four are off until configured. Without them the app behaves exactly as before.

## 1. Keys (each teammate never commits these)

**AWS Bedrock**
1. AWS console → Bedrock → *Model access*: enable a Claude model (or another model that supports document input) in your region.
2. IAM → create a user with only `bedrock:InvokeModel` (and `bedrock:Converse` if listed) → create an access key.
3. Note the model id or inference profile id, e.g. `us.anthropic.claude-sonnet-4-5-20250929-v1:0` (copy the exact id shown in your console).

**ElevenLabs**
1. Redeem the RU HealthHack coupon (Creator tier).
2. elevenlabs.io → Developers → API Keys → create key.
3. Optional: pick a voice and copy its voice id.

**AWS Workshop Studio event account (hackathon):** IAM users are usually not allowed. Use *Get AWS CLI credentials* (region us-west-2). Copy the access key, secret and **session token** into the variables below. They expire after a few hours and the account closes when the event ends, so refresh them right before the demo.

## 2. Netlify environment variables

Site settings → Environment variables (Netlify reserves `AWS_*` names, so Bedrock uses a `BEDROCK_` prefix):

| Variable | Example |
|---|---|
| `AGENT_DEMO_TOKEN` | a passcode only your team knows (invent your own; never reuse an example) |
| `BEDROCK_REGION` | `us-east-1` |
| `BEDROCK_ACCESS_KEY_ID` | from IAM |
| `BEDROCK_SECRET_ACCESS_KEY` | from IAM |
| `BEDROCK_SESSION_TOKEN` | only for temporary credentials (AWS Workshop Studio); refresh and redeploy when they expire |
| `BEDROCK_MODEL_ID` | exact id from the Bedrock console |
| `ELEVENLABS_API_KEY` | from ElevenLabs |
| `ELEVENLABS_VOICE_ID` | optional |
| `ELEVENLABS_STT_MODEL` | optional, default `scribe_v2` |
| `ELEVENLABS_TTS_MODEL` | optional, default `eleven_multilingual_v2` |

## 3. Deploy (functions need a real deploy, not a dist ZIP)

The previous manual ZIP upload of `dist/` does **not** deploy functions. Use either:

- **Netlify CLI** (from the repo root): `npx netlify-cli login`, `npx netlify-cli link`, then `npx netlify-cli deploy --build --prod`
- or connect the GitHub repo in Netlify (Site configuration → Build & deploy) so every merge deploys.

Local with functions: `npx netlify-cli dev` (reads a local `.env`, which is git-ignored). Plain `pnpm dev` runs the app without the agent.

## 4. In the app

Encounter → Demo controls → enter the team passcode and tick *synthetic data only*. The status line shows which services are configured.

Demo audio without speaking live: `ELEVENLABS_API_KEY=... node scripts/synthetic-consult-audio.mjs` writes `synthetic-consult.mp3`; upload it with *Upload consult audio*.

## Cost and privacy

- Set an AWS Budgets alert before testing. ElevenLabs Creator includes 131,000 credits.
- The passcode stops strangers on the public demo URL from spending your credits.
- Synthetic data only. ElevenLabs and Bedrock are third-party processors; real PHI would need BAAs, approved hosting and consent review (see `docs/SEVARO_ALIGNMENT_REVIEW.md`).
