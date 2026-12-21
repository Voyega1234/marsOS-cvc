import { redirect } from "next/navigation";

// The module opens on its project list; this address stays for the sidebar and old links.
export default function LineTrackingPage() {
  redirect("/line-tracking/projects");
}
