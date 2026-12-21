import type { Metadata } from "next";
import "./style.css";
import "./studio.css";
import "./identity.css";

export const metadata: Metadata = {
  title: "Cota · Computer vision studio",
  description: "Review detections and train object detectors with your own images.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
