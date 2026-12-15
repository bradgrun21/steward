import { redirect } from "next/navigation";

// Maintenance and Compliance are one screen now.
export default function MaintenancePage() {
  redirect("/upkeep");
}
