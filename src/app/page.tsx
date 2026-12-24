import { redirect } from "next/navigation";
import { signedIn } from "@/lib/auth";

export default async function Home() {
  redirect((await signedIn()) ? "/dashboard" : "/login");
}
