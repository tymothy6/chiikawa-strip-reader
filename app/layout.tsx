import "./globals.css";
import { RomajiTaps } from "./controls";
import { PanelLinks } from "./links";

export const metadata = { title: "Chiikawa reader", robots: { index: false, follow: false } };

// Applies the saved theme, readings and romaji settings before the page paints, so there's no flash.
const boot = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;if(localStorage.getItem("furigana")==="0")document.documentElement.classList.add("nofuri");if(localStorage.getItem("romaji")==="0")document.documentElement.classList.add("noromaji")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: boot }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@500;800&family=Noto+Sans+JP:wght@400;500&display=swap"
        />
      </head>
      <body>
        {children}
        <RomajiTaps />
        <PanelLinks />
      </body>
    </html>
  );
}
