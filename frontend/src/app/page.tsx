import { redirect } from "next/navigation";

// The dashboard is the home page; it sends logged-out users to /login itself.
export default function Home() {
  redirect("/dashboard");
}
