import { ImageResponse } from "next/og";

export const alt = "Villa Wellsha: event place and Airbnb in Novaliches, Quezon City";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#1f3b2d", color: "#ffffff", padding: 72 }}>
        <div style={{ display: "flex", fontSize: 26, letterSpacing: 5, color: "#e8d9a9" }}>EVENT PLACE AND AIRBNB · NOVALICHES, QUEZON CITY</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 112, fontWeight: 700, letterSpacing: -3, lineHeight: 1.05 }}>Villa Wellsha</div>
          <div style={{ display: "flex", fontSize: 44, marginTop: 20, color: "#e9ece3" }}>The whole villa. Just your party.</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
          <div style={{ display: "flex", color: "#e9ece3" }}>One booking at a time</div>
          <div style={{ display: "flex", background: "#7f5c15", padding: "14px 30px", borderRadius: 8 }}>Check your date</div>
        </div>
      </div>
    ),
    size,
  );
}
