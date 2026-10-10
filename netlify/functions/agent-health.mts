import { bedrockReady, env, json } from "../lib/common";

// Tells the app which agent capabilities are configured. Reveals no secrets.
export default async (): Promise<Response> =>
  json(200, {
    configured: Boolean(env("AGENT_DEMO_TOKEN")),
    bedrock: !bedrockReady(),
    elevenlabs: Boolean(env("ELEVENLABS_API_KEY")),
  });

export const config = { path: "/api/agent/health" };
