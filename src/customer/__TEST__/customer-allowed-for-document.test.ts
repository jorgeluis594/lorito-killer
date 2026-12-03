import { describe, expect, test } from "vitest";
import { customerAllowedForDocument } from "../utils";
import type { BusinessCustomer, NaturalCustomer } from "../types";

const business = {
  _branch: "BusinessCustomer",
  documentType: "ruc",
  documentNumber: "20123456789",
  legalName: "Restaurante SAC",
} as BusinessCustomer;

const natural = {
  _branch: "NaturalCustomer",
  documentType: "dni",
  documentNumber: "12345678",
  fullName: "Ana Pérez",
} as NaturalCustomer;

describe("customerAllowedForDocument", () => {
  test("a receipt accepts a company identified by RUC", () => {
    expect(customerAllowedForDocument(business, "receipt")).toBe(true);
  });

  test("a receipt accepts a person", () => {
    expect(customerAllowedForDocument(natural, "receipt")).toBe(true);
  });

  test("an invoice accepts only a company", () => {
    expect(customerAllowedForDocument(business, "invoice")).toBe(true);
    expect(customerAllowedForDocument(natural, "invoice")).toBe(false);
  });

  test("a ticket accepts only a person", () => {
    expect(customerAllowedForDocument(natural, "ticket")).toBe(true);
    expect(customerAllowedForDocument(business, "ticket")).toBe(false);
  });
});
