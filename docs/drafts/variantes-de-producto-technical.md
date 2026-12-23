# Variantes de producto: diseño técnico

**Estado:** diseño cerrado, sin implementar. Basado en [`variantes-de-producto.md`](variantes-de-producto.md). Base: `main` en `80199f23`. Referencia reutilizada: repositorio Yoyos en `36674b91`.

## 1. Objetivo técnico

Agrupar filas de `Product` bajo un `ProductGroup` sin cambiar qué se vende ni qué descuenta stock. `OrderItem`, `StockTransfer`, `PackageItem`, `ProductModifier`, `OrderRoundItem` y la API de integraciones siguen apuntando a `productId`.

```text
ProductGroup  «Adidas F50 Club»   options: Color[Rojo, Negro], Talla[40, 41, 42]
   ├── Product  «Adidas F50 Club - Rojo / 40»   price, stock, sku   ◄── OrderItem, StockTransfer,
   ├── Product  «Adidas F50 Club - Rojo / 41»   price, stock, sku       PackageItem, ProductModifier
   └── ...
Product  «Gorra Nike»   groupId = null   (sin cambios)

Ficha ──► saveProductGroup (acción) ──► planProductGroupSave (pura) ──► transacción
Nueva venta ──► GET /api/products/catalog ──► VariantSelector ──► Product ──► carrito y cobro actuales
```

## 2. Decisiones

| Tema | Decisión |
| --- | --- |
| Modelo | La variante es un `Product` con `groupId` y `variantKey`. No existe `ProductVariant`: obligaría a migrar ventas, stock, packs, mesas y la API |
| Opciones y valores | Un JSON ordenado en `ProductGroup.options`, validado con Zod al leer y al escribir. Nada consulta ni filtra por opción en SQL, así que tres tablas como las de Yoyos no aportan |
| Combinación | `variantKey` contiene los ids de los valores. Es la única fuente: la combinación se deriva cruzándola con `options`. No se guarda un segundo mapa |
| Nombre | `Product.name` guarda el nombre completo, escrito por el servidor. Las lecturas de nombre de venta, ticket, comprobante, mesas, packs, reportes y búsqueda no cambian |
| Datos comunes | Descripción, destino, categorías y modificadores se escriben en cada variante. `ProductGroup` solo guarda nombre y opciones; la ficha lee los comunes de la primera variante. Así ninguna lectura actual aprende a heredar |
| Visibilidad | `Product.hidden` por variante. No existe `ProductGroup.hidden`; el grupo está oculto si todas lo están |
| Una sola escritura | Crear, convertir, vincular y editar son el mismo caso de uso, `saveProductGroup`. Convertir y vincular son variantes `existing` que aún no tenían grupo |
| Lectura agrupada | Función y ruta nuevas. `getMany` y `GET /api/products` no cambian: exportación, ajustes, packs y mesas siguen viendo cada variante |
| Editor | Se porta `shared/product-variants.ts` de Yoyos, recortado. Los componentes se escriben con las primitivas de este repo |
| Mesas, Para llevar y Delivery | Sin cambios: cada variante aparece como un producto suelto |
| Feature flag | Ninguno: se activa para todas las empresas |
| Dependencias nuevas | Ninguna |

## 3. Estado actual verificado

| Pieza | Ubicación | Estado |
| --- | --- | --- |
| Producto, tipos y esquemas | `src/product/types.ts`, `src/product/schema.ts` | Se amplía |
| Escritura de productos | `src/product/db_repository.ts` | Se modifica: cuatro mapeadores y dos funciones que se exportan |
| Búsqueda y paginación | `getMany`, `getTotal` en `src/product/db_repository.ts` | Se reutilizan sus condiciones. Buscan en tres pasos: `websearch_to_tsquery`, prefijo e `ILIKE` |
| Vector de búsqueda | Disparador `product_search_vector_trigger` sobre `name`, `sku` y `description` | Sin cambios: el nombre completo ya indexa los valores |
| Rutas de productos | `src/app/api/products/route.ts`, `src/app/api/products/[id]/route.ts` | `PUT` y `DELETE` reciben una guarda |
| Ocultar y desocultar | `src/product/actions.ts` | Reciben la misma guarda |
| Modificadores por producto | `setProductModifiers` en `src/modifier/db_repository.ts` | Se reutiliza dentro de la transacción |
| Venta | `priceRetailOrder`, `updateStock`, `settleOrder` | Sin cambios; trabajan con `productId` |
| Búsqueda en Nueva venta | `src/new-order/components/products-view/products-searcher.tsx` | Se modifica. Su `selectProduct(product)` recibe la variante elegida |
| Lectura por código | `GET /api/products/[id]`, que acepta id o `sku` | Sin cambios: ya devuelve la variante |
| Ficha | `src/product/components/form/single-product-modal-form.tsx` | Se modifica |
| Transacciones | `basePrisma()` y `withinTransaction` en `src/lib/prisma.ts` | Se usa `basePrisma().$transaction`, que recibe `tx` explícito y no cambia el cliente del proceso |
| Imágenes | `IMG_MAX_LIMIT = 1` en `src/product/constants.ts` | Sin cambios |
| Permisos | `src/authorization/permissions.ts`, recurso `products` | Sin cambios |

Lo que se reutiliza de Yoyos:

| Pieza en Yoyos | Destino | Cambio |
| --- | --- | --- |
| `shared/product-variants.ts` (480 líneas) | `src/product/groups/use-cases/variant-draft.ts` | Se quitan precios por volumen, fotos, moneda, visibilidad y constructores de cuerpo. `status` pasa a `hidden`. Se agrega vincular un producto existente |
| `shared/product-variants.test.mjs` (57 pruebas) | `src/product/groups/__TEST__/variant-draft.test.ts` | Se pasan a Vitest las que siguen aplicando |
| `presentation/option-buffer.ts` y sus 8 pruebas | `src/product/groups/use-cases/option-buffer.ts` | Importaciones |
| `domain/product-structure.ts` (441 líneas, 50 pruebas) | `src/product/groups/use-cases/plan-product-group-save.ts` | Referencia de reglas y de casos de prueba; el plan se escribe para este modelo |
| `presentation/option-editor.tsx` y `price-stock-card.tsx` | `src/product/groups/components/` | Referencia de comportamiento. Dependen de `react-i18next`, React Router y otros componentes |

## 4. Brechas que cierra este diseño

1. No existe relación entre productos de un mismo modelo (§7).
2. No hay escritura atómica de varios productos (§5.1, §11).
3. El catálogo pagina productos, no modelos (§5.3).
4. La venta no permite elegir una combinación (§10).
5. Las escrituras actuales romperían un grupo: `singleProductToPrisma` y sus tres equivalentes copian con `...data` lo que reciben. `hideProduct` les pasa el producto leído de la base y la ficha devuelve el producto completo. Con `groupId` en la fila, ese escalar llegaría a Prisma junto a `company: { connect }`, y Prisma no admite mezclar ambas formas: fallaría la edición de **cualquier** producto. Los cuatro mapeadores apartan `groupId` y `variantKey` (§7).
6. Editar una variante como producto suelto desde una pestaña antigua cambiaría su nombre completo (§8).

## 5. Casos de uso

Pertenecen a `product`, en `src/product/groups/`, con la forma de `src/order/rounds`.

### 5.1 `planProductGroupSave` (nuevo, puro)

`src/product/groups/use-cases/plan-product-group-save.ts`. Decide si el guardado es válido y qué se escribe.

- **Entrada:** `SaveProductGroupInput` (§6) y el estado leído bajo bloqueo.
- **Salida:** `response<ProductGroupPlan>`.

```ts
export type ProductGroupState = Readonly<{
  /** null al crear o convertir. */
  group: ProductGroup | null;
  /** Productos del grupo y los que la entrada quiere vincular. */
  products: ReadonlyArray<{
    id: string;
    groupId: string | null;
    groupName: string | null;
    variantKey: string | null;
    productType: "SINGLE_PRODUCT" | "PACKAGE_PRODUCT" | "SERVICE_PRODUCT" | "DISH";
    unitType: "UNIT" | "KG" | null;
    name: string;
    stock: number;
    hasSales: boolean;
    packageNames: readonly string[];
  }>;
  /** Productos ajenos a la entrada que ya usan alguno de sus códigos. */
  skuOwners: ReadonlyArray<{ sku: string; productName: string }>;
}>;

export type ProductGroupPlan = Readonly<{
  options: readonly ProductGroupOption[];
  creates: ReadonlyArray<PlannedVariant & { stock: number }>;
  updates: readonly PlannedVariant[];
  deletes: readonly string[];
}>;

export type PlannedVariant = Readonly<{
  productId: string;
  name: string;
  variantKey: string;
  sku: string | null;
  price: number;
  purchasePrice: number | null;
  hidden: boolean;
}>;
```

Orden de verificación:

1. Versión: con grupo existente, `expectedUpdatedAt` coincide con `group.updatedAt`; si no, `ProductGroupChanged`. Sin `expectedUpdatedAt` y con grupo existente, `ProductGroupExists`.
2. Opciones: límites, nombres y valores sin repetir, ids únicos. Todas las opciones guardadas siguen presentes.
3. Cada variante tiene un valor existente de cada opción y ninguna combinación se repite.
4. Una variante que ya era del grupo conserva todos los valores de su `variantKey`; solo puede ganar los de opciones nuevas.
5. Un producto vinculado es `SINGLE_PRODUCT`, `UNIT` y no tiene grupo.
6. Todo producto del grupo está en `variants` o en `deletedProductIds`. Uno omitido es una entrada inválida, nunca una eliminación silenciosa.
7. Cada eliminado cumple `variantDeletionBlock` y queda al menos una variante.
8. Una variante que pasa a oculta no está en un pack.
9. Códigos sin repetir en la entrada ni en `skuOwners`, sin distinguir mayúsculas.
10. Los valores que quedan sin variantes se quitan de `options`. Una opción guardada nunca queda vacía, porque siempre queda una variante.
11. Compone el nombre completo de cada variante.

`updates` no lleva `stock`: no existe forma de escribir el de una variante guardada desde aquí.

### 5.2 Funciones puras compartidas

- `variantKey(valueIds)`: ids ordenados alfabéticamente y unidos con `|`. Reordenar opciones no lo cambia.
- `variantValues(options, key)`: valores en el orden de las opciones, o `null` si la clave no corresponde.
- `variantFullName(groupName, values)`: `«Adidas F50 Club - Rojo / 42»`.
- `sortVariants(options, variants)`: orden de opciones y valores.
- `variantDeletionBlock(product)`: `"sales" | "stock" | "package" | null`. La usan el plan y la eliminación del grupo.
- `selectableValues(options, variants, chosen)`: valores disponibles en el selector según lo elegido.

### 5.3 `getCatalogEntries` y `getCatalogTotal` (repositorio, nuevos)

`src/product/groups/catalog-repository.ts`. Reciben los parámetros de `getMany`, con `companyId` obligatorio, y devuelven `response<CatalogEntry[]>` y `response<number>`.

1. Obtiene claves con una consulta: `COALESCE(p."groupId", p."id")` agrupado, filtrado por `companyId`, `hidden`, tipo, categoría, stock y texto. Ordena por agregado y aplica `LIMIT` y `OFFSET` sobre las claves.
2. Conserva los tres pasos de búsqueda de `getMany`. El total usa el paso que dio resultados, como `getTotal`.
3. Carga los productos cuyas claves salieron, con `photos`, `categories` y grupo. Trae todas las variantes visibles del grupo, no solo las que coincidieron; con `includeHidden`, también las ocultas.
4. Arma las entradas en el orden de las claves.

| Orden pedido | Expresión |
| --- | --- |
| Nombre | `MIN(COALESCE(g."name", p."name"))` |
| Stock | `SUM(p."stock")`, con el mismo tratamiento de nulos que hoy |
| Fecha de creación | `MAX(p."createdAt")` |
| Desempate | La clave. Evita que una fila se repita o falte entre páginas |

El orden por stock y por fecha suma solo las variantes que coincidieron con la búsqueda y los filtros; la fila muestra el total de todas. El filtro «sin stock» se aplica en los tres pasos de búsqueda, mientras que `getMany` lo ignora en los dos primeros.

Las columnas salen de una lista fija, como `SQL_ORDERABLE_PRODUCT_COLUMNS`. Un `options` guardado que no pasa el esquema se registra y sus productos se devuelven sueltos: siguen siendo vendibles.

### 5.4 Ciclo de vida del grupo (repositorio y acciones)

| Operación | Flujo |
| --- | --- |
| `setProductGroupHidden` | Bloquea el grupo; al ocultar rechaza si una variante está en un pack; al desocultar valida el destino con `assertActiveKitchen`; escribe `hidden` en todas |
| `ungroupProducts` | Bloquea el grupo; pone `groupId` y `variantKey` en `null`; borra el grupo. Los nombres no cambian |
| `deleteProductGroup` | Bloquea grupo y productos; exige que ninguna variante tenga `variantDeletionBlock`; borra variantes y grupo |

### 5.5 Existentes que cambian

- `updateProductWithin`: si la fila tiene `groupId`, devuelve `ProductGrouped` sin escribir. Cubre `PUT`, `hideProduct` y `unhideProduct`.
- `productRemoverCreator` y `deleteProduct`: la ruta rechaza con `ProductGrouped` antes de llamarlos.
- `assertActiveKitchen` y `prismaToProduct` se exportan.

## 6. Dominio y tipos

En `src/product/groups/types.ts`:

```ts
export type ProductGroupOption = Readonly<{
  id: string;
  name: string;
  values: readonly Readonly<{ id: string; name: string }>[];
}>;

export type ProductGroup = Readonly<{
  id: string;
  companyId: string;
  name: string;
  options: readonly ProductGroupOption[];
  updatedAt: Date;
}>;

export type ProductVariant = SingleProduct & Readonly<{ groupId: string; variantKey: string }>;

/** Una fila del catálogo: un producto suelto o un modelo con sus variantes en orden. */
export type CatalogEntry =
  | Readonly<{ kind: "product"; product: Product }>
  | Readonly<{ kind: "group"; group: ProductGroup; variants: readonly ProductVariant[] }>;
```

| Tipo | Por qué no basta uno existente |
| --- | --- |
| `ProductGroup` | `Product` tiene precio y stock obligatorios; el modelo no tiene ninguno |
| `ProductVariant` | Garantiza que `groupId` y `variantKey` existen juntos |
| `CatalogEntry` | Una fila ya no equivale a un producto. Un tipo nuevo dentro de `Product` obligaría a revisar cada uso de `Product` |

`ProductBase` gana `groupId?: string | null` y `variantKey?: string | null`, solo de lectura.

Esquema de entrada en `src/product/groups/schema.ts`:

```ts
const VariantBase = {
  productId: z.string().uuid(),
  valueIds: z.array(z.string().uuid()).min(1).max(3),
  sku: SkuSchema.nullable(),
  price: MoneySchema.refine((value) => value > 0),
  purchasePrice: MoneySchema.nullable(),
  hidden: z.boolean(),
};

export const SaveProductGroupSchema = z.object({
  groupId: z.string().uuid(),
  /** Ausente al crear o convertir; `updatedAt` visto al editar. */
  expectedUpdatedAt: z.string().datetime().optional(),
  name: z.string().trim().min(3).max(200),
  description: z.string(),
  /** Ausente = no se toca; null = sin destino. */
  kitchenId: z.string().uuid().nullable().optional(),
  categoryIds: z.array(z.string()),
  /** Ausente = no se tocan. */
  modifierIds: z.array(z.string().min(1)).max(100).optional(),
  /** Ausente = cada variante conserva la suya; null = se quita de todas. */
  photo: PhotoSchema.nullable().optional(),
  options: ProductGroupOptionsSchema,
  variants: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("new"), ...VariantBase, initialStock: z.number().int().nonnegative() }),
    z.object({ kind: z.literal("existing"), ...VariantBase }),
  ])).min(1).max(100),
  deletedProductIds: z.array(z.string().uuid()),
});
```

- `MoneySchema` acepta hasta dos decimales y rechaza el exceso, sin redondear.
- `ProductGroupOptionsSchema` valida de 1 a 3 opciones, de 1 a 30 valores y nombres de 1 a 30 caracteres. Se usa también al leer el JSON guardado.
- Los ids los genera el cliente. Son estables ante un reintento.
- `kind: "new"` con un `productId` que ya existe se rechaza; nunca actualiza.

`ErrorResponse["type"]` en `src/lib/types.ts` suma `ProductGroupChanged`, `ProductGroupExists`, `ProductGroupInvalid` y `ProductGrouped`, y el campo opcional `rows?: { productId: string; field: "price" | "sku" | "product" | "delete" | "hidden"; message: string }[]` para marcar filas.

## 7. Persistencia

```prisma
model ProductGroup {
  id        String    @id @default(uuid())
  companyId String
  company   Company   @relation(fields: [companyId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  name      String
  options   Json
  products  Product[]
  createdAt DateTime  @default(now())
  updatedAt DateTime  @updatedAt

  @@index([companyId])
}

model Product {
  // …
  groupId    String?
  group      ProductGroup? @relation(fields: [groupId], references: [id], onDelete: SetNull, onUpdate: Cascade)
  variantKey String?

  @@unique([groupId, variantKey])
}
```

- **Migración:** `add_product_groups`. Solo agrega una tabla, dos columnas nulas, una clave foránea y un índice. No reescribe filas. Crear el índice único y la clave foránea bloquea escrituras en `Product` por un momento; se aplica fuera de hora de atención.
- **Filas existentes:** quedan con ambos campos en `null`. PostgreSQL admite muchos nulos en el índice único.
- **Reversión:** el código anterior ignora la tabla y las columnas y ve cada variante como un producto suelto, con su nombre completo.
- **Código único:** no se agrega un índice por empresa y `sku`. Hoy no es único y el índice fallaría si existen repetidos. Se verifica dentro de la transacción.
- **Aislamiento:** la clave foránea no compara empresas. Todas las lecturas y escrituras de `src/product/groups` filtran por `companyId`, también los productos que se vinculan.
- **Mapeadores:** `singleProductToPrisma`, `packageProductToPrisma`, `serviceProductToPrisma` y `dishProductToPrisma` apartan `groupId` y `variantKey`. Solo el repositorio de grupos los escribe.

Repositorios:

| Archivo | Funciones |
| --- | --- |
| `src/product/groups/db_repository.ts` | `findProductGroup`, `saveProductGroup`, `setProductGroupHidden`, `ungroupProducts`, `deleteProductGroup` |
| `src/product/groups/catalog-repository.ts` | `getCatalogEntries`, `getCatalogTotal` |

`saveProductGroup` recibe `planProductGroupSave` ya resuelto por importación directa: es una función pura de la misma feature.

## 8. Bordes de aplicación

Acciones en `src/product/groups/actions.ts`:

| Acción | Permiso | Después de confirmar |
| --- | --- | --- |
| `saveProductGroupAction` | `products:create` sin `expectedUpdatedAt`; `products:update` con él. Una entrada con variantes `existing` exige `products:update` siempre | `revalidatePath` del catálogo |
| `getProductGroupAction` | `products:read` | — |
| `setProductGroupHiddenAction` | `products:delete`, igual que `hideProduct` | `revalidatePath` |
| `ungroupProductsAction` | `products:update` | `revalidatePath` |
| `deleteProductGroupAction` | `products:delete` | `revalidatePath` |

- `companyId` y el rol salen de la sesión.
- Un cambio de `kitchenId` exige `ADMIN` y la función `restaurants` activa, como la ruta actual. Un cajero que no lo cambia puede guardar. Una variante nueva toma el destino de las existentes, también cuando guarda un cajero.
- `GET /api/products/catalog`: ruta nueva con `protectedRoute` y `products:read`. Acepta `q`, `categoryId`, `sortBy` y `limit`. El segmento fijo prevalece sobre `[id]`, como ya ocurre con `export`. Nunca devuelve ocultos.
- `PUT` y `DELETE /api/products/[id]` responden `409` con `ProductGrouped` si el producto es una variante.
- La página de Productos usa `getCatalogEntries` y `getCatalogTotal`. La exportación sigue con `getMany`.

## 9. Jobs, realtime e integraciones

No hay jobs ni avisos nuevos. La API de integraciones no cambia: `productoId` identifica una variante. `setProductModifiers` conserva las asignaciones gestionadas de cada variante. La futura tienda web vincula por el código de cada variante y puede leer el grupo sin cambios aquí.

## 10. Interfaz

| Archivo | Cambio |
| --- | --- |
| `src/product/groups/components/variants-section.tsx` | Nuevo. Opciones, tabla de variantes, combinaciones sin crear y **Aplicar a todas** |
| `src/product/groups/components/option-editor.tsx` | Nuevo. Un nombre y sus valores, con flechas para ordenar |
| `src/product/groups/components/link-existing-product.tsx` | Nuevo. Usa `ProductSelector` con `productType="SingleProduct"` y descarta los que tienen `groupId` o son por kilo |
| `src/product/groups/components/variant-selector.tsx` | Nuevo. Hoja o diálogo con `ToggleGroup` por opción; devuelve un `ProductVariant` |
| `src/product/groups/api_repository.ts` | Nuevo. `getCatalog` sobre la ruta nueva |
| `src/product/components/form/single-product-modal-form.tsx` | Con opciones, oculta precio, cantidad y código únicos y guarda con `saveProductGroupAction`. Sin opciones, el camino actual no cambia |
| `src/product/components/form/store.ts` | Estado para editar un grupo |
| `src/product/components/data-table/columns.tsx`, `products-data-table.tsx`, `cell-action.tsx` | La fila pasa de `Product` a `CatalogEntry`. Las acciones del grupo van en `src/product/groups/components/group-actions.tsx` |
| `src/new-order/components/products-view/products-searcher.tsx` | Usa `getCatalog`. Un producto suelto sigue directo a `selectProduct`; un grupo abre `VariantSelector` y su resultado entra a `selectProduct` |

- El borrador de variantes vive en el estado de la ficha, no en `react-hook-form`: agregar un valor cambia filas en bloque y las reglas ya están en `variant-draft.ts`.
- La imagen de un grupo se envía al guardar. No usa las rutas inmediatas de fotos, que escriben un solo producto.
- Las categorías de un grupo también se envían al guardar, no con las acciones inmediatas actuales.
- El carrito, el selector de modificadores, los totales y el cobro no cambian: reciben un `Product`.
- Historias nuevas: sección de variantes (vacía, seis variantes, errores, cien variantes) y selector (incompleto, sin stock, combinación inexistente).

## 11. Transacciones y concurrencia

`saveProductGroup` corre en una transacción `ReadCommitted` de `basePrisma().$transaction`:

1. Bloquea el grupo por `id` y `companyId` con `FOR UPDATE`, si existe.
2. Bloquea, ordenados por `id`, los productos del grupo y los que se vinculan.
3. Lee stock, ventas, packs y dueños de códigos.
4. Llama a `planProductGroupSave`. Un rechazo deshace la transacción.
5. Valida el destino con `assertActiveKitchen` si alguna variante queda visible.
6. Crea o actualiza el grupo y siempre toca `updatedAt`.
7. Borra, actualiza y crea productos. Las actualizaciones escriben campos concretos, nunca `stock`.
8. Escribe categorías e imagen cuando corresponde.
9. Llama a `setProductModifiers` por producto solo si llegó `modifierIds` o hay productos nuevos o vinculados.
10. Confirma. Un `P2002` sobre la clave primaria del grupo se traduce a `ProductGroupExists`.

| Situación simultánea | Resultado |
| --- | --- |
| Dos ediciones del mismo grupo | La segunda espera, lee otro `updatedAt` y recibe `ProductGroupChanged` |
| Dos grupos vinculan el mismo producto | La segunda espera, lo ve con `groupId` y se rechaza |
| Una venta mientras se guarda | La venta espera a la fila o termina antes. Su descuento se conserva porque el guardado no escribe `stock` |
| Una venta de la variante que se elimina | Si la venta confirma primero, hay ventas y se rechaza la eliminación. Si la eliminación confirma primero, la venta falla completa por clave foránea |
| Doble toque al crear | La segunda recibe `ProductGroupExists`; no hay duplicados |
| Dos guardados con el mismo código en productos distintos | Pueden coincidir y ambos guardarse. Ya ocurre hoy; sin índice único no se cierra |

El bloqueo de `FOR UPDATE` puede abortar con `P2034` un cobro `Serializable` que toque la misma fila. Ese flujo ya reintenta.

La transacción usa un `timeout` de 20 s, valor inicial ajustable por `PRODUCT_GROUP_SAVE_TIMEOUT_MS` y documentado en `.env.example`. El valor por defecto de Prisma, 5 s, puede no alcanzar para 100 variantes con modificadores.

## 12. Organización del código

```text
src/product/groups/
  types.ts  schema.ts  actions.ts  api_repository.ts
  db_repository.ts          escritura y ciclo de vida
  catalog-repository.ts     lectura agrupada
  use-cases/
    plan-product-group-save.ts
    variant-identity.ts     clave, valores, nombre, orden y bloqueo de eliminación
    variant-draft.ts        borrador del editor, portado de Yoyos
    option-buffer.ts        portado de Yoyos
    selectable-values.ts
  components/
src/product/__TEST__/groups/   pruebas unitarias, como src/order/__TEST__/rounds
tests/integration/product-groups.test.ts
tests/integration/product-catalog.test.ts
```

`product` usa `setProductModifiers`, exportada por `modifier`, como ya hace. `new-order` usa el selector y `getCatalog`, exportados por `product`. Ninguna otra feature cambia.

## 13. Observabilidad

| Evento | Nivel | Dónde | Campos |
| --- | --- | --- | --- |
| `product_group_saved` | info | Acción, tras confirmar | `companyId`, `userId`, `groupId`, `created`, `updated`, `linked`, `deleted`, `durationMs` |
| `product_group_rejected` | info | Acción | `companyId`, `userId`, `groupId`, `type`, `rowCount` |
| `product_group_save_failed` | error | Repositorio | `companyId`, `groupId`, `stage`, `variantCount`, `durationMs`, `err` |
| `product_group_hidden_changed` | info | Acción | `companyId`, `userId`, `groupId`, `hidden` |
| `product_group_ungrouped` | info | Acción | `companyId`, `userId`, `groupId`, `productIds` |
| `product_group_deleted` | info | Acción | `companyId`, `userId`, `groupId`, `productIds` |
| `product_group_options_invalid` | error | Repositorios de lectura | `companyId`, `groupId` |
| `product_catalog_failed` | error | Repositorio de catálogo | `companyId`, `stage`, `err` |

No se registran nombres de productos, precios ni códigos.

## 14. Pruebas

### Unitarias (`src/product/__TEST__/groups/`)

`variant-identity.test.ts`
- `test("la clave de la variante no cambia al reordenar las opciones")`
- `test("compone Adidas F50 Club - Rojo / 42 en el orden de las opciones")`
- `test("ordena 40, 41 y 42 como los escribió el usuario")`
- `test("bloquea eliminar una variante con ventas, con stock o dentro de un pack")`

`plan-product-group-save.test.ts`
- `test("crea seis variantes con su nombre completo a partir de dos colores y tres tallas")`
- `test("convierte un producto existente en variante y conserva su id")`
- `test("rechaza el guardado cuando el grupo cambió desde que se abrió la ficha")`
- `test("rechaza crear un grupo cuyo id ya existe")`
- `test("rechaza dos variantes con la misma combinación")`
- `test("rechaza valores repetidos sin distinguir mayúsculas ni espacios")`
- `test("rechaza una entrada que omite una variante guardada sin eliminarla")`
- `test("rechaza cambiar la talla de una variante guardada")`
- `test("asigna el valor elegido a las variantes guardadas al agregar una opción")`
- `test("rechaza vincular un producto por kilo, un pack o una variante de otro producto")`
- `test("marca la fila cuando el código ya se usa en otro producto con otras mayúsculas")`
- `test("rechaza eliminar la única variante")`
- `test("rechaza ocultar una variante que está en un pack")`
- `test("quita de la opción el valor que se quedó sin variantes")`
- `test("nunca planifica stock para una variante guardada")`

`product-group-schema.test.ts`
- `test("rechaza más de 3 opciones, 30 valores o 100 variantes")`
- `test("rechaza un precio con tres decimales en lugar de redondearlo")`
- `test("rechaza opciones guardadas con una forma desconocida")`

`variant-draft.test.ts` y `option-buffer.test.ts`
- Las pruebas de Yoyos que siguen aplicando.
- `test("la primera combinación conserva la cantidad y el código escritos y las demás empiezan en cero")`
- `test("vincular un producto existente trae su precio, stock y código a la fila")`

`selectable-values.test.ts`
- `test("deshabilita la talla que no existe en el color elegido")`
- `test("ignora las variantes ocultas")`

`variant-selector.test.tsx`
- `test("agrega la variante elegida y muestra su precio y su stock")`
- `test("no permite agregar mientras falta elegir la talla")`

`product-mappers.test.ts`
- `test("editar u ocultar un producto suelto no envía groupId ni variantKey a Prisma")`

### Integración (`tests/integration/`)

`product-groups.test.ts`
- `test("guarda el grupo con sus variantes, categorías, imagen y modificadores en una sola operación")`
- `test("no deja ninguna variante guardada cuando falla la asignación de modificadores")`
- `test("convertir un producto conserva su stock y sus ventas")`
- `test("una venta durante el guardado conserva su descuento de stock")`
- `test("dos ediciones simultáneas dejan un guardado y un aviso de cambio")`
- `test("dos grupos que vinculan el mismo producto dejan un solo dueño")`
- `test("no lee ni vincula productos de otra empresa")`
- `test("rechaza eliminar una variante que se vendió mientras la ficha estaba abierta")`
- `test("separar las variantes conserva nombre, stock, código y ventas")`
- `test("rechaza editar o eliminar una variante por la ruta de producto suelto")`
- `test("editar, ocultar y desocultar un producto suelto sigue funcionando")`
- `test("un cajero guarda variantes sin cambiar el destino y no puede cambiarlo")`
- `test("guarda 100 variantes con modificadores dentro del tiempo límite")`

`product-catalog.test.ts`
- `test("cuenta y pagina un producto con variantes como una sola fila")`
- `test("no repite ni omite filas al recorrer las páginas")`
- `test("encuentra el producto por el código de una variante y trae todas sus variantes")`
- `test("el filtro sin stock incluye el producto con una variante en cero")`
- `test("no devuelve variantes ocultas en la venta")`
- `test("la lista sin agrupar sigue devolviendo cada variante")`
- `test("vender una variante descuenta solo su stock y el comprobante lleva su nombre completo")`

### Verificación manual

- Lector de código real sobre una variante en Nueva venta.
- Ticket de 58 mm y 80 mm con un nombre completo largo.
- Ficha con 100 variantes en un celular.
- Comprobante de prueba con el nombre completo enviado al proveedor.

## 15. Límites y verificaciones durante la implementación

- **Indicador del inicio:** «sin stock» seguirá contando variantes, y la lista filtrada mostrará productos. Los números pueden diferir.
- **Nueva venta carga todo el catálogo** cuando no hay búsqueda, como hoy. Con variantes la respuesta trae las mismas filas de base de datos.
- **Verificar** el plan de la consulta agrupada con el catálogo más grande que exista. `Product` no tiene índice por `companyId`; se agrega solo si la medición lo pide.
- **Verificar** en datos reales si hay códigos repetidos en una empresa. No bloquean la entrega, pero impiden vincular bien la tienda web.

Fallas que ya existen, fuera de este diseño:

| Falla | Dónde | Efecto |
| --- | --- | --- |
| **Riesgo real.** Nueva venta comprueba el stock y luego descuenta sin condición | `src/order/use-cases/update-stock.ts`, `updateStock` en `src/stock-transfer/db_repository.ts` | Dos cobros simultáneos del último par pueden dejar el stock en negativo. `settleOrder` ya lo evita con `stock: { gte: … }` y sirve de modelo |

## 16. Plan de implementación

### Orden y paralelismo

Ola 1: T0. Ola 2: T1 y T2 en paralelo. Ola 3: T3 y T4 en paralelo.

### T0. Modelo y protección de las escrituras actuales

**Alcance:** migración `add_product_groups`, tipos, `variant-identity.ts`, tipos de error, mapeadores que apartan los campos nuevos y guarda `ProductGrouped`.
**Fuera de alcance:** guardar grupos y cualquier pantalla.
**Criterios de aceptación:**
1. Con la migración aplicada, editar, ocultar y desocultar «Gorra Nike» funciona igual que antes.
2. Un `PUT` sobre un producto con `groupId` responde `409` y no cambia la fila.
**Pruebas:** `variant-identity.test.ts`, `product-mappers.test.ts` y las de integración de producto suelto y de rechazo por ruta.
**Archivos:** `prisma/schema.prisma`, la migración, `src/lib/types.ts`, `src/product/types.ts`, `src/product/db_repository.ts`, `src/app/api/products/[id]/route.ts`, `src/product/groups/types.ts`, `src/product/groups/use-cases/variant-identity.ts`.
**Depende de:** nada.

### T1. Crear, convertir y editar un producto con variantes

**Alcance:** esquema, plan, `findProductGroup`, `saveProductGroup`, sus dos acciones, borrador portado, sección «Variantes» y estado de la ficha.
**Fuera de alcance:** catálogo agrupado, vincular existentes desde la ficha y ciclo de vida. El caso de uso ya acepta vinculados.
**Criterios de aceptación:** 1, 3, 7, 8 y 10 del documento de producto.
**Pruebas:** `plan-product-group-save.test.ts`, `product-group-schema.test.ts`, `variant-draft.test.ts`, `option-buffer.test.ts` y las de guardado en `product-groups.test.ts`.
**Archivos:** `src/product/groups/` salvo lo asignado a otras tareas, `src/product/components/form/single-product-modal-form.tsx`, `src/product/components/form/store.ts`, `.env.example`.
**Depende de:** T0.

### T2. Catálogo agrupado

**Alcance:** `catalog-repository.ts`, ruta `/api/products/catalog`, `api_repository.ts` y la fila de grupo en Productos.
**Fuera de alcance:** acciones del grupo y Nueva venta.
**Criterios de aceptación:** 2 y 12 del documento de producto. Con 11 productos, uno de ellos con seis variantes, la primera página de 10 muestra 10 filas y la segunda 1.
**Pruebas:** `product-catalog.test.ts`, salvo la de venta. Los grupos se siembran directo en la base.
**Archivos:** `src/product/groups/catalog-repository.ts`, `src/product/groups/api_repository.ts`, `src/app/api/products/catalog/route.ts`, `src/app/[subdomain]/dashboard/(dashboard)/products/page.tsx`, `src/product/components/data-table/`.
**Depende de:** T0.

### T3. Elegir la variante en Nueva venta

**Alcance:** `selectable-values.ts`, `variant-selector.tsx`, su historia e integración con el buscador.
**Fuera de alcance:** Mesas, Para llevar y Delivery.
**Criterios de aceptación:** 5 y 6 del documento de producto. Con un modificador obligatorio, después de la variante se abre su selector.
**Pruebas:** `selectable-values.test.ts`, `variant-selector.test.tsx` y la de venta en `product-catalog.test.ts`.
**Archivos:** los dos nuevos y `src/new-order/components/products-view/products-searcher.tsx`.
**Depende de:** T2.

### T4. Vincular existentes y ciclo de vida

**Alcance:** **Usar un producto existente**, y editar, ocultar, separar y eliminar desde el catálogo.
**Fuera de alcance:** quitar opciones guardadas.
**Criterios de aceptación:** 4, 9 y 11 del documento de producto.
**Pruebas:** las de vincular, separar, eliminar y ocultar en `product-groups.test.ts`.
**Archivos:** `link-existing-product.tsx`, `group-actions.tsx`, `variants-section.tsx`, `src/product/groups/db_repository.ts`, `src/product/groups/actions.ts`, `src/product/components/data-table/cell-action.tsx`.
**Depende de:** T1 y T2.

### Verificación final

`npm run lint`, `npm test`, `npm run build:dev` y las comprobaciones manuales de §14. Al fusionar, las reglas vigentes de ambos borradores pasan a `docs/variantes-de-producto.md`.

## 17. Decidido salvo objeción

- Las opciones se guardan como JSON en el grupo, no en tablas.
- El nombre completo se guarda en cada producto, y el servidor lo reescribe al renombrar.
- La unicidad del código se verifica al guardar, sin índice en la base.
