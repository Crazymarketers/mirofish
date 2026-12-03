import type { CallOpts } from "./common";

/** Calls and texts. Numbers are E.164 ("+15125550142"). */
export interface CallingProvider {
  startCall(p: { to: string; from: string; record: boolean }, o: CallOpts): Promise<{ callId: string }>;
  endCall(callId: string, o: CallOpts): Promise<void>;
  getRecording(callId: string, o: CallOpts): Promise<{ url: string; expiresAt: string } | null>;
  getTranscript(callId: string, o: CallOpts): Promise<{ text: string } | null>;
  sendText(p: { to: string; from: string; body: string }, o: CallOpts): Promise<{ messageId: string }>;
}
