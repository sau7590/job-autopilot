import { redirect } from "next/navigation";

/** The queue now lives on the Jobs page. */
export default function Queue() {
  redirect("/jobs");
}
