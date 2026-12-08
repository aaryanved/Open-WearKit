import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "WearKit Cloud",
  description:
    "Sign in with Google once, then use your own Fitbit and Pixel Watch data on your own sites.",
};

// Remembers the visitor's time zone so "today" means their today. Contains no personal data.
const timeZoneScript = `try{document.cookie="wk_tz="+encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)+";path=/;max-age=31536000;samesite=lax"}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script dangerouslySetInnerHTML={{ __html: timeZoneScript }} />
        <header className="top">
          <div className="wrap">
            <a className="brand" href="/">
              Wear<span>Kit</span> Cloud
            </a>
            <nav className="links">
              <a href="https://github.com/aaryanved/Open-WearKit">GitHub</a>
              <a href="/privacy">Privacy</a>
            </nav>
          </div>
        </header>
        {children}
        <footer>
          <div className="wrap">
            WearKit is open source (Apache-2.0). Not affiliated with Google. Health data comes from
            the Google Health API.
          </div>
        </footer>
      </body>
    </html>
  );
}
