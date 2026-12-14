import { AllIncidents } from "@/components/app/all-incidents";
import { PageHeader } from "@/components/app/page-header";

export const metadata = { title: "Incidents" };

export default function Page() {
  return (
    <>
      <PageHeader title="Incidents" description="Everything that broke, newest first." />
      <AllIncidents />
    </>
  );
}
