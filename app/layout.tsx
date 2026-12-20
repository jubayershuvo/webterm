import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WebTerm — Linux in Your Browser",
  description: "Run persistent Debian Linux environments directly in your browser.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
