import type { IntervalUnit } from "./constants";

// Starting points for common required inspections. Frequencies are the usual
// ones in the US; the local fire marshal, water utility, health department or
// insurer has the final say, and the page tells the user so.

export type ComplianceTemplate = {
  key: string;
  title: string;
  authority: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  category: string;
  leadDays: number;
  requiresDocument: boolean;
  instructions: string;
};

export const COMPLIANCE_TEMPLATES: ComplianceTemplate[] = [
  {
    key: "sprinkler-annual",
    title: "Fire sprinkler annual inspection",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Fire & life safety",
    leadDays: 30,
    requiresDocument: true,
    instructions: "Licensed sprinkler contractor inspects and tests the system, including the riser room. Get the signed report and new tag.",
  },
  {
    key: "sprinkler-quarterly",
    title: "Fire sprinkler quarterly inspection",
    authority: "Fire marshal",
    intervalValue: 3,
    intervalUnit: "month",
    category: "Fire & life safety",
    leadDays: 14,
    requiresDocument: true,
    instructions: "Quarterly check of gauges, control valves, alarm devices and the main drain as your contractor specifies.",
  },
  {
    key: "fire-alarm-annual",
    title: "Fire alarm annual test",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Fire & life safety",
    leadDays: 30,
    requiresDocument: true,
    instructions: "Licensed alarm contractor tests the panel, detectors, pull stations, horns/strobes and monitoring. Get the test report.",
  },
  {
    key: "extinguisher-annual",
    title: "Fire extinguisher annual service",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Fire & life safety",
    leadDays: 30,
    requiresDocument: true,
    instructions: "Extinguisher company services and re-tags every extinguisher. Keep the service report.",
  },
  {
    key: "extinguisher-monthly",
    title: "Fire extinguisher monthly check",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "month",
    category: "Fire & life safety",
    leadDays: 5,
    requiresDocument: false,
    instructions: "Walk every extinguisher: in place, visible, pin and seal intact, gauge in the green, no damage. Initial the tag.",
  },
  {
    key: "emergency-lights-monthly",
    title: "Emergency and exit light monthly test",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "month",
    category: "Fire & life safety",
    leadDays: 5,
    requiresDocument: false,
    instructions: "Press the test button on each emergency light and exit sign for 30 seconds. Note any that fail and replace batteries or units.",
  },
  {
    key: "backflow-annual",
    title: "Backflow preventer annual test",
    authority: "Water utility",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Plumbing",
    leadDays: 30,
    requiresDocument: true,
    instructions: "Certified tester tests each backflow assembly (domestic, irrigation, fire line) and files the report with the water utility.",
  },
  {
    key: "hood-suppression",
    title: "Kitchen hood fire suppression inspection",
    authority: "Fire marshal",
    intervalValue: 6,
    intervalUnit: "month",
    category: "Kitchen",
    leadDays: 21,
    requiresDocument: true,
    instructions: "Licensed contractor inspects the hood suppression system, replaces fusible links and re-tags it.",
  },
  {
    key: "hood-cleaning",
    title: "Kitchen hood and duct cleaning",
    authority: "Fire marshal",
    intervalValue: 6,
    intervalUnit: "month",
    category: "Kitchen",
    leadDays: 21,
    requiresDocument: true,
    instructions: "Certified hood cleaner cleans the hood, filters, duct and fan to bare metal and leaves a dated sticker. How often depends on how much you cook.",
  },
  {
    key: "grease-trap",
    title: "Grease trap pump-out",
    authority: "Sewer authority",
    intervalValue: 3,
    intervalUnit: "month",
    category: "Plumbing",
    leadDays: 14,
    requiresDocument: true,
    instructions: "Licensed hauler pumps and cleans the grease trap or interceptor. Keep the manifest.",
  },
  {
    key: "elevator-annual",
    title: "Elevator annual inspection",
    authority: "State elevator inspector",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Other",
    leadDays: 45,
    requiresDocument: true,
    instructions: "Schedule the state or third-party inspection, have the elevator company present, and post the new certificate.",
  },
  {
    key: "boiler-annual",
    title: "Boiler / water heater inspection",
    authority: "State boiler inspector",
    intervalValue: 1,
    intervalUnit: "year",
    category: "Plumbing",
    leadDays: 30,
    requiresDocument: true,
    instructions: "Required for boilers and large water heaters in most states. Post the new certificate.",
  },
  {
    key: "generator-monthly",
    title: "Emergency generator monthly test",
    authority: "Fire marshal",
    intervalValue: 1,
    intervalUnit: "month",
    category: "Electrical",
    leadDays: 5,
    requiresDocument: false,
    instructions: "Run the generator under load for 30 minutes. Log run time, fuel level and any alarms.",
  },
];
