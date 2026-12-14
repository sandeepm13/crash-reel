import { appName } from "@/lib/app-name";

export default function Home() {
  return (
    <main className="flex min-h-full flex-1 flex-col items-center justify-center gap-2 p-8">
      <h1 className="text-2xl font-semibold">{appName()}</h1>
      <p>Flight recorder for Linux servers. The landing page arrives in Prompt 9.</p>
    </main>
  );
}
