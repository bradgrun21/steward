import { redirect } from "next/navigation";

// The setup walk was retired. Equipment is added from the Assets screen now.
export default function SetupGone() {
  redirect("/assets");
}
