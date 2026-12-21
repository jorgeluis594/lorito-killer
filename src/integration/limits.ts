/**
 * Límites de la API (`api-integraciones.md`, «Límites»). Los marcados como
 * conservadores esperan la confirmación de FactPro; subirlos no rompe a ningún
 * cliente.
 */
export const REFERENCE_MAX = 100;
export const LINE_NOTES_MAX = 200;
export const NAME_MAX = 100;
export const LINE_DESCRIPTION_MAX = 200;
export const LINES_PER_REQUEST_MAX = 100;
export const SELECTIONS_PER_LINE_MAX = 20;
export const OPTIONS_PER_MODIFIER_MAX = 50;
export const PRODUCTS_PER_MODIFIER_MAX = 500;
/** `Decimal(10, 2)`: ocho enteros caben en la columna del costo. */
export const COST_INTEGER_DIGITS_MAX = 8;
