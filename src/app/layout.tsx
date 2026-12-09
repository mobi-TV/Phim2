import React, { Suspense } from "react";
import type { Metadata } from "next";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import AIAssistant from "@/components/AIAssistant";
import { ChangelogModal } from "@/components/ChangelogModal";
import MovieModal from "@/components/MovieModal";
import SideToolbar from "@/components/SideToolbar";
import NavigationProgress from "@/components/NavigationProgress";
import { ModalProvider } from "@/context/ModalContext";
import { AuthProvider } from "@/context/AuthContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";

export const metadata: Metadata = {
  title: "Núi Phim - Xem Phim Online Miễn Phí Mới Nhất 4K HD Vietsub & Thuyết Minh",
  description:
    "Núi Phim - Trang web xem phim online miễn phí chất lượng cao 4K HD Vietsub & Thuyết Minh. Kho phim lẻ, phim bộ, hoạt hình cập nhật liên tục tại Núi Phim.",
  keywords: [
    "nui phim",
    "núi phim",
    "xem phim nui phim",
    "xem phim online",
    "phim vietsub",
    "phim thuyet minh",
    "phim le",
    "phim bo",
  ],
  openGraph: {
    title: "Núi Phim - Xem Phim Online Miễn Phí Mới Nhất 4K HD Vietsub & Thuyết Minh",
    description:
      "Núi Phim - Trang web xem phim online miễn phí chất lượng cao 4K HD Vietsub & Thuyết Minh. Kho phim lẻ, phim bộ, hoạt hình cập nhật liên tục tại Núi Phim.",
    url: "https://phim-three.vercel.app/",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <head>
        <link
          rel="stylesheet"
          href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css"
        />
        <link rel="preconnect" href="https://phimapi.com" />
        <link rel="preconnect" href="https://phimimg.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://hieugaphim.fun" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://image.tmdb.org" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://phim.nguonc.com" />
        <link rel="dns-prefetch" href="https://vsmov.com" />
        <link rel="dns-prefetch" href="https://fiml4k.fun" />
        <link rel="dns-prefetch" href="https://m-center.onflixcdn.com" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script
          type="speculationrules"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              prefetch: [
                {
                  source: "document",
                  where: {
                    or: [
                      { href_matches: "/xem-phim/*" },
                      { href_matches: "/danh-sach/*" },
                      { href_matches: "/the-loai/*" },
                      { href_matches: "/quoc-gia/*" },
                    ],
                  },
                  eagerness: "moderate",
                },
              ],
              prerender: [
                {
                  source: "document",
                  where: { href_matches: "/xem-phim/*" },
                  eagerness: "conservative",
                },
              ],
            }),
          }}
        />
      </head>
      <body suppressHydrationWarning>
        <ErrorBoundary>
          <AuthProvider>
            <ModalProvider>
              <Suspense fallback={null}>
                <NavigationProgress />
              </Suspense>
              <Navbar />
              <SideToolbar />
              {children}
              <Footer />
              <MovieModal />
              <AIAssistant />
              <ChangelogModal />
            </ModalProvider>
          </AuthProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
