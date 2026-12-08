import { signOutAction } from "./dashboard/actions";
import { BrandMark, GitHubLink } from "./brand";

/** Translucent header for app pages: brand on the left, navigation on the right. */
export function AppHeader({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="header">
      <div className="header-inner">
        <BrandMark href={signedIn ? "/dashboard" : "/"} />
        <nav className="nav" aria-label="Main">
          <a className="btn plain" href="/privacy">
            Privacy
          </a>
          {signedIn ? (
            <form action={signOutAction}>
              <button className="btn plain" type="submit">
                Sign out
              </button>
            </form>
          ) : (
            <a className="btn plain" href="/signin">
              Sign in
            </a>
          )}
          <GitHubLink size={20} />
        </nav>
      </div>
    </header>
  );
}
