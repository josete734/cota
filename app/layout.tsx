import type { Metadata } from "next";
import "./style.css";
import "./studio.css";

export const metadata: Metadata = {
  title: "Cota · Estudio de visión",
  description: "Revisa detecciones y entrena modelos con tus imágenes.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
