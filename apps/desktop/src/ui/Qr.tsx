import { encode } from "uqr";

/** A QR code drawn as SVG rectangles (no innerHTML). */
export function Qr({ value, label }: { value: string; label: string }) {
  const { data, size } = encode(value, { ecc: "M", border: 2 });
  const cells: string[] = [];
  data.forEach((row, y) =>
    row.forEach((on, x) => {
      if (on) cells.push(`M${x} ${y}h1v1h-1z`);
    }),
  );
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="size-52 rounded-lg bg-white p-1" shapeRendering="crispEdges">
      <path d={cells.join("")} fill="#1e2b2f" />
    </svg>
  );
}
