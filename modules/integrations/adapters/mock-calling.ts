import { randomUUID } from "node:crypto";
import type { CallingProvider } from "../ports";

/** Calls and texts that go nowhere. Recordings and transcripts are fictional placeholders. */
const calls = new Map<string, { record: boolean; ended: boolean }>();

export const mockCalling: CallingProvider = {
  async startCall(p) { const callId = "mc-" + randomUUID(); calls.set(callId, { record: p.record, ended: false }); return { callId }; },
  async endCall(callId) { const c = calls.get(callId); if (c) c.ended = true; },
  async getRecording(callId) {
    const c = calls.get(callId);
    return c?.record && c.ended ? { url: `https://recordings.example/${callId}.mp3`, expiresAt: new Date(Date.now() + 3600_000).toISOString() } : null;
  },
  async getTranscript(callId) {
    const c = calls.get(callId);
    return c?.record && c.ended ? { text: "This call may be recorded. (Demo transcript.)" } : null;
  },
  async sendText() { return { messageId: "mt-" + randomUUID() }; },
};
