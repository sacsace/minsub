import type { Metadata } from "next";
import { requestLanguage } from "@/lib/locale";
import "@fontsource/archivo/latin-700.css";
import "@fontsource/source-sans-3/latin-400.css";
import "@fontsource/source-sans-3/latin-600.css";
import "@fontsource/noto-sans-kr/400.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Minsub Journey · Minsub Lee",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang={await requestLanguage()} suppressHydrationWarning><body>{children}</body></html>;
}
