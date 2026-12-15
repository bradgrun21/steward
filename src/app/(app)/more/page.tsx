import { redirect } from "next/navigation";

// The old "More" page. Everything it listed now sits under a tab.
export default function MorePage() {
  redirect("/dashboard");
}
