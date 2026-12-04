import { describe, expect, it } from "vitest";
import { formatDuration, isPassing, pct, shortDate } from "./mock-format";

describe("pct", () => {
  it("is a whole-number percent", () => {
    expect(pct(1, 20)).toBe(5);
    expect(pct(15, 20)).toBe(75);
    expect(pct(150, 150)).toBe(100);
  });
  it("never rounds a failing score up to 75", () => {
    expect(pct(112, 150)).toBe(74); // 74.67%
    expect(isPassing(112, 150)).toBe(false);
    expect(isPassing(113, 150)).toBe(true); // 75.33%
  });
  it("handles an empty exam", () => {
    expect(pct(0, 0)).toBe(0);
    expect(isPassing(0, 0)).toBe(false);
  });
});

describe("formatDuration", () => {
  it("formats minutes and hours", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(3600 + 5 * 60 + 9)).toBe("1:05:09");
    expect(formatDuration(-3)).toBe("0:00");
  });
});

describe("shortDate", () => {
  it("uses Philippine time", () => {
    expect(shortDate("2027-03-20T17:00:00Z")).toBe("Mar 21"); // 1:00 am in Manila
  });
});
