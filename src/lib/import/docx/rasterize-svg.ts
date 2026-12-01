import sharp from "sharp";

/** Rasterise a synthesised diagram SVG to PNG for storage buckets that disallow image/svg+xml. */
export async function rasterizeSvgToPng(svgBytes: Uint8Array): Promise<Uint8Array> {
  const png = await sharp(Buffer.from(svgBytes), { density: 192 }).png().toBuffer();
  return new Uint8Array(png);
}
