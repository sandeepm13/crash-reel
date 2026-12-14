import { Checks } from "@/components/landing/checks";
import { Footer, OpenSource } from "@/components/landing/footer-cta";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Nav } from "@/components/landing/nav";
import { Problem } from "@/components/landing/problem";
import { ReplayDemo } from "@/components/landing/replay-demo";
import { appName } from "@/lib/app-name";

export default function Home() {
  const name = appName();
  return (
    <>
      <Nav />
      <main>
        <Hero name={name} />
        <Problem />
        <HowItWorks />
        <ReplayDemo />
        <Checks />
        <OpenSource githubUrl={process.env.NEXT_PUBLIC_GITHUB_URL?.trim() || undefined} />
      </main>
      <Footer name={name} />
    </>
  );
}
