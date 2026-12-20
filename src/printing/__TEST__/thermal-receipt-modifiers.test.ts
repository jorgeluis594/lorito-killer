import { describe, expect, test } from "vitest";
import { addItems, text } from "@/printing/thermal-receipt-renderer";
import type { PrintCommand } from "@/printing/types";

const rendered = (items: Parameters<typeof addItems>[2]["order"]["items"], columns = 48) => {
  const commands: PrintCommand[] = [];
  addItems(commands, columns, { order: { items } });
  return commands.map((c) => (c.type === "text" ? c.value : `<${c.type}>`));
};

const burger = {
  name: "Hamburguesa clásica",
  quantity: 1,
  unitPrice: 28,
  netTotal: 28,
  discountAmount: 0,
};

describe("ticket con sublíneas de modificadores", () => {
  test("muestra «· Extra queso   + S/ 3.00» y «· Punto de cocción: Jugoso» sin importe", () => {
    const lines = rendered([
      {
        ...burger,
        modifiers: [
          { text: "Punto de cocción: Jugoso", cost: null },
          { text: "Extra queso", cost: "+ S/\u00a03.00" },
        ],
      },
    ]);
    const cooking = lines.find((l) => l.includes("Punto de cocción"))!;
    expect(cooking.trim()).toBe("· Punto de cocción: Jugoso");
    const cheese = lines.find((l) => l.includes("Extra queso"))!;
    expect(cheese).toMatch(/^\s*· Extra queso\s+\+ S\/ 3\.00$/);
    expect(cheese).toHaveLength(48);
  });

  test("la descripción va justo debajo del nombre y las sublíneas después", () => {
    const lines = rendered([
      {
        ...burger,
        description: "Evento del sábado",
        modifiers: [{ text: "Extra queso", cost: null }],
      },
    ]);
    const [name, description, sub] = lines.slice(
      lines.findIndex((l) => l.startsWith("1 x")),
    );
    expect(name).toBe("1 x Hamburguesa clásica");
    expect(description.trim()).toBe("Evento del sábado");
    expect(sub.trim()).toBe("· Extra queso");
  });

  test("una sublínea larga se parte sin pasar el ancho del papel", () => {
    const lines = rendered(
      [
        {
          ...burger,
          modifiers: [
            { text: "Salsas: Mayonesa, Ají, Ketchup, Mostaza, Crema de rocoto", cost: "+ S/\u00a01.50" },
          ],
        },
      ],
      32,
    );
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
    expect(lines.join("\n")).toContain("+ S/ 1.50");
  });

  test("un ítem agrupado con descuento sumado muestra su renglón de descuento", () => {
    const lines = rendered([
      { ...burger, name: "Limonada", quantity: 2, unitPrice: 5, netTotal: 10, discountAmount: 1 },
    ]);
    expect(lines.some((l) => /Descuento\s+- 1\.00/.test(l))).toBe(true);
  });

  test("una línea sin modificadores se imprime como antes", () => {
    const lines = rendered([burger]);
    expect(lines.some((l) => l.includes("·"))).toBe(false);
  });
});

void text;
