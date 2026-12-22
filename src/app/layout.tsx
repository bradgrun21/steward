import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { WorkspaceHistory } from "@/components/workspace-back";
import { FileViewer } from "@/components/file-viewer";
import { APP_NAME } from "@/lib/constants";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Facilities management for churches: work orders, assets and scheduled maintenance.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f5c4c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">
        <WorkspaceHistory>{children}</WorkspaceHistory>
        <FileViewer />
      </body>
    </html>
  );
}
