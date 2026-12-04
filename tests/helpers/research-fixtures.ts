import { AdTestInputsSchema } from "@/modules/research/types";

/** Ad test inputs: a text ad, a video script and an image ad (the image itself is supplied by each adapter's test setup). */
export const AD_TEST_INPUTS = AdTestInputsSchema.parse({
  goal: "sign_ups",
  ads: [
    { id: "a1", name: "Never miss a call", format: "text", headline: "Never miss a patient call again", body: "Our AI receptionist answers every missed call.", cta: "Start free" },
    { id: "a2", name: "Front desk video", format: "video_script", script: "Open on a ringing phone at a busy front desk. Cut to a calm receptionist." },
    { id: "a3", name: "Calendar image", format: "image", imageAssetId: "00000000-0000-4000-8000-0000000000a3", headline: "Booked while you sleep" },
  ],
  segments: ["Solo practices", "Groups of 3+ clinics"],
  personaCount: 12,
});
