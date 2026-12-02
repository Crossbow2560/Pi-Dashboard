import { expect, it } from "vitest";
import { decodeBmp } from "./bmp";
it("decodes a padded 24-bit BMP row and rejects a truncated pixel array", () => {
  const data = Buffer.alloc(58);
  data.write("BM");
  data.writeUInt32LE(54, 10);
  data.writeUInt32LE(40, 14);
  data.writeInt32LE(1, 18);
  data.writeInt32LE(1, 22);
  data.writeUInt16LE(1, 26);
  data.writeUInt16LE(24, 28);
  data.set([7, 17, 33], 54);
  expect([...decodeBmp(data)!.rgb]).toEqual([33, 17, 7]);
  expect(() => decodeBmp(data.subarray(0, 56))).toThrow("Incomplete");
});
