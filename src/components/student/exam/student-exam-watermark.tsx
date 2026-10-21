import type { CSSProperties } from "react";

import styles from "./student-exam-watermark.module.css";

const MAX_NAME_LENGTH = 60;
const ROTATION_DEGREES = -24;

/** Add to the question panel that renders the watermark so the layer is clipped to that card. */
export const studentExamWatermarkHost = styles.host;

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** One rotated name per tile, only as wide as the name, so the card shows two whole instances rather than a dense pattern. */
function watermarkTile(name: string) {
  const fontSize = Math.max(28, 46 - Math.max(0, name.length - 14) * 0.7);
  const textWidth = name.length * fontSize * 0.56;
  const radians = (Math.abs(ROTATION_DEGREES) * Math.PI) / 180;
  const width = Math.round(textWidth * Math.cos(radians) + fontSize * Math.sin(radians) + 16);
  const textHeight = textWidth * Math.sin(radians) + fontSize * Math.cos(radians);
  const svg = (height: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" transform="rotate(${ROTATION_DEGREES} ${width / 2} ${height / 2})" ` +
    `font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="1" fill="#000">${escapeXml(name)}</text></svg>`;
  const image = (height: number) => `url("data:image/svg+xml,${encodeURIComponent(svg(height))}")`;
  /* Spaced tile for the repeating mobile column; tight tile for the two placed desktop copies. */
  return { image: image(Math.round(textHeight + 150)), tightImage: image(Math.round(textHeight + 16)), width };
}

/**
 * Attribution watermark for question cards in Learn, Mock, Past Paper and objective results review.
 * A deterrent only: it does not stop screenshots or copying.
 * The name must come from the server-side student profile, never from client input.
 */
export function StudentExamWatermark({ name }: { name: string }) {
  const label = name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
  if (!label) return null;
  const tile = watermarkTile(label);
  const style = {
    "--exam-watermark-image": tile.image,
    "--exam-watermark-tight-image": tile.tightImage,
    "--exam-watermark-width": `${tile.width}px`,
  } as CSSProperties;
  return <div className={styles.watermark} style={style} aria-hidden="true" data-testid="exam-watermark" data-watermark-name={label} />;
}
