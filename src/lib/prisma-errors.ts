/**
 * Conflicto de serialización de PostgreSQL: `P2034` o, en `$queryRaw` de
 * Prisma 5, `P2010` con `meta.code === "40001"`. Nunca se compara
 * `error.code === "40001"`.
 */
export const isSerializationConflict = (error: unknown) => {
  const code = (error as { code?: string }).code;
  return (
    code === "P2034" ||
    (code === "P2010" &&
      (error as { meta?: { code?: string } }).meta?.code === "40001")
  );
};
