import type { Metadata, Viewport } from "next";
import { Lexend } from "next/font/google";
import { APP } from "@/config/app";
import { DISPLAY_SCRIPT } from "@/lib/display-prefs";
import "./globals.css";

const lexend = Lexend({ variable: "--font-lexend", subsets: ["latin", "latin-ext"], display: "swap" });

export const metadata: Metadata = {
  title: { default: APP.name, template: `%s · ${APP.shortName}` },
  description: `Review for the March 2027 LET (BEEd and BSEd). ${APP.tagline}`,
  applicationName: APP.name,
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0038A8" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1020" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the inline script adds theme / text-size classes before React loads.
    <html lang="en" className={`${lexend.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: DISPLAY_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
