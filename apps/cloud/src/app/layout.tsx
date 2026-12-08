import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "wearkit",
  description:
    "Your wearable data, on your own sites. Sign in with Google once; get an API key and badges.",
  metadataBase: new URL(process.env.WEARKIT_PUBLIC_URL ?? "https://wearkit.bhalla.info"),
  openGraph: {
    title: "wearkit",
    description: "Your wearable data, on your own sites.",
    siteName: "wearkit",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4efe4" },
    { media: "(prefers-color-scheme: dark)", color: "#12151e" },
  ],
};

// Remembers the visitor's time zone so "today" means their today. Contains no personal data.
const timeZoneScript = `try{document.cookie="wk_tz="+encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)+";path=/;max-age=31536000;samesite=lax"}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script dangerouslySetInnerHTML={{ __html: timeZoneScript }} />
        {children}
      </body>
    </html>
  );
}
