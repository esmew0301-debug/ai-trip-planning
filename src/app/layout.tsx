import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/styles/automotive-tokens.css";
import "@/styles/glass.css";
import "@/styles/animations.css";
import "@/styles/vehicle.css";
import "@/styles/itinerary.css";
import "@/styles/map.css";
import "@/styles/overlays.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "AI Trip Planning — In-car demo",
  description: "Interactive demo of an AI-assisted multi-stop trip planner for a car's centre screen. Demo Mode, San Diego.",
};

export const viewport: Viewport = { themeColor: "#000000", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
