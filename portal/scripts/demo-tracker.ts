// Invented project tracker entries for the Fall 2026 demo. `npm run seed` includes them. To add them to a portal that was seeded before the tracker existed:
//   node scripts/demo-tracker.ts --remote
import { addDays, etToMs } from "../shared/time.ts";
import { insert, isRemote, run } from "./d1.ts";

/** One per subteam, in the demo's order: Business, Domestic, International, Software Development, Digital Agriculture. */
const PROJECTS = [
  { project: "Fall travel fund campaign", partners: "Cornell Crowdfunding", goal: "Raise enough to cover the next two site trips", phase: "Launch and outreach", mentor: "Demo mentor", milestone: "Reach half of the goal by Giving Day" },
  { project: "Community garden rain capture", partners: "Demo garden volunteers", goal: "Store roof runoff so the garden can water through dry weeks", phase: "Design", mentor: "Demo mentor", milestone: "Cistern drawings to the garden board" },
  { project: "Hillside water distribution system", partners: "Demo community water committee", goal: "Bring reliable piped water to every household on the hillside", phase: "Design", mentor: "Demo mentor", milestone: "Submit the alternatives analysis" },
  { project: "Reuse store inventory app", partners: "Demo reuse store", goal: "Track what comes in and goes out without paper", phase: "Building the first version", mentor: "Demo mentor", milestone: "First test with store staff" },
  { project: "Field sensor network", partners: "Demo campus farm", goal: "Warn growers about dry soil a day earlier", phase: "Prototype", mentor: "Demo mentor", milestone: "Two sensors running outdoors for a week" },
];
const WEEKS = [
  ["The campaign page is live and the first donors have come in.", "Launched the campaign page\nWrote three email drafts for alumni\nTabled twice on Ho Plaza", "Tabling brought in more people than email", "Only a few members shared the page", "Send one update every Monday", "Finish the thank-you template\nAsk each subteam for one photo", "Giving Day planning starts next week"],
  ["We finished sizing the cistern and picked where it sits.", "Sized the cistern at 1,500 gallons\nMeasured the roof and downspouts from photos\nPriced two pump options", "The sizing matched our mentor's hand check", "We're still waiting on soil data from the partner", "Use the smaller pump, since it runs on one panel", "Draw the pipe layout\nCall the garden about access for delivery", "Drawings go to the garden board in two weeks"],
  ["Three pipe routes are down to two after checking the pressure at each house.", "Built the pressure model in EPANET\nCompared three pipe routes\nMet with the water committee on Thursday", "The community confirmed the new tap locations", "Survey points near the ridge don't line up", "Drop the western route because it crosses private land", "Recheck six survey points\nStart the cost table for both routes", "The alternatives analysis is due at the end of November"],
  ["Staff can now add an item with a photo in under a minute.", "Built the add-item screen\nConnected photo upload\nFixed the sign-in bug on older phones", "Pairing new members with returning ones sped up reviews", "Test data doesn't look like real donations yet", "Keep one shared login per store counter", "Write the checkout screen\nPlan a visit to the store", "First test with staff in early November"],
  ["The sensor board survived a full week on battery.", "Soldered two sensor boards\nCut power use by 40 percent\nWrote the soil moisture calibration", "Battery life beat our estimate", "The radio drops out past 200 meters", "Switch to the larger antenna", "Test range at the farm\nPrint weatherproof cases", "Outdoor test as soon as the cases are ready"],
];
export function demoTracker(subs: string[]) {
  const at = etToMs("2026-10-24T18:00"), by = "Demo lead";
  return {
    project_snapshots: subs.map((subteamId, i) => ({ subteamId, ...PROJECTS[i]!, updatedBy: by, updatedAt: at, version: 1 })),
    progress_entries: subs.flatMap((subteamId, i) => ["2026-10-05", "2026-10-19"].map((week, k) => {
      const [summary, did, wentWell, difficult, decisions, nextActions, lookingAhead] = WEEKS[i]!, sent = etToMs(`${addDays(week, 5)}T18:00`);
      return { id: `seed_prg_${i}${k}`, subteamId, weekOf: week, writtenBy: by, summary: k ? summary : "We set goals for the month and split up the work.", did: k ? did : "Met as a full subteam\nSplit into working groups\nRead last year's reports", wentWell: k ? wentWell : "Everyone has a task they chose", difficult: k ? difficult : "Finding a time that works for everyone", decisions: k ? decisions : "Meet in working groups every other week", nextActions: k ? nextActions : "Each group writes a one-page plan", lookingAhead: k ? lookingAhead : "First design review later this month", submittedAt: sent, updatedBy: by, updatedAt: sent, version: 1 };
    })),
  };
}
if (process.argv[1]?.endsWith("demo-tracker.ts")) {
  const rows = demoTracker(["seed_sub_0012", "seed_sub_0013", "seed_sub_0014", "seed_sub_0015", "seed_sub_0016"]);
  run(Object.entries(rows).map(([t, r]) => insert(t, r, " ON CONFLICT DO NOTHING")).join("\n"));
  console.log(`Demo tracker entries added to the ${isRemote ? "live" : "local"} portal.`);
}
