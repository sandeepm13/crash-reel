import { PageHeader } from "@/components/app/page-header";
import { Onboarding } from "@/components/app/onboarding";

export const metadata = { title: "Add a server" };

export default function Page() {
  return (
    <>
      <PageHeader title="Add a server" description="Three steps, about two minutes." />
      <Onboarding />
    </>
  );
}
