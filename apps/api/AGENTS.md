# AGENTS.md — apps/api

Reglas específicas de los systems que viven en la API. Las convenciones
transversales (Elysia, Drizzle, auth, validación, errores, tests) están en el
`AGENTS.md` de la raíz y siguen aplicando acá.

Lee este archivo antes de modificar:

| System | Archivos |
| --- | --- |
| Auth e integraciones | `src/auth.ts`, `src/integration-*.ts`, `src/schema/integration-*.ts`, `scripts/mcp*.ts` |
| Calendar | `src/events.ts`, `src/schema/event.ts`, `src/schema/event-completion.ts` |
| Credentials | `src/credentials.ts`, `src/credentials-crypto.ts`, `src/schema/credential.ts` |
| Finance | `src/payments.ts`, `src/dolar.ts`, `src/schema/payment.ts` |
| Notes | `src/notes.ts`, `src/note-versions.ts`, `src/public-notes.ts`, `src/schema/note.ts`, `src/schema/note-mutation.ts` |
| Storage | `src/files.ts`, `src/files-multipart.ts`, `src/files-storage.ts`, `src/public-files.ts`, `src/storage-grants.ts`, `src/schema/file.ts`, `src/schema/storage-grant.ts` |

## Cache

- **No hay query cache de Drizzle y no debe volver por defecto.** Neon HTTP y
  Upstash REST cuestan un round-trip similar: cachear en Redis una query que ya
  viaja en una sola ida no gana latencia, solo mueve el costo. La config
  `global: true` que existió pagaba además una invalidación REST por cada
  escritura para un cache que ningún select leía (todos hacían
  `$withCache(false)`). Por eso tampoco queda ningún `$withCache` en el código.
- Lo único cacheado por performance es **el ETag de cada índice**
  (`createIndexCache` en `http-cache.ts`, keys `<system>:index-tag:v1`).
  Revalidar es lo que la web hace en cada foco, reconexión y montaje, y la
  respuesta común es 304: ese poll se responde con un solo GET a Redis, sin
  query, sin transferir filas y sin despertar Neon. En un miss se corre la
  query completa, el tag se recalcula **desde el cuerpo** — nunca puede afirmar
  una frescura que el payload no tiene — y se resiembra. El payload no se
  cachea: la única repetición real es el 304, y cachear el cuerpo obligaría a
  duplicar el contrato de cada respuesta en un schema del valor cacheado.
- **Todo handler que ejecute INSERT/UPDATE/DELETE sobre tablas de un system
  invalida su index tag después de la sentencia y antes de responder**,
  incondicionalmente aunque la sentencia pueda no haber matcheado filas: un DEL
  de más es inofensivo y uno de menos sirve 304 sobre datos que cambiaron, que
  es peor que no cachear. En Storage eso incluye reconcile, folders y bulk. Un
  endpoint de escritura nuevo agrega su `invalidate()` y una fila al test
  table-driven de invalidación de su system.
- Redis caído nunca rompe un request: un tag ilegible es un miss (`safeParse`),
  un resembrado fallido se omite y una invalidación fallida se traga. El TTL de
  una hora (`INDEX_TAG_TTL_SECONDS`) no es la invalidación: solo acota cuánto
  puede durar un DEL perdido o la carrera entre un resembrado y una escritura
  concurrente.
- Deliberadamente sin cache: `GET /files/unreferenced` (cara pero acción manual
  rara, y su invalidación cruzaría Notes y Storage), los GET de una sola fila y
  los routers públicos (una ida barata, y despublicar debe cortar al instante),
  y los presigned links (la firma debe ser fresca). Los routers públicos además
  **escriben**: cada hit servido incrementa `view_count`, así que también
  invalidan el index tag de su system, con su propia instancia de
  `createIndexCache` sobre la misma key. La cotización y los
  settings ya tienen sus stores manuales (`dolar.ts`, `finance-settings.ts`,
  `calendar-settings.ts`).

## Integraciones y MCP

- El servidor stdio vive en `scripts/mcp.ts`. Para emitir un perfil desde la raíz, usa `bun --no-env-file apps/api/scripts/mcp-token.ts issue local demo calendar:read notes:read`. Acepta `production` para Neon y `all` para todos los permisos actuales. El administrador usa la conexión de la base del entorno y requiere un nombre único por cliente. Nunca pases el secreto por argumentos ni lo copies al repo.
- El cliente MCP ejecuta `bun --no-env-file <ruta absoluta>/apps/api/scripts/mcp.ts local demo` con el mismo entorno y nombre. El token dura 90 días. En Windows restringe la ACL de `~/.personal-mcp` al usuario antes de emitirlo. Para revocar usa `bun --no-env-file apps/api/scripts/mcp-token.ts revoke local demo`. Para renovar, revoca, emite y reinicia el cliente. La revocación conserva la auditoría.
- Para instalar una copia independiente del checkout en T3, compila desde la raíz con `bun build apps/api/scripts/mcp.ts --target=bun --outfile "$HOME/.personal-mcp/personal.mjs"` y usa la ruta absoluta al bundle en lugar de `mcp.ts`. Recompila después de modificar las herramientas.
- Un token opaco `pmt_` usa 32 bytes aleatorios. Postgres guarda SHA-256, permisos y vencimiento. El hook de entrada reserva una fila de auditoría antes de validar el cuerpo. El plugin de auth aplica el permiso por método y plantilla de ruta antes del handler, incluso en desarrollo. Agrega permisos explícitos en `integration-access.ts`. La sesión web conserva su propio flujo.
- `integration_request` registra cada llamada autenticada a la API, incluso la consulta al historial. El cuerpo validado y el estado previo se guardan antes de escribir. El resultado se completa al responder. Un estado nulo puede indicar una interrupción. No reintentes escrituras sin comprobar el estado actual. El snapshot es una lectura previa y puede haber cambios concurrentes. El permiso `audit:read` incluye información privada de todos los sistemas. No hay API para reescribir el historial.
- Para revertir, consulta `list_requests` y `read_request`, compara con el estado actual y usa la herramienta del sistema. La operación compensatoria también queda registrada. No se guardan valores de Credentials, cabeceras de autorización, URLs firmadas ni bytes de archivos. Las transferencias locales pasan por `~/Personal Transfers`. Los PUT y GET firmados de objetos ocurren fuera de la API. Prefiere `trash_file` para conservar los bytes. Un borrado definitivo puede perder también versiones de notas, cotizaciones y referencias.

## Auth

- El parámetro `redirect` de `/auth/google/login` acepta cualquier URL y el
  CORS refleja el origin **deliberadamente**: la API puede servir más
  front-ends que la web actual, y restringirlos a una allowlist es una decisión
  que el usuario ya rechazó. No lo "arregles".
- Access y refresh token comparten secreto y claim `email`; lo único que impide
  intercambiarlos es el claim `typ` (`'access'`/`'refresh'`): `authPlugin` solo
  acepta `access` y `/auth/refresh-token` solo `refresh`. **El check es un `if`
  explícito en cada punto de verificación**: el `schema` Zod de `@elysia/jwt`
  tipa `sign`/`verify` pero no rechaza un payload que no matchea en runtime
  (comprobado empíricamente), así que no lo trates como enforcement. No emitas
  un token sin `typ` ni relajes los checks.
- `authPlugin` sale de `createAuthPlugin(env.NODE_ENV)`. La factory existe para
  que los tests construyan la variante `production` y cubran el enforcement,
  inalcanzable bajo `.env.test`; el bypass de desarrollo vive únicamente dentro
  de esa función.
- El state OAuth vive en Redis bajo `auth:state:<state>`, prefijado como toda
  key de este Redis compartido.

## Calendar

- Las fechas de calendario (`event.date`, `event_completion.date`, `until`) son
  **strings locales `YYYY-MM-DD`**, nunca instantes: un evento del 18 es del 18
  en cualquier zona horaria. `timeMinutes` son minutos desde la medianoche
  local por la misma razón. El validador `localDate` exige que las partes
  round-tripeen por una fecha real, porque `2026-02-30` pasaría la regex y
  `Date` lo rodaría a marzo en silencio.
- `recurrence` es **jsonb opaco y el servidor nunca expande una serie**: las
  ocurrencias se derivan en el cliente sobre la ventana visible, y lo único
  persistido por ocurrencia es su fila en `event_completion`. No agregues
  queries que interpreten la recurrencia server-side.
- `updatedAt` es **el reloj de edición del cliente**, no auditoría, y está
  acotado en el límite HTTP (`timestampMs` de `@api/validation`, con cota de
  skew). El PATCH resuelve last-write-wins contra él: un patch con reloj viejo
  **no es un error** — responde 200 con la fila almacenada para que el cliente
  la adopte. No lo conviertas en 409: la cola offline lo reintentaría para
  siempre. La comparación en memoria no alcanza: el UPDATE re-chequea el reloj
  en su propio WHERE (`patchEventRow`), porque entre la lectura y la escritura
  puede aterrizar otro patch y sin la guarda ganaría el que escribe último,
  no el más nuevo. Si la guarda no matchea filas, se responde la fila
  almacenada con el mismo contrato 200.
- El POST toma el `id` del cliente y es **idempotente** vía
  `onConflictDoNothing` + select: la cola reintenta creates cuya respuesta se
  perdió, y el segundo intento debe converger en la misma fila, no duplicar ni
  fallar.
- `completedAt` es el done de un evento **no** recurrente; una serie se
  resuelve por ocurrencia en `event_completion`, y el router rechaza mezclarlos
  (`EVENT_COMPLETED_AT_ON_RECURRING`). Las completions solo existen para
  eventos recurrentes (`EVENT_NOT_RECURRING`), y su único status es `done`:
  el skip existió y se eliminó como concepto — no lo resucites en el enum.
- Las invariantes (`timeMinutes`/`recurrence` requieren `date`, `until >=
  date`) se validan en el router con mensajes de dominio, no como CHECK, y en
  el PATCH corren **sobre la fila mergeada**, para que limpiar la mitad de un
  par siga chequeándose contra la mitad que queda.
- El índice `GET /events` responde `{ events, completions }` en **un payload
  con un solo ETag**: las completions pertenecen a la misma foto que anotan, y
  un endpoint aparte revalidaría cada mitad por separado. Sin query params,
  por las mismas razones que `/payments`.
- `GET/PUT /events/settings` guarda los grupos de días y los tags ocultos en
  Redis bajo `calendar:settings:v1`, **sin TTL y sin tabla**: es estado de
  vista, el mismo patrón key-value de `finance-settings`. Distingue `null` (la
  caché no tiene nada) de `{}` (alguien limpió), un fallo de escritura sale
  como `503 CALENDAR_SETTINGS_UNAVAILABLE`, y va declarado **antes** de
  `/:id`. `localDate` vive en `calendar-settings.ts` y `events.ts` lo importa
  de ahí — al revés sería un ciclo.
- `event.tag` es columna (dato del evento, como `payment.tag`), nullable y
  con `min(1)` tras trim: un tag en blanco es un `null` que no dice su nombre.

## Credentials

- El cliente cifra y la API **solo verifica**. `credential.value` es siempre un sobre `v1.<salt>.<iv>.<ciphertext>` en base64url sin padding, y `credentials-crypto.ts` solo sabe descifrar: no existe `encryptCredentialValue` server-side y no hay que agregarlo. El texto en claro no viaja por la red, no queda en memoria más allá de la verificación y nunca aparece en una respuesta, un log ni un ejemplo de OpenAPI.
- La verificación de escritura (`inspectEnvelope`) descifra con `env.LUKA_SECRET`, acota el claro a 4096 caracteres y descarta el texto. Es un guard de integridad, no de confidencialidad: hace **estructuralmente imposible** guardar una fila ilegible. Sin eso, un cliente con el secreto equivocado escribe algo que nadie va a poder leer nunca y la pérdida recién se descubre el día que alguien necesita el valor. Los rechazos son `422 CREDENTIAL_NOT_DECRYPTABLE` y `422 CREDENTIAL_VALUE_TOO_LARGE`, mensajes de dominio que viven en este router y no en el handler global.
- La cota del body (`max(8192)`) es sobre el sobre y es solo un techo del request. El límite del producto es sobre el claro y solo se puede comprobar después de descifrar; no lo reemplaces por la cota del ciphertext, que es aritmética del cliente.
- Lo que la API **no** verifica es que el `iv` no se repita entre filas: no puede saberlo sin llevar un índice de ivs, y con 12 bytes de `getRandomValues` por registro la colisión no es un escenario práctico. Quien genere sobres debe usar salt e iv nuevos en cada uno.
- `value` es **opcional** en el PATCH a propósito: omitirlo deja el ciphertext intacto. Es lo que permite renombrar una credencial sin tener el secreto, o sea la única operación posible con el cliente bloqueado. No lo vuelvas obligatorio ni interpretes un string vacío como "borrar el valor".
- La derivación es HKDF-SHA256 con `info: 'personal:credential:v1'` y salt por registro, no PBKDF2: `LUKA_SECRET` es material de alta entropía, no una frase memorizada, y PBKDF2 con salt por registro obligaría al cliente a gastar cientos de milisegundos por fila solo para dibujar la lista. La contrapartida es que el secreto **debe** ser aleatorio y largo.
- El algoritmo está implementado dos veces, acá y en `apps/web/app/lib/credentials-crypto.ts`, porque la web solo puede importar tipos de la API. Lo único que impide que se separen es el **test vector conocido** que está en las dos suites: la web afirma que produce ese sobre exacto, la API que lo lee. Si tocás el formato, el sobre del vector cambia en los dos lados o una suite se pone roja.
- Los arrays de bytes llevan `Uint8Array<ArrayBuffer>` explícito. La web alcanza `credentials-crypto.ts` por el tipo `App` que importa de `@api`, y bajo su lib DOM un `BufferSource` no acepta `ArrayBufferLike`: sin el parámetro la API typechequea sola y la web falla sobre un archivo que nunca ejecuta.
- No hay router público y no debe haberlo. Una credencial no se comparte por link.
- El índice único es sobre `lower(title)`: el título es lo único legible sin el secreto, así que es lo único que permite distinguir dos filas. El handler global traduce la violación a 409.

## Finance

- `payment` tiene **dos relojes** y no hay que confundirlos. `paidAt` es cuándo ocurrió el gasto: es editable, arranca en ahora y es lo único sobre lo que filtra un período. `createdAt`/`updatedAt` son auditoría de la fila y no participan de ninguna consulta de producto. Cargar el ticket de ayer no puede moverlo al resumen de hoy.
- **Un pago nunca puede fallar porque dolarapi esté caída.** El estampado de cotización es best-effort: `readUsdRate` casi siempre responde de cache, en un miss hace una sola llamada acotada a 2,5 s, y si falla la fila se guarda con las dos cotizaciones en `null` y la pantalla lo dice. Esta es la regla más importante de la integración; cualquier cambio que pueda convertir un fallo del feed en un `POST` rechazado está mal.
- Se guardan **las dos puntas del spread** (`rateBuy` = `compra`, `rateSell` = `venta`) aunque cada fila solo use una: en pesos convierte dividiendo por `compra`, en dólares multiplicando por `venta`. La fila registra **la observación**, no la decisión derivada. Eso deja la política de dirección en `apps/web/app/lib/finance.ts`, donde es pura y testeable, permite cambiarla sin migración ni reescribir historia (por ejemplo sumando percepción/impuesto PAIS a los consumos en dólares), y hace que corregir un typo de moneda sea inofensivo. Con una sola punta congelada, ese `PATCH` dejaría la punta equivocada y el número quedaría mal sin que nada avise.
- Las dos se escriben o quedan en `null` **juntas**: o hubo cotización o no la hubo. El `PATCH` **nunca** las reescribe, ni siquiera al cambiar de moneda; estampar la de hoy sobre una fila de hace tres meses inventa un número.
- Las suscripciones son la excepción al congelado: el cliente las convierte con la cotización viva, porque se vuelven a pagar cada mes al precio de hoy. Por eso una suscripción no es un punto sino una **ventana** — cuenta para cualquier período entre `paidAt` y `endedAt`. Cancelar escribe `endedAt` y **no** borra la fila; borrarla la sacaría de todos los períodos que ya la pagaron.
- Las dos invariantes (`endedAt >= paidAt`, y `endedAt` solo con `isSubscription`) se validan en el router y **no** como CHECK: un 23514 saldría por el handler global como 500 y el mensaje de dominio hay que producirlo acá igual. `endedAt >= paidAt` además es carga estructural: el cliente decide la pertenencia a un período ramificando por `isSubscription` en vez de unir las dos formas con OR, y ambas solo son equivalentes mientras una ventana no pueda correr hacia atrás.
- `parseDolarQuote` exige **las dos** puntas y rechaza un spread invertido (`compra > venta`) y una `casa` distinta de `oficial`: media cotización no sirve, y un endpoint repuntado a blue o MEP contaminaría todos los sellos siguientes en silencio.
- La cotización vive en Redis bajo `finance:usd-rate:v1`, prefijada como toda key de este Redis compartido. **Una key, un TTL:** la frescura es un `fetchedAt` dentro del valor, no una segunda key. Los 30 min deciden si salir a la red; las 24 h son la memoria que mantiene la pantalla viva durante una caída. Un fetch fallido devuelve lo cacheado con `stale: true` y **nunca** lo pisa.
- `GET /payments/rate` va declarado **antes** de `/:id`, que parsea su parámetro como uuid y respondería 422 — la misma lección que `/files/unreferenced`.
- El índice `GET /payments` **no toma query params a propósito**. El ETag sale del cuerpo, así que filtrar server-side sería un tag por query string y caminar prev/next por períodos revalidaría nada. Además el conjunto visible no es un subconjunto del período: las suscripciones entran desde afuera. El filtrado vive en el cliente. Si el payload llega a ~1 MB, el camino de salida es un único `?since=<ms>` en el índice (un valor canónico, un tag), no un filtro por vista.
- El body no acepta `rateBuy`/`rateSell`: son observación del servidor y esta app está en internet público.
- `finance-settings.ts` guarda el budget y el último rango en Redis bajo `finance:settings:v1`, **sin TTL**: no son un valor derivado y nada los puede recomputar. Que Redis pueda evictar es un costo aceptado explícitamente — perderlos cuesta retipear un budget, y cada dispositivo guarda un espejo local que vuelve a sembrar la caché en la siguiente apertura.
- `GET /payments/settings` distingue **tres** respuestas y las tres importan: `null` es "la caché no tiene nada" y deja que el dispositivo siembre con lo suyo; `{}` es "alguien la vació" y es cómo viaja el borrado de un budget; y un objeto con datos es la copia a adoptar. Una forma que el schema no puede leer se reporta como `null` y no como error: un dispositivo con su espejo intacto debe resembrar, no adoptar algo que esta versión no entiende.
- Las dos rutas van declaradas **antes** de `/:id`, igual que `/rate`, que parsea su parámetro como uuid y respondería 422.
- Un fallo de escritura en Redis sale como `503 FINANCE_SETTINGS_UNAVAILABLE` y no como 500: el cliente ya guardó en su espejo y lo único que necesita saber es que la copia compartida no se actualizó.

## Notes

- `note` guarda el presente y `note_mutation` solo el pasado. El documento actual y su `updatedAt` viven en `note`, así que listar y leer una nota no tocan el historial ni hacen join, y el servidor siempre puede ver lo que almacena. No devuelvas el contenido actual a `note_mutation`.
- Las versiones pasadas se guardan como deltas inversos: `delta` aplicado a la versión que indica `baseCreatedAt` reconstruye esa versión, y un `baseCreatedAt` igual al `updatedAt` de la nota ancla la cadena en el documento actual. En cada fila hay exactamente uno de `content` o `baseCreatedAt`. Una fila con `baseCreatedAt` y `delta` nulo es una versión **idéntica a su base**: jsondiffpatch devuelve `undefined` entre documentos iguales, así que un Save que no tocó el contenido se guarda solo con su puntero. `reconstructVersion` la atraviesa como un no-op; tratarla como cadena rota dejaba irrecuperable esa versión y todas las más viejas que pasaban por ella.
- `baseCreatedAt` es un puntero explícito y no debe reemplazarse por "la siguiente versión por `createdAt`". Un save que llega fuera de orden se inserta entre dos versiones y haría que el delta de la anterior se aplique sobre una base equivocada, devolviendo un documento corrupto en silencio. Un save fuera de orden se guarda como snapshot propio y no se empalma en ninguna cadena.
- Una de cada `KEYFRAME_INTERVAL` versiones conserva su snapshot completo para que reconstruir nunca recorra una cadena ilimitada. La regla se aplica sobre la cantidad de versiones existentes al escribir; que un save fuera de orden corra ese conteo solo mueve dónde caen los keyframes y nunca afecta la reconstrucción, que sigue la cadena almacenada.
- La query que alimenta una reconstrucción también está acotada (`reconstructionWindow`): trae desde el target hasta el primer snapshot almacenado por encima, no todo el historial más nuevo. La cota es por tiempo y la cadena es por punteros, así que un snapshot fuera de orden intercalado entre dos saltos puede cortar la ventana antes del ancla real; en ese caso el router reintenta una sola vez sin cota en vez de responder `NOTE_VERSION_UNRECOVERABLE`. No quites ese fallback ni muevas la cota a `reconstructVersion`.
- La lógica de diff y reconstrucción vive en `apps/api/src/note-versions.ts` y es pura, para poder testearla sin base de datos. Su `objectHash` debe devolver siempre un string, igual que el del cliente: devolver `undefined` hace que jsondiffpatch reporte cada item como borrado y re-agregado.
- Si una cadena de deltas no se puede reconstruir, responde un error explícito y nunca un documento parcial o vacío.
- `note.isPublic` es metadata, no contenido: solo el PATCH de metadata puede cambiarlo. `saveNoteBody` no lo acepta, para que un cliente desactualizado no despublique una nota al escribirla.
- El acceso público a notas vive en `apps/api/src/public-notes.ts`, un router sin `authPlugin` que filtra por `isPublic` y devuelve únicamente `id`, `title` y `content`. La carpeta contenedora es estructura privada y no viaja con una nota compartida. Cada lectura servida incrementa `note.view_count` en el mismo `UPDATE … RETURNING` que la lee: servir y contar son una sola sentencia, así que una lectura nunca queda sin contar entre un select y un write. El contador es solo del índice privado; el payload público no lo lleva.
- Una nota privada y una inexistente responden idénticamente en el router público. Distinguirlas convierte al endpoint en un oráculo de qué ids existen.

## Storage

- La tabla `file` de Storage describe únicamente archivos que ya existen en el bucket: no tiene `uploadId` ni `uploadedAt`. Toda subida en curso vive en Redis bajo `storage:upload:<id>` (estado) y `storage:name:<path>/<name>` (reserva del nombre, escrita con `NX`), con TTL de 24 h renovado en cada pedido de partes. La fila se escribe recién en `POST /files/:id/complete`, así que el listado no filtra nada y `createdAt` es cuándo el archivo empezó a existir. No reintroduzcas columnas de estado intermedio.
- La key en S3 es `files/<id>` y es inmutable: renombrar o mover un archivo es un `UPDATE` puro y nunca un `CopyObject` + `DeleteObject`, que no es atómico. Nombre y carpeta viven solo en la DB.
- `complete` lee el tamaño real con `stat()` y nunca confía en el `size` declarado. Si el objeto no existe, aborta el multipart y libera las claves sin crear fila. Si el `INSERT` falla porque alguien tomó el nombre, borra el objeto recién subido antes de responder: un objeto sin fila es basura que solo `reconcile` puede encontrar. Un conflicto sobre el **id** es lo contrario y no cae en ese catch: significa que un `complete` concurrente o reintentado ya escribió esta misma fila, así que se responde la fila almacenada (201) sin tocar el objeto — borrarlo dejaría la fila del ganador apuntando a nada. Por eso el insert lleva `onConflictDoNothing({ target: file.id })`.
- El orden de borrado es siempre S3 primero y Postgres después. Al revés, un fallo deja un objeto que ya nadie sabe que existe.
- `Bun.S3Client` no expone multipart: su `presign` firma una operación simple sobre una key, y `partNumber`/`uploadId` entran en la firma canónica de SigV4. `apps/api/src/files-multipart.ts` usa `aws4fetch` para `CreateMultipartUpload`, firmar partes, `Complete` y `Abort`. `CompleteMultipartUpload` responde `200 OK` con un `<Error>` en el body: verifica el body, nunca solo el status.
- La reserva en Redis se escribe **antes** de abrir el multipart. Al revés, existe una ventana donde `reconcile` ve un upload sin reserva y aborta una subida sana.
- `POST /files/reconcile` es la única forma de recuperar partes de un multipart abandonado: no aparecen en `ListObjects` y siguen ocupando espacio facturable. Es una acción manual desde la UI, no un cron: Cloud Run escala a cero.
- Todo listado de S3 se pagina hasta el final, y el token que avanza es `nextContinuationToken`: `continuationToken` es el que mandó el pedido, así que leer ese corta el recorrido en la primera página. Reconcile compara ese listado contra la tabla, y un listado cortado en mil keys hace que todo archivo posterior parezca haber perdido su objeto y su fila se borre. `ListMultipartUploads` se pagina igual, con el par `key-marker`/`upload-id-marker`. El recorrido vive en `collectObjectIds`/`parsePendingUploads` de `files-storage.ts`, con el listado inyectado, porque no hay forma barata de crear mil objetos en un test.
- Reconcile nunca toca un objeto cuya reserva sigue viva: entre el PUT firmado y `complete` el objeto existe y la fila no, a propósito. Solo la ausencia de `storage:upload:<id>` convierte a un objeto sin fila en basura.
- `.unwrap()` de Zod devuelve el schema interno sin los checks agregados después, así que un `.refine()` puesto sobre el `.nullable()` desaparece al desenvolverlo. El refinamiento de path vive en `folderPath` y la forma nullable se deriva de ahí, nunca al revés.
- Un fallo al abrir un multipart se aísla en su archivo: se liberan sus dos claves de Redis y se responde `rejected` con `UPLOAD_UNAVAILABLE`. Dejar caer el `Promise.all` responde 500 para toda la tanda y deja el nombre reservado 24 h, sin nada que pueda reintentarlo.
- `S3_PUBLIC_ENDPOINT` existe porque SigV4 firma el host: dentro de Compose la API habla con MinIO por `http://s3:9000`, que el browser no resuelve, y una URL firmada no se puede reescribir. `env.ts` expone `presigner` para lo que firma el browser y `storage` para lo server-side. En producción se omite: R2 es el mismo endpoint para ambos.
- El CORS del bucket debe exponer `etag` (`ExposeHeaders`). Sin eso el browser recibe el ETag de cada parte pero JavaScript no puede leerlo, y `CompleteMultipartUpload` se vuelve imposible con un fallo que parece de S3 y es del browser.
- `file.uploadedFromNotes` distingue lo que subió el editor de Notes de lo que subió el explorador. Notes nunca borra un archivo cuando se va su bloque, así que esa columna es lo único que después permite preguntar cuáles ya no referencia nadie.
- `GET /files/unreferenced` responde esa pregunta con una consulta jsonb: `not exists (select 1 from note, jsonb_path_query(note.content, '$.**.props.fileId') as ref where ref #>> '{}' = file.id::text)`. Va declarado **antes** de `/:id`, que parsea su parámetro como uuid y respondería 422. La extracción corre en Postgres y no en la API: una nota puede pesar 2 MiB y traerlas todas para recorrerlas en JavaScript es justo lo que hay que evitar. En modo lax, `$.**` reporta cada match más de una vez; a `not exists` no le importa, pero cualquier cosa que arme una lista de ids tiene que deduplicar.
- Solo cuentan los documentos actuales. El historial guarda la mayoría de las versiones como deltas de jsondiffpatch, donde el id de un archivo eliminado queda en una ruta que depende del diff y no del schema. La consecuencia es aceptada: restaurar una versión vieja puede devolver un bloque cuyo archivo ya no está, y el bloque lo dice.
- El acceso público a archivos vive en `apps/api/src/public-files.ts`, sin `authPlugin`: redirige a un presigned GET si `isPublic`, y responde 404 idéntico para privado e inexistente. Fuerza `Content-Disposition: attachment` para tipos que el browser ejecutaría (`text/html`, `image/svg+xml`, `*/*+xml`). Cada lectura servida incrementa `file.view_count` en el mismo `UPDATE … RETURNING` que resuelve la fila, **fijando `updatedAt` a sí mismo**: una vista no es una edición y sin ese pin el `$onUpdate` de la columna movería el reloj de la fila en cada hit anónimo.
- **Los folder links (`storage_grant`) abren Storage a un tercero, confinado a una carpeta.** Token opaco `psg_` de 32 bytes; Postgres guarda solo su SHA-256, así que el link se muestra una única vez al crearlo (`POST /files/grants`). La carpeta es el nombre del link y queda fija. Vence (`expiresAt`, máximo 366 días) y se revoca a mano estampando `revokedAt`, nunca borrando la fila. Los nombres no son únicos: emitir otro link para la misma carpeta es cómo se reemplaza uno perdido.
- **El confinamiento tiene dos capas y las dos son obligatorias.** `authPlugin` resuelve el token **antes** del bypass de desarrollo, rechaza con 403 toda ruta fuera de `GUEST_ROUTES` (`storage-grants.ts`: otros systems, gestión de links, reconcile, `/unreferenced`) y expone `storageScope` (`null` para el dueño). Después cada handler de `files.ts` acota con `visibleTo(scope)` (ids) e `inScope(scope, path)` (paths de entrada): un archivo ajeno responde igual que uno inexistente. Un endpoint nuevo de `/files` que un link pueda llamar tiene que hacer las dos cosas; agregarlo a la lista sin acotar el handler abre todo el bucket.
- Un link no publica (`PATCH /files/:id` ignora `isPublic` con scope), no sube "desde Notes" y no puede renombrar su propia carpeta raíz. Su `GET /files` saltea el ETag cacheado: el tag describe el índice completo, no el recorte.
