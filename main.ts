// News image entry for make.fun: news-image-20261205.
// Copies the finished front page (entry.png) to $MAKEFUN_OUTPUT_DIR
// after checking it is a whole JPEG or PNG within the gate limits.
// No network, no randomness, no clock: two runs write identical bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1048576; // 1 MiB
const MAX_DIMENSION = 1024; // 1024 x 1024 pixels

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fail(message: string): never {
  throw new Error(`entry check failed: ${message}`);
}

function readPngDimensions(data: Buffer): { width: number; height: number } {
  // PNG: 8-byte signature, then 4-byte length + 4-byte "IHDR", then width/height.
  if (data.length < 24) fail("PNG file is too short to hold an IHDR chunk");
  if (data.toString("ascii", 12, 16) !== "IHDR") fail("PNG first chunk is not IHDR");
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
  };
}

function readJpegDimensions(data: Buffer): { width: number; height: number } {
  // JPEG: walk the marker segments until a start-of-frame marker (SOF0/SOF2).
  let offset = 2;
  while (offset + 9 < data.length) {
    if (data[offset] !== 0xff) fail("JPEG has a malformed marker segment");
    const marker = data[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > data.length) {
      fail("JPEG segment length runs past the end of the file");
    }
    if (marker === 0xda) {
      // Start of scan: entropy-coded data follows, so no frame header
      // can appear after this point in a valid file.
      fail("JPEG reached start-of-scan with no start-of-frame segment");
    }
    if (marker === 0xc0 || marker === 0xc2) {
      return {
        height: data.readUInt16BE(offset + 5),
        width: data.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  fail("JPEG has no start-of-frame segment");
}

function checkWholeImage(data: Buffer, format: string): void {
  // A whole JPEG runs through to its end-of-image marker; a whole PNG
  // ends with the IEND chunk (12 bytes: length 0, "IEND", CRC).
  if (format === "JPEG") {
    if (data.length < 2 || data[data.length - 2] !== 0xff || data[data.length - 1] !== 0xd9) {
      fail("JPEG is truncated: no end-of-image marker at the end of the file");
    }
  } else {
    const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44]);
    if (data.length < 12 || !data.subarray(data.length - 12, data.length - 4).equals(iend)) {
      fail("PNG is truncated: no IEND chunk at the end of the file");
    }
  }
}

function validateImage(data: Buffer): { format: string; width: number; height: number } {
  if (data.length === 0) fail("entry.png is empty");
  if (data.length > MAX_BYTES) {
    fail(`entry.png is ${data.length} bytes, over the 1 MiB limit`);
  }
  let format: string;
  let dimensions: { width: number; height: number };
  if (data.subarray(0, 3).equals(JPEG_MAGIC)) {
    format = "JPEG";
    dimensions = readJpegDimensions(data);
  } else if (data.subarray(0, 8).equals(PNG_MAGIC)) {
    format = "PNG";
    dimensions = readPngDimensions(data);
  } else {
    fail("entry.png is neither a JPEG nor a PNG (unknown magic bytes)");
  }
  checkWholeImage(data, format);
  if (dimensions.width === 0 || dimensions.height === 0) {
    fail("image has a zero width or height");
  }
  if (dimensions.width > MAX_DIMENSION || dimensions.height > MAX_DIMENSION) {
    fail(`image is ${dimensions.width}x${dimensions.height}, over the 1024x1024 limit`);
  }
  return { format, ...dimensions };
}

function copyAndVerify(source: string, outDir: string, expected: Buffer): string {
  mkdirSync(outDir, { recursive: true });
  const target = join(outDir, "entry.png");
  copyFileSync(source, target);
  const copied = readFileSync(target);
  if (!copied.equals(expected)) fail("the copied entry.png differs from the source");
  return target;
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = join(here, "entry.png");
  if (!existsSync(source)) fail("entry.png is missing from the repository");
  const data = readFileSync(source);
  const info = validateImage(data);

  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const target = copyAndVerify(source, outDir, data);
  const size = statSync(target).size;
  console.log(
    `wrote ${target} (${info.format} ${info.width}x${info.height}, ${size} bytes, verified byte-identical)`,
  );
}

main();
