import type { CallOpts } from "./common";

export type CalendarEventInput = { title: string; start: string; end: string; attendees: string[]; description?: string };

/** A calendar the business connects: free slots, and meetings we book or move. Times are ISO 8601. */
export interface CalendarProvider {
  listAvailability(p: { from: string; to: string; durationMin: number }, o: CallOpts): Promise<{ start: string; end: string }[]>;
  createEvent(e: CalendarEventInput, o: CallOpts): Promise<{ eventId: string }>;
  updateEvent(eventId: string, e: Partial<CalendarEventInput>, o: CallOpts): Promise<void>;
}
