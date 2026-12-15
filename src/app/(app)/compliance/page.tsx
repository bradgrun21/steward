import { redirect } from "next/navigation";

// Maintenance and Compliance are one screen now; this lands on the required inspections.
export default function CompliancePage() {
  redirect("/upkeep?show=code");
}
