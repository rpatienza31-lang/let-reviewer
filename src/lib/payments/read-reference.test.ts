import { describe, expect, it } from "vitest";
import { readReference } from "./read-reference";

describe("readReference", () => {
  it("reads a GCash receipt, stopping at the date on the same line", () => {
    const text = "Sent via GCash\nAmount 499.00\nTotal Amount ₱499.00\nRef No. 5012 345 678901 Jun 5, 2026 3:04 PM";
    expect(readReference(text)).toBe("5012345678901");
  });
  it("reads the next line when the label stands alone", () => {
    expect(readReference("Reference Number\n7A2B 99C1 0042\nDate 12/05/2026")).toBe("7A2B99C10042");
  });
  it("accepts other label spellings", () => {
    expect(readReference("Ref. No: 9876543210")).toBe("9876543210");
    expect(readReference("Reference #: PP-20261205-0001")).toBe("PP202612050001");
    expect(readReference("Transaction ID  TXN88231907")).toBe("TXN88231907");
  });
  it("fixes letters that OCR mistakes for digits", () => {
    expect(readReference("Ref No. 5O12 345 67B9O1")).toBe("5012345678901");
  });
  it("falls back to a GCash-style number without a label", () => {
    expect(readReference("Paid to SHOP\n1234 567 890123\nJun 5")).toBe("1234567890123");
  });
  it("does not take a phone number or the amount", () => {
    expect(readReference("Send to 0917 123 4567\nAmount 499.00")).toBeNull();
  });
  it("returns null for nothing useful", () => {
    expect(readReference("")).toBeNull();
    expect(readReference("Ref No.\nJun 5, 2026")).toBeNull();
  });
});
