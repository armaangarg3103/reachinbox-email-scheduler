import type { Metadata } from "next";
import { Inter, Silkscreen } from "next/font/google";
import { ToastProvider } from "@/components/ui/Toast";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const pixel = Silkscreen({ subsets: ["latin"], weight: "700", variable: "--font-silkscreen" });

export const metadata: Metadata = {
  title: "ReachInbox Scheduler",
  description: "Schedule and track email campaigns",
};

// Root layout: fonts (Inter body, pixel face for the logo), Tailwind CSS and the toast provider.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${pixel.variable}`}>
      <body className="bg-white font-sans text-zinc-900 antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
