// Decode uncompressed Windows BMPs into RGB before passing them to Sharp.
export function decodeBmp(input: Buffer) {
  if (input.length < 54 || input.toString("ascii", 0, 2) !== "BM") return null;
  const pixelOffset = input.readUInt32LE(10),
    headerSize = input.readUInt32LE(14);
  const width = input.readInt32LE(18),
    signedHeight = input.readInt32LE(22),
    height = Math.abs(signedHeight);
  const depth = input.readUInt16LE(28),
    compression = input.readUInt32LE(30);
  if (
    headerSize < 40 ||
    headerSize + 14 > pixelOffset ||
    input.readUInt16LE(26) !== 1 ||
    width <= 0 ||
    !height ||
    width * height > 45000000 ||
    ![1, 4, 8, 24, 32].includes(depth) ||
    compression !== 0
  )
    throw Object.assign(Error("Unsupported BMP layout"), { statusCode: 415 });
  const stride = Math.ceil((width * depth) / 32) * 4,
    palette = 14 + headerSize;
  if (pixelOffset + stride * height > input.length)
    throw Object.assign(Error("Incomplete BMP"), { statusCode: 415 });
  const rgb = Buffer.allocUnsafe(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = pixelOffset + (signedHeight < 0 ? y : height - y - 1) * stride;
    for (let x = 0; x < width; x++) {
      let pos = row + x * (depth / 8);
      if (depth <= 8) {
        const bit = x * depth,
          index =
            (input[row + (bit >> 3)] >> (8 - depth - (bit % 8))) &
            ((1 << depth) - 1);
        pos = palette + index * 4;
        if (pos + 3 > pixelOffset)
          throw Object.assign(Error("Invalid BMP palette"), {
            statusCode: 415,
          });
      }
      const target = (y * width + x) * 3;
      rgb[target] = input[pos + 2];
      rgb[target + 1] = input[pos + 1];
      rgb[target + 2] = input[pos];
    }
  }
  return { rgb, raw: { width, height, channels: 3 as const } };
}
