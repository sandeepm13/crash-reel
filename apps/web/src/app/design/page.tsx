import { notFound } from "next/navigation";
import { DesignGallery } from "./gallery";

export const metadata = { title: "Design system", robots: { index: false } };

/** Dev-only style guide. A production build answers 404. */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DesignGallery />;
}
