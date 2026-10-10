import React, { useEffect, useRef, useState } from "react";
import {
  type AgentHealth,
  agentHealth,
  ingestGuide,
  savePass,
  savedPass,
  transcribe,
} from "./agent/client";

export type Agent = {
  health?: AgentHealth;
  pass: string;
  synthetic: boolean;
  ready: (cap: "bedrock" | "elevenlabs") => boolean;
};

export function useAgent(): [Agent, React.Dispatch<React.SetStateAction<string>>, (v: boolean) => void] {
  const [health, setHealth] = useState<AgentHealth>();
  const [pass, setPass] = useState(savedPass);
  const [synthetic, setSynthetic] = useState(false);
  useEffect(() => {
    agentHealth().then(setHealth);
  }, []);
  useEffect(() => savePass(pass), [pass]);
  return [
    {
      health,
      pass,
      synthetic,
      ready: (cap) => Boolean(health?.configured && health[cap] && pass && synthetic),
    },
    setPass,
    setSynthetic,
  ];
}

/** Settings strip shown in Demo controls. */
export function AgentSettings({
  agent,
  setPass,
  setSynthetic,
}: {
  agent: Agent;
  setPass: (v: string) => void;
  setSynthetic: (v: boolean) => void;
}) {
  const h = agent.health;
  return (
    <div className="agent-settings">
      <p className="eyebrow">AI AGENT · AWS BEDROCK + ELEVENLABS</p>
      {!h ? (
        <p className="muted">
          Agent functions not reachable (local Vite dev or static deploy). The
          deterministic app works fully without them.
        </p>
      ) : (
        <p className="muted">
          Bedrock {h.bedrock ? "configured" : "not configured"} · ElevenLabs{" "}
          {h.elevenlabs ? "configured" : "not configured"}
        </p>
      )}
      <label>
        Team agent passcode
        <input
          type="password"
          value={agent.pass}
          autoComplete="off"
          onChange={(e) => setPass(e.target.value)}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={agent.synthetic}
          onChange={(e) => setSynthetic(e.target.checked)}
        />{" "}
        I confirm everything I send is synthetic (no real patient data)
      </label>
    </div>
  );
}

/** Voice-in: record or upload a synthetic consult clip, transcribe, draft facts. */
export function VoiceIn({
  agent,
  onTranscript,
}: {
  agent: Agent;
  onTranscript: (text: string, sourceId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState("");
  const rec = useRef<MediaRecorder | undefined>(undefined);
  const chunks = useRef<Blob[]>([]);
  const ok = agent.ready("elevenlabs");
  async function send(blob: Blob, name: string) {
    setBusy(true);
    setMsg("Transcribing with ElevenLabs Scribe…");
    try {
      const r = await transcribe(agent.pass, blob, name);
      setMsg(`Heard: “${r.text.slice(0, 160)}${r.text.length > 160 ? "…" : ""}”`);
      onTranscript(r.text, "elevenlabs-scribe:" + name);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggleRecord() {
    if (recording) {
      rec.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        send(new Blob(chunks.current, { type: r.mimeType }), "mic-recording.webm");
      };
      rec.current = r;
      r.start();
      setRecording(true);
      setMsg("Recording synthetic consult audio… click again to stop.");
    } catch {
      setMsg("Microphone unavailable. Upload an audio file instead.");
    }
  }
  return (
    <div className="voice-in">
      <button className="secondary" disabled={!ok || busy} onClick={toggleRecord}>
        {recording ? "■ Stop & transcribe" : "🎙 Voice drafts (ElevenLabs)"}
      </button>
      <label className="secondary file-button">
        Upload consult audio
        <input
          type="file"
          accept="audio/*"
          disabled={!ok || busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) send(f, f.name);
            e.target.value = "";
          }}
        />
      </label>
      {!ok && (
        <small className="muted">
          Set the agent passcode and synthetic-data confirmation in Demo controls.
        </small>
      )}
      {msg && (
        <small role="status" className="muted">
          {msg}
        </small>
      )}
    </div>
  );
}

/** Guide ingester: unfamiliar guide document -> import JSON -> existing preview. */
export function GuideIngest({
  agent,
  onBundle,
}: {
  agent: Agent;
  onBundle: (json: string) => void;
}) {
  const [meta, setMeta] = useState({
    hospitalId: "",
    name: "",
    timezone: "America/Chicago",
    version: "ai-v1",
  });
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ dropped: { field: string; reason: string }[]; notes: string[]; count: number }>();
  const [error, setError] = useState("");
  const ok = agent.ready("bedrock");
  return (
    <section className="panel importer agent-ingest">
      <p className="eyebrow">AI GUIDE INGESTER · AWS BEDROCK</p>
      <h2>Convert any guide document</h2>
      <p className="muted">
        Upload a synthetic hospital guide as PDF or text. The model only
        extracts fields with verbatim quotes; you review them in the preview
        below and activate. It never writes guidance logic.
      </p>
      <div className="agent-grid">
        {(
          [
            ["hospitalId", "Hospital id (e.g. ORBIT-91)"],
            ["name", "Hospital name"],
            ["timezone", "IANA timezone"],
            ["version", "Guide version"],
          ] as const
        ).map(([k, l]) => (
          <label key={k}>
            {l}
            <input
              value={meta[k]}
              onChange={(e) => setMeta({ ...meta, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <label>
        Guide document (.pdf, .txt, .md)
        <input
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          onChange={(e) => setFile(e.target.files?.[0])}
        />
      </label>
      <button
        disabled={!ok || !file || busy || !meta.hospitalId || !meta.name}
        onClick={async () => {
          if (!file) return;
          setBusy(true);
          setError("");
          setReport(undefined);
          try {
            const r = await ingestGuide(agent.pass, file, meta);
            setReport({ dropped: r.dropped, notes: r.notes, count: (r.hospital.fields as unknown[]).length });
            onBundle(JSON.stringify(r.hospital, null, 2));
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Extracting…" : "Extract with Bedrock → preview"}
      </button>
      {!ok && (
        <small className="muted">
          Needs Bedrock configured, the agent passcode and synthetic-data
          confirmation (Encounter → Demo controls).
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <div role="status" className="banner">
          {report.count} fields extracted into the preview below.
          {report.notes.map((n) => (
            <div key={n}>{n}</div>
          ))}
          {report.dropped.length > 0 && (
            <details>
              <summary>{report.dropped.length} dropped by safety checks</summary>
              <ul>
                {report.dropped.map((d, i) => (
                  <li key={i}>
                    {d.field}: {d.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
