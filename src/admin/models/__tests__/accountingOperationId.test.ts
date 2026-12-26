import { describe, expect, it, vi } from "vitest";
import { accountingOperationId } from "../accountingOperationId";

describe("secure accounting operation identifier", () => {
  it("uses native randomUUID without requesting additional bytes", () => {
    const randomUUID = vi.fn(() => "12345678-1234-4234-9234-123456789abc");
    const getRandomValues = vi.fn();
    expect(accountingOperationId({ randomUUID, getRandomValues } as unknown as Crypto))
      .toBe("12345678-1234-4234-9234-123456789abc");
    expect(getRandomValues).not.toHaveBeenCalled();
  });
  it("uses 128 bits of secure entropy and sets UUID version/variant for older webviews", () => {
    const getRandomValues = vi.fn((buffer: Uint8Array) => buffer.fill(255));
    expect(accountingOperationId({ getRandomValues } as unknown as Crypto))
      .toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(getRandomValues.mock.calls[0][0]).toHaveLength(16);
  });
  it("fails closed when secure generation is unavailable", () => {
    expect(() => accountingOperationId({} as Crypto)).toThrow(new TypeError("ACCOUNTING_SECURE_RANDOM_UNAVAILABLE"));
  });
});
