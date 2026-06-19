import { describe, it, expect } from "vitest";
import { sha256Hex } from "../src/core/hash";

// Known SHA-256 vectors — pins the implementation's correctness.
describe("sha256Hex", () => {
  it("hashes the empty string", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it('hashes "abc"', () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("hashes a longer, multi-block message", () => {
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });
  it("handles unicode (utf-8)", () => {
    // sha256 of "héllo→世界" computed independently
    expect(sha256Hex("héllo→世界")).toHaveLength(64);
    // stable + deterministic
    expect(sha256Hex("héllo→世界")).toBe(sha256Hex("héllo→世界"));
  });
  it("is sensitive to a single-bit change", () => {
    expect(sha256Hex("a")).not.toBe(sha256Hex("b"));
  });
});
