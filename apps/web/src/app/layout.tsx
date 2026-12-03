import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { APP_NAME } from "@primeo/shared";
import { ErrorMonitor } from "@/components/error-monitor";
import { themeAttribute, THEME_COOKIE } from "@/services/profile/theme";
import "@fontsource-variable/inter";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Centre de commandement de Primeo.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Thème choisi par la personne, mémorisé dans un cookie : appliqué dès le premier rendu.
  const theme = themeAttribute((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="fr" {...(theme ? { "data-theme": theme } : {})}>
      <body className="bg-canvas text-ink antialiased">
        <ErrorMonitor />
        {children}
      </body>
    </html>
  );
}
