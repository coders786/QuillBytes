import { redirect } from "next/navigation";

/** The classic dashboard lives at `/` again — this old path redirects. */
export default function DashboardRedirect() {
  redirect("/");
}
