import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#1f3b2d", color: "#f1e8d2", fontSize: 92, fontWeight: 700, letterSpacing: -3 }}>
        VW
      </div>
    ),
    size,
  );
}
