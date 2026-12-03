import { randomUUID } from "node:crypto";
import type { CalendarEventInput, CalendarProvider } from "../ports";

/** A demo calendar: free on the hour, 9am–5pm UTC on weekdays, minus anything booked here. */
const events = new Map<string, CalendarEventInput>();

export const mockCalendar: CalendarProvider = {
  async listAvailability({ from, to, durationMin }) {
    const out: { start: string; end: string }[] = [];
    const end = Math.min(+new Date(to), +new Date(from) + 14 * 86400_000);
    for (let t = Math.ceil(+new Date(from) / 3600_000) * 3600_000; t + durationMin * 60_000 <= end && out.length < 50; t += 3600_000) {
      const d = new Date(t);
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6 || d.getUTCHours() < 9 || d.getUTCHours() >= 17) continue;
      const s = d.toISOString(), e = new Date(t + durationMin * 60_000).toISOString();
      if ([...events.values()].some((x) => x.start < e && x.end > s)) continue;
      out.push({ start: s, end: e });
    }
    return out;
  },
  async createEvent(e) { const eventId = "me-" + randomUUID(); events.set(eventId, e); return { eventId }; },
  async updateEvent(eventId, e) {
    const cur = events.get(eventId);
    if (!cur) throw new Error("Unknown event");
    events.set(eventId, { ...cur, ...e });
  },
};
