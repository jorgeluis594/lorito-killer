import { describe, expect, test } from "vitest";
import { isSerializationConflict } from "@/lib/prisma-errors";

describe("isSerializationConflict", () => {
  test("reconoce P2034 y el 40001 que Prisma informa como P2010", () => {
    expect(isSerializationConflict({ code: "P2034" })).toBe(true);
    expect(
      isSerializationConflict({ code: "P2010", meta: { code: "40001" } }),
    ).toBe(true);
  });

  test("no confunde otros errores ni compara el código 40001 directo", () => {
    expect(isSerializationConflict({ code: "40001" })).toBe(false);
    expect(
      isSerializationConflict({ code: "P2010", meta: { code: "23505" } }),
    ).toBe(false);
    expect(isSerializationConflict({ code: "P2002" })).toBe(false);
    expect(isSerializationConflict(new Error("boom"))).toBe(false);
  });
});
