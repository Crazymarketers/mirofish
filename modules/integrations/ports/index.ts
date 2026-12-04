import type { DataProvider } from "./data";
import type { OutreachProvider } from "./outreach";
import type { CallingProvider } from "./calling";
import type { CalendarProvider } from "./calendar";
import type { Port } from "./common";

export * from "./common";
export * from "./data";
export * from "./outreach";
export * from "./calling";
export * from "./calendar";

export type PortImpl<P extends Port> = { data: DataProvider; outreach: OutreachProvider; calling: CallingProvider; calendar: CalendarProvider }[P];
export type OpsOf<P extends Port> = Exclude<keyof PortImpl<P>, "sync"> & string;

/** Every operation of each contract, for runtime checks (an adapter must implement all of a port it declares). */
export const OPERATIONS: { [P in Port]: OpsOf<P>[] } = {
  data: ["findCompanies", "findContacts", "enrichContact", "enrichCompany", "getSignals"],
  outreach: ["upsertProspect", "addToSequence", "pauseProspect", "getActivity"],
  calling: ["startCall", "endCall", "getRecording", "getTranscript", "sendText"],
  calendar: ["listAvailability", "createEvent", "updateEvent", "listBusy", "cancelEvent", "getEvent", "watch", "stopWatch"],
};
