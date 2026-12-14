import { ImageResponse } from "next/og";

// Text monogram until a logo is supplied.
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#1f3b2d", color: "#f1e8d2", fontSize: 34, fontWeight: 700, letterSpacing: -1, borderRadius: 12 }}>
        VW
      </div>
    ),
    size,
  );
}
