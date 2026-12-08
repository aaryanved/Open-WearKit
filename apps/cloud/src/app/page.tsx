import { GitHubLink } from "./brand";
import { Heart } from "./heart";
import { JoinForm } from "./join-form";

export default function Home() {
  return (
    <main className="home">
      <GitHubLink />
      <Heart />
      <h1 className="title">WEARKIT</h1>
      <JoinForm />
      <p className="aside">
        have an invite? <a href="/signin">sign in</a>
      </p>
    </main>
  );
}
