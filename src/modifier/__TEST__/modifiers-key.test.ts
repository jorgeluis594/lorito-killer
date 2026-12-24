import { describe, expect, test } from "vitest";
import { modifiersKey } from "@/modifier/modifiers-key";

describe("modifiersKey", () => {
  test("fusiona el mismo producto con los mismos modificadores en distinto orden", () => {
    const first = modifiersKey([
      { optionId: "b", quantity: 1 },
      { optionId: "a", quantity: 2 },
    ]);
    const second = modifiersKey([
      { optionId: "a", quantity: 2 },
      { optionId: "b", quantity: 1 },
    ]);

    expect(first).toBe("a:2|b:1");
    expect(second).toBe(first);
  });

  test("devuelve una huella vacía sin modificadores", () => {
    expect(modifiersKey([])).toBe("");
  });

  test("la cantidad distingue las huellas", () => {
    expect(modifiersKey([{ optionId: "a", quantity: 1 }])).not.toBe(
      modifiersKey([{ optionId: "a", quantity: 2 }]),
    );
  });

  test("no modifica la lista recibida", () => {
    const selections = [
      { optionId: "b", quantity: 1 },
      { optionId: "a", quantity: 1 },
    ];
    modifiersKey(selections);
    expect(selections[0].optionId).toBe("b");
  });
});
