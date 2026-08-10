import type { Metadata } from "next";
import { Cormorant_Garamond, DM_Mono, Manrope } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const sans = Manrope({ variable: "--font-sans", subsets: ["latin"] });
const serif = Cormorant_Garamond({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: ["500", "600"],
  style: ["normal", "italic"],
});
const mono = DM_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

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
  const title = "Yearloom — Your year, felt again";
  const description = "A private, cinematic yearbook maker that turns your photos and videos into one living story.";

  return {
    metadataBase: new URL(origin),
    title,
    description,
    applicationName: "Yearloom",
    openGraph: {
      title: "Yearloom — A whole year. One living story.",
      description: "Turn your own photos and videos into a private cinematic yearbook.",
      type: "website",
      images: [{ url: `${origin}/og.png`, width: 1734, height: 907, alt: "Yearloom — A whole year. One living story." }],
    },
    twitter: {
      card: "summary_large_image",
      title: "Yearloom — A whole year. One living story.",
      description: "Turn your own photos and videos into a private cinematic yearbook.",
      images: [`${origin}/og.png`],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${serif.variable} ${mono.variable}`}>
        {children}
      </body>
    </html>
  );
}
