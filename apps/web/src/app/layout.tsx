import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { APP_NAME } from "@primeo/shared";
import { ErrorMonitor } from "@/components/error-monitor";
import { ServiceWorkerRegistrar } from "@/components/service-worker";
import { themeAttribute, THEME_COOKIE } from "@/services/profile/theme";
import "@fontsource-variable/inter";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Centre de commandement de Primeo.",
  applicationName: APP_NAME,
  robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Primeo",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0B1B3A" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1B3A" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Thème choisi par la personne, mémorisé dans un cookie : appliqué dès le premier rendu.
  const theme = themeAttribute((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="fr" {...(theme ? { "data-theme": theme } : {})}>
      <body className="bg-canvas text-ink antialiased">
        <ErrorMonitor />
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );
}
