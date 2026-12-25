import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BusinessCast — Festival Sales Planner",
  description:
    "Festival sales and import planner for Bangladesh businesses that buy from China. Forecast festival demand, plan orders and shipments backwards from Eid, Puja and Chinese New Year.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
