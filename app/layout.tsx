import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const forwardedHost = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const host = /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(forwardedHost) ? forwardedHost : "localhost:3000";
  const forwardedProtocol = requestHeaders.get("x-forwarded-proto");
  const protocol = forwardedProtocol === "http" || forwardedProtocol === "https"
    ? forwardedProtocol
    : host.startsWith("localhost")
      ? "http"
      : "https";
  const origin = `${protocol}://${host}`;
  const title = "Kapchagi — Your year in film";
  const description = "Make a yearly recap from your photos and music.";

  return {
    metadataBase: new URL(origin),
    title,
    description,
    applicationName: "Kapchagi",
    openGraph: {
      title: "Kapchagi — Your year in film",
      description: "Your photos and music, in a yearly scrapbook.",
      type: "website",
      images: [{ url: `${origin}/og.png`, width: 1280, height: 720, alt: "Kapchagi — Your year in film" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "Kapchagi — Your year in film",
      description: "Your photos and music, in a yearly scrapbook.",
      images: [`${origin}/og.png`],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body >
        {children}
      </body>
    </html>
  );
}
