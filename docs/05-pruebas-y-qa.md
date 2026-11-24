# Fase 5: Pruebas y Calidad (QA)

> **Versión:** 1.2 (Sincronizada al 100% con el código real y las suites automatizadas post-Hito 6)  
> **Estado:** 🟡 En cierre de Fase 5 (TypeScript `0` errores · `116/116` unitarias · `46/46` integración 100% en verde; pendiente únicamente protocolo E2E móvil)  
> **Basado en:** [01-analisis-y-requerimientos.md](./01-analisis-y-requerimientos.md) (`v1.5`), [02-diseno-y-arquitectura.md](./02-diseno-y-arquitectura.md) (`v1.6`), [03-seguridad.md](./03-seguridad.md) (`v1.4`) y [04-codificacion.md](./04-codificacion.md) (`v1.2`)  
> **Objetivo:** Definir y verificar la estrategia de pruebas automatizadas y manuales (`$0`, alto retorno sobre riesgo) alineada con la arquitectura multi-rol, programación dinámica (`1..52` lecciones + domingos especiales) y validación final de PWA en Android e iOS.

---

## 1. Estrategia de Pruebas y Criterios de Riesgo (`$0 / mes`)

Para maximizar confiabilidad sin agregar infraestructura pesada ni sobre-ingeniería, cada módulo se prueba según su nivel de riesgo real:

| Tipo de Prueba | Alcance y cuándo aplica (Decision Gates) | Tamaño | Herramienta (`$0`) | Estado actual |
| :--- | :--- | :---: | :--- | :---: |
| **Typecheck estático** | Validación estricta TypeScript en toda la app y tests. | `Small` | `npm run lint` (`tsc --noEmit`) | ✅ `0` errores |
| **Unitarias** | Lógica pura crítica: RUT (`@fdograph/rut-utilities`), esquemas **Zod**, `America/Santiago` + DST + ventana 3 días, seguridad HTTP/CSP/Origin/multi-rol, reglas de padres/profesores, `%PDF-` + corte `N` dinámico, `gemini.ts`, anti-SSRF Push + SW/Manifest y matemática KPI. | `Small` (< 1s) | **Vitest** (`npm test`, `--project unit`, `tests/unit/`, sin BD) | ✅ `9` archivos · `116/116` |
| **Integración (API + BD)** | Route Handlers (`req: NextRequest` / `NextResponse`) con PostgreSQL/Drizzle aislado: RLS `anon` (17 tablas), concurrencia OTP (`attempts < 5`), rate limits IP/RUT, multi-rol (7 combinaciones + guardrails `403`/`409`), `PUT /schedule`, `unit_special_sundays`, `DRAFT`, `MIN(created_at)`, `student_class_history`, `Origin`, Cron y Push. | `Medium` (~18s) | **Vitest** (`npm run test:integration`, `--project integration`, `fileParallelism: false`, alias `@ -> ./src`) | ✅ `7` archivos · `46/46` |
| **Smoke HTTP & Seguridad** | Cabeceras CSP con *nonce*, `next.config.ts` (HSTS en producción), `X-Robots-Tag`, `GET /robots.txt`, caché Service Worker (`public/sw.js` `ed-static-v4` + `offline.html`), límites del bucket `unit-pdfs` y `/api/cron/daily`. | `Medium` | `curl` / DevTools + ambiente **Vercel/Supabase** | 🟡 Parcial (unitario OK; falta despliegue) |
| **E2E Manual Móvil (PWA)** | Instalación Android Chrome / iOS Safari (`!standalone` no bloqueante), ruteo `/` y selector multi-rol, `/perfil?mode=`, Push lunes a `/lecciones`, descarga PDF `{ download: true }`, Login, Asistencia/Calendario y Ficha Interna en `375px`. | `Large` | **Celulares reales** Android + iPhone (Checklist §4) | ⬜ Pendiente |

> **Aislamiento de BD de Pruebas (`QA45-06`, `QA45-07`):** En desarrollo y QA automatizado se utiliza **PostgreSQL local vía Docker (`docker-compose.yml`)** con dos bases separadas (`ed_dev` para uso manual y `ed_test` exclusiva para `npm run test:integration`), reservando **Supabase** para Storage privado `unit-pdfs` y despliegue productivo. Las pruebas corren secuencialmente (`fileParallelism: false`) con `TRUNCATE ... CASCADE` entre suites y llaman directamente a los handlers (`NextRequest`/`NextResponse`) evitando `next/headers`.

### Exclusiones Deliberadas (Sin Bloat ni Costos Extra)
- **Sin Contract Testing (`Pact`):** El frontend PWA y los Route Handlers viven y se despliegan juntos en el mismo proyecto Next.js; TypeScript + esquemas Zod compartidos evitan descalces sin mantener un broker externo.
- **Sin suite Playwright/Cypress en CI en el MVP:** Los flujos críticos de negocio/seguridad quedan cubiertos con pruebas de integración HTTP+BD en Vitest (más rápidas y sin falsos fallos), complementadas por el protocolo manual en dispositivos reales Android/iOS para lo que solo un celular real valida (`PushManager`, *standalone* Safari iOS, descarga PDF y ergonomía táctil).
- **Sin Property-Based Testing (`fast-check`):** Las reglas finitas de RUT, longitudes Zod, estados de lección y fechas dominicales quedan cubiertas de forma determinista con Partición de Equivalencia (EP), Análisis de Valores Límite (`B-1 / B / B+1`) y Tablas de Decisión.

---

## 2. Casos de Pruebas Unitarias (`tests/unit/`, Vitest — 9 archivos, 116 tests)

> **Convención:** Cuando 3 o más casos comparten el mismo setup y aserción (ej. BVA de largos o combinaciones multi-rol), se implementan como **table-driven tests** (`it.each` / bucle `for...of`).

### 2.1. Seguridad HTTP, CSP y Estáticos (`src/proxy.ts`, `next.config.ts`, `public/`)
*Archivo real:* `tests/unit/hito0-seguridad-http.test.ts` (`9` tests) — **Criticidad:** `HIGH`
- `src/proxy.ts`: genera `nonce` único por petición, emite `script-src 'self' 'nonce-...' 'strict-dynamic'` (agregando `'unsafe-eval'` solo en `NODE_ENV !== "production"`), incluye el origen de `SUPABASE_URL` en `connect-src`, inyecta `x-nonce` en request y `X-Robots-Tag: noindex, nofollow` en response, y excluye estáticos mediante `matcher`.
- `next.config.ts`: emite `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `X-Robots-Tag`, y `Strict-Transport-Security` **exclusivamente en `NODE_ENV === "production"`**.
- `public/robots.txt` contiene `Disallow: /` y `public/offline.html` no contiene etiquetas `<script>`.

### 2.2. Validación y Normalización de RUT (`src/lib/rut.ts`)
*Archivo real:* `tests/unit/rut.test.ts` (`12` tests) — **Criticidad:** `HIGH`

| Técnica | Caso de prueba | Entrada | Resultado esperado |
| :--- | :--- | :--- | :--- |
| **BVA (`7..9` limpio)** | Menor al mínimo (`6` chars limpios, DV Mod 11 válido) | `"12.345-5"` | Inválido (error de longitud) |
| **BVA (`7..9` limpio)** | RUT real `< 1.000.000` (`7` chars limpios, DV Mod 11 válido) | `"987.654-5"` | Válido $\rightarrow$ `DASH` mayúsculas (`987654-5`) |
| **EP** | RUT estándar `9` chars limpios + `k` minúscula | `"12.345.670-k"` | Válido $\rightarrow$ `12345670-K` |
| **BVA (`7..9` limpio)** | Excede máximo (`10` chars limpios) o `compact.length > 20` | `"123.456.789-2"` | Inválido |
| **EP (Patrón sospechoso)** | Dígitos repetidos rechazados por librería | `"11.111.111-1"`, `"22.222.222-2"` | Inválido (`validateRut(clean, true)` = `false`) |
| **EP (`QA4-04` Pegado UI)** | Saneo de input al pegar con espacios (`formatRutForInput`) | `"  12.345.678-5  "` | Limpia espacios antes de recortar a 9 chars, conserva `-5` y formatea `"12.345.678-5"` |

### 2.3. Esquemas Zod Compartidos (`src/lib/validators/*`)
*Archivo real:* `tests/unit/validators.test.ts` (`43` tests) — **Criticidad:** `HIGH`

- **Nombres (`fullNameSchema` — `3..80`):** BVA `2`/`3`/`80`/`81`; Unicode seguro `^[\p{L}\s\-’']+$` (`"María José Ñancupil O'Connor"`, `"Ana-Lucía Pérez"` $\rightarrow$ OK; solo espacios, dígitos, emojis, HTML $\rightarrow$ falla).
- **Opcionales con `emptyToUndefined`:**
  - `phoneSchema` (`8..15`, `^\+?\d+$`), `ageRangeSchema` (`2..80`): `""` y `"   "` $\rightarrow$ `undefined`; `"123"` en teléfono $\rightarrow$ falla; `"+56912345678"` $\rightarrow$ OK.
  - **`relationshipSchema` (catálogo cerrado `RELATIONSHIP_OPTIONS`):** acepta `""` $\rightarrow$ `undefined` y exactamente `"Mamá" | "Papá" | "Abuelo/a" | "Tío/a" | "Hermano/a" | "Tutor/a" | "Otro"`; rechaza valores fuera de catálogo (ej. `"Madre"`, `"Primo"`).
- **`parentSummarySchema` (`1..20` párrafos, suma `50..2.500` chars):** BVA en `0`, `["   "]`, `49`, `50`, `25+25`, `20` párrafos sumando `2.500`, `2.501` y `21` párrafos.
- **`reinforcementQuestionsSchema` (`2..5` ítems, `10..280` chars c/u):** BVA en cantidad (`1`/`2`/`5`/`6`) y largo (`9`/`10`/`280`/`281`).
- **Parámetros `:id` y paginación:** `uuidV4Schema` y `paginationSchema` (`limit <= 50`, `51` falla).
- **Campos de dominio de alumnos y asistencia:** `attendanceObservationSchema` (`0..200`), `specialCareSchema` (`0..300`), `preferencesNotesSchema` (`0..250` multilínea sin HTML), `preferencesSchema` (`<= 10` tags de `1..30` chars), `birthDateSchema` (fecha real `YYYY-MM-DD`, no futura y `<= 25` años en hora Chile).
- **Roles combinables (`userRolesSchema` — `1..3` roles únicos):** las 7 combinaciones válidas (normalizadas `SUPER_ADMIN > TEACHER > PARENT`) $\rightarrow$ OK; `[]`, duplicados y roles desconocidos $\rightarrow$ falla (paridad 1:1 con `users_roles_valid_chk`).
- **Validadores de unidades y programación** *(cubiertos en `tests/unit/pdf-gemini.test.ts`)*: `processPdfSchema` (regex `^units/<uuid>/<uuid>.pdf$` + `lessonCount` dinámico `1..52`, default `14`), `adminGenerateLessonSchema` (`rawText` opcional `30..40000`), `adminUnitSchedulePutSchema` (`slots` `1..52` + `specialSundays` `0..52` con `mode: "NA" | "FREE"`, forzando `assignedTeacherId = null` en `NA` y bloqueando colisión de fechas) y compuerta `getUnitPublishReadinessIssues`.

### 2.4. `Origin`, Cookies, IP y Helpers Multi-Rol (`src/lib/security.ts`, `src/lib/roles.ts`)
*Archivo real:* `tests/unit/security-origin.test.ts` (`17` tests) — **Criticidad:** `HIGH`
- `isAllowedOrigin` / `checkOrigin`: mismo origen que `APP_URL` $\rightarrow$ OK; ausente sin `Referer` válido, `Origin: null` u origen externo $\rightarrow$ `403`; exención explícita únicamente para `/api/cron/daily`.
- `sessionCookieName` / `sessionCookieOptions`: `__Host-ed_session` en HTTPS vs `ed_session` en HTTP local.
- `getClientIp`: prioridad `x-vercel-forwarded-for` > `x-real-ip` > `x-forwarded-for`.
- Helpers multi-rol (`src/lib/roles.ts`): `getPrimaryRole`, `homePathForRoles`, `normalizeRoles`, `hasRole`, `hasAnyRole` y `sameRoleSet` cubriendo las 7 combinaciones.

### 2.5. Zona Horaria `America/Santiago`, DST, Ventana 3 Días y Reglas Docente (`src/lib/timezone.ts`, `src/lib/teacher-rules.ts`)
*Archivos reales:* `tests/unit/timezone.test.ts` (`6` tests) + casos de DST/calendario en `tests/unit/pdf-gemini.test.ts` — **Criticidad:** `HIGH`

- **Cálculo de `unlock_at` (`computeUnlockAtFromSunday` — lunes `00:01 America/Santiago -> UTC`):**
  - Horario invierno estándar (`CLT UTC-4`) $\rightarrow$ `04:01:00Z`; verano (`CLST UTC-3`) $\rightarrow$ `03:01:00Z`.
  - Cruces de cambio de hora abril (`CLST -> CLT`) y septiembre (`CLT -> CLST`): mantiene siempre `00:01` hora local de Chile.
  - `currentMondayStartUtc` y `currentWeekSundayInSantiago` verificados en transiciones domingo `23:59` / lunes `00:01` Chile.
- **Validación de fecha dominical (`validatePastOrTodaySunday`):** domingo pasado y domingo hoy $\rightarrow$ OK (incluyendo domingo `23:30 Chile`, que ya es lunes en UTC); lunes–sábado y domingo futuro $\rightarrow$ rechazado.
- **Ventana de 3 días calendario desde `MIN(created_at)` (`isAttendanceEditWindowOpen`):**
  - Domingo sin registros (`null`) $\rightarrow$ permitido.
  - Día `+3` (`23:59 Chile`) $\rightarrow$ permitido para `TEACHER`; día `+4` (`00:01 Chile`) $\rightarrow$ bloqueado para `TEACHER`.
  - Cuenta por fecha calendario en `America/Santiago` (no por `72 * 3600s`), incluso creando a las `23:55 Chile` cruzando cambio de hora DST.
- **Elegibilidad de asistencia (`isStudentEligibleForAttendance`, `src/lib/teacher-rules.ts`):** acepta alumnos vigentes en la clase, alumnos con registro histórico previo y alumnos trasladados que pertenecían a la clase en esa fecha.

### 2.6. Reglas de Acceso de Padres (`src/lib/parent-rules.ts`)
*Archivo real:* `tests/unit/parent-access.test.ts` (`5` tests) — **Criticidad:** `HIGH`
- `isLessonUnlockedForParent` (calendario, `PAUSED`, `FORCE_LOCKED`, `FORCE_UNLOCKED`).
- `hasReadyParentMaterial` e `isLessonAvailableForParent`: exige desbloqueo **y** material para padres listo (`title`, `biblePassage`, `parentSummary` y `reinforcementQuestions`), ocultando lecciones sin resumen IA incluso si ya pasó el lunes.
- `validateRequestedStudentIds` y `parentCompleteLessonSchema` (`1..20` UUIDs) + `formatSantiagoDate` sobre `YYYY-MM-DD` sin desfase UTC.

### 2.7. PDF (`unpdf`), Gemini IA, Anti-SSRF Web Push, SW y KPIs
- **PDF y Gemini (`tests/unit/pdf-gemini.test.ts`, `17` tests):**
  - `src/lib/pdf.ts`: `hasPdfMagicBytes` (`%PDF-`), salto de portada/índice (con y sin puntos de relleno), `splitUnitPdfTextIntoDrafts` con `lessonCount` dinámico (`1..52`, default `14`, encabezados `Lección|Tema|Clase N` + fallback por párrafos), estado `{ scannedWarning: true, drafts }` en PDF escaneado/vacío y extracción real con `unpdf`.
  - `src/lib/gemini.ts`: `parseAndValidateGeminiResponse` (rechazo HTML/`<script>`, sanitización Markdown crudo, limpieza de metadata logística tipo `"Tiempo de clase: 60 minutos"`), `extractUnitTitlesWithGemini`, `GeminiConfigError`, `isRateLimitError` + backoff `429`, `isTransientGeminiError` (`503`/`504`/timeout `25s`) y fallback automático de `gemini-3.5-flash` a `gemini-3.5-flash-lite`.
- **Anti-SSRF Push, Service Worker y Manifest (`tests/unit/push-ssrf.test.ts`, `4` tests):**
  - `src/lib/push-validation.ts`: acepta solo HTTPS con puerto vacío o `443` en proveedores oficiales (`fcm.googleapis.com`, `android.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`, `*.push.samsungosp.com`); rechaza HTTP, localhost, IPs privadas/link-local, credenciales en URL, puertos no estándar y subdominios engañosos.
  - Verificación estática de `public/sw.js` (`ed-static-v4`, allowlist sin `/api/*` ni `?_rsc=`) y `public/manifest.webmanifest` + íconos PNG.
- **KPIs y formateo (`tests/unit/kpis.test.ts`, `3` tests):**
  - `src/lib/kpi-math.ts`: `computePercentage` (`0`/negativo/`NaN` $\rightarrow$ `0`, redondeo a 1 decimal) y `formatSantiagoDate`/`formatSantiagoDateTime`. *(Las reglas de negocio completas de `calculateKpis` —semanas pausadas, alumno sin padre, padres `INACTIVE`— se prueban sobre BD real en `hito2-admin.test.ts` y `hito5-teacher.test.ts`.)*

---

## 3. Casos de Pruebas de Integración (`tests/integration/`, Vitest + API + PostgreSQL — 7 archivos, 46 tests)

> **Entorno:** BD PostgreSQL aislada `ed_test` (Docker local vía `docker-compose.yml`) con `npm run db:migrate` aplicado, ejecución secuencial (`fileParallelism: false`), invocación directa a handlers (`NextRequest`/`NextResponse`) y *doubles* únicamente para servicios externos de red (Resend, Gemini, Web Push transport, Supabase Storage HTTP).

### Hito 0 — Base de Datos, RLS, Multi-Rol SQL y `seed.ts` (`hito0-rls-seed.test.ts` — 7 tests)
1. **RLS completo:** `pg_tables WHERE schemaname = 'public'` confirma `rowsecurity = true` en **las 17 tablas** y `src/db/migrate.ts` es idempotente.
2. **Bloqueo real al rol `anon`:** `SET LOCAL ROLE anon` bloquea `SELECT`, `INSERT` y `DELETE` en **las 17 tablas** `public` (repitiendo la verificación contra `NEXT_PUBLIC_SUPABASE_ANON_KEY` al desplegar en Fase 6).
3. **`CHECK users_roles_valid_chk`:** rechaza directamente en SQL roles vacíos, duplicados o desconocidos.
4. **Idempotencia `seed.ts`:** ejecutar dos veces crea exactamente 1 Super Admin y 1 clase inicial (incluyendo manejo de conflicto por email, soporte de RUT `< 1.000.000` y rechazo de RUT inválido).

### Hito 1 — Auth, Sesiones, `Origin`, Multi-Rol `/me` y Presencia (`hito1-auth.test.ts` — 11 tests)
1. **Anti-enumeración y rate limits:** `POST /api/auth/request-otp` responde `200` idéntico para RUT inexistente/`INACTIVE`/`ACTIVE`; cooldown `60s`; límite `5/15m` por RUT; límites por IP (`16va` OTP y `11va` `verify-otp` $\rightarrow$ `429`); RUT inválido $\rightarrow$ `400`.
2. **Atomicidad y fuerza bruta OTP:** `verify-otp` bloquea tras `5` intentos fallidos (`used_at`, sin duplicar `OTP_FAILED`); *race condition* `Promise.all` devuelve exactamente `[200, 401]` creando 1 sola sesión; reemitir OTP invalida el anterior; OTP/sesión expirados devuelven `401`.
3. **Validación `Origin`:** `POST` sin `Origin`, `Origin: null` o desde tercero devuelve `403` en mutaciones (`/api/auth/logout`, `/api/push/subscribe`, etc.); `/api/cron/daily` queda exento.
4. **Ciclo de sesión, `PENDING_ONBOARDING` y Presencia:** usuario `PENDING_ONBOARDING` recibe `403` en `/api/presence/ping`; tras `POST /api/auth/onboarding` pasa a `ACTIVE`, `POST /api/presence/ping` actualiza `last_seen_at` sin escribir `audit_logs`; `POST /api/auth/logout` (con `pushEndpoint` opcional) revoca la sesión (`401`); usuario `INACTIVE` no puede completar `verify-otp`; `GET /api/auth/me` expone `roles[]` y clases para usuarios multi-rol.

### Hito 2 — Gestión Admin, Multi-Rol, Historial de Clases y Auditoría (`hito2-admin.test.ts` — 9 tests)
1. **RBAC y CRUD Clases/Usuarios:** `403` a no-admin y `400` en `:id` no-UUID; crear/editar/archivar clases; `409` en RUT o email duplicado; auto-protección Super Admin `403`.
2. **Multi-rol y Guardrails transaccionales (`400`/`403`/`409`):**
   - Buscadores/asignaciones limpias (`400` al asignar `SUPER_ADMIN` puro a clase o `TEACHER` puro a alumno).
   - Auto-agregarse `TEACHER`/`PARENT` siendo `SUPER_ADMIN` usa `revokeOtherSessions` preservando la sesión actual.
   - Guardrails `409` al quitar último `SUPER_ADMIN`, quitar/desactivar `TEACHER` asignado a unidad `ACTIVE`, o quitar `PARENT` con alumnos vinculados.
   - Cambiar email, cambiar rol de otro usuario, revocar sesiones o pasar a `INACTIVE` revoca sesiones e invalida OTPs pendientes; indicador `isOnline` y reactivación segura (`PENDING_ONBOARDING` si nunca completó onboarding; limpieza de `class_teachers`/`DRAFT` al quitar `TEACHER`).
3. **Alumnos e historial (`student_class_history`):** alta crea fila inicial (`unassigned_at IS NULL`); traslado Clase A $\rightarrow$ B cierra A y abre B conservando `attendance_records` y `lesson_completions`; baja lógica conserva historial; rechazo de clase `ARCHIVED` y padre `INACTIVE`, aceptación de padre `PENDING_ONBOARDING`; PATCH relacional puro y `{}` $\rightarrow$ `400`.
4. **Auditoría y KPIs Admin:** `GET /api/admin/audit-logs` (`limit <= 50`, `51` $\rightarrow$ `400`, filtros `action`/`actorUserId`/`actorRole`/`from`/`to`); `GET /api/admin/kpis` (vacío `0`, excluye padres `INACTIVE`, alumnos sin padre y lecciones pausadas).

### Hito 3 — Unidades PDF (`N` Dinámico), IA, Programación, Domingos Especiales y Descarga (`hito3-units-pdf-ai.test.ts` — 8 tests)
1. **Subida segura y `N` dinámico:** `upload-url` crea `DRAFT` con `pdf_storage_key = NULL`; `process-pdf` valida `<= 25 MB` y `%PDF-` (conservando key previo en reemplazo fallido y limpiando objetos corruptos que fallen en `unpdf`), soporta `lessonCount` dinámico (`1..52`), persiste `source_text` en BD (nunca expuesto en `/api/teacher/units`) y realiza swap seguro; `DELETE` en `DRAFT` limpia Storage.
2. **Generación IA y Publicación (`ACTIVE` / `FINISHED`):**
   - `POST /api/admin/lessons/:id/generate` usa `rawText` o fallback a `source_text`, valida salida Zod y registra `LESSON_AI_GENERATE`.
   - `PATCH /api/admin/units/:id` hacia `ACTIVE` (rollback atómico si falla) exige `pdf_storage_key` y todas las lecciones/clases libres completas; marca `push_sent = true` en fechas pasadas.
   - **Publicación anticipada permitida (`200 OK`):** activar una 2da unidad `ACTIVE` en la misma clase está permitido para que los profesores preparen la unidad siguiente con anticipación; conviven `FINISHED` + `ACTIVE` + `DRAFT` en `GET /api/admin/units` y `GET /api/admin/units?view=summary`.
   - `FINISHED` bloquea edición/IA de lecciones (`409`); `startSundayDate` con 0 lecciones devuelve `400`.
3. **Programación flexible (`PUT /schedule`) y Domingos Especiales (`unit_special_sundays`):**
   - `PUT /api/admin/units/:id/schedule` (`UNIT_SCHEDULE_SAVE`) permite guardar datos parciales en `DRAFT` (fechas/profesores `null`), exige completitud estricta en `ACTIVE`, rechaza profesor de otra clase (`400`) y respeta orden cronológico en `/api/teacher/units`.
   - `postpone` (`+7d`, incluyendo lunes `09:00 AM` con `push_sent = false`) ordena cronológicamente, desplaza lecciones y domingos especiales posteriores, e **inserta automáticamente un domingo especial `NA` (Sin clase)** en la fecha pivote.
   - `unpostpone` (`-7d`) limpia automáticamente el `NA` vaciado y devuelve `409 Conflict` si colisiona con `N-1`, si `fromLessonNumber === 1` baja de `domingo_semana_en_curso`, o si el domingo anterior tiene una **`Clase libre` (`FREE`)** con profesor o nota.
   - DST abril/septiembre mantiene `unlock_at` exacto en `00:01` Chile; cambios manuales (`FORCE_UNLOCKED`/`FORCE_LOCKED`) registran `LESSON_STATUS_CHANGE`.
4. **Descarga PDF Profesor / Supervisión:** `GET /api/teacher/units/:id/pdf` devuelve `403` para `PARENT`, otra clase o `DRAFT`, y `200` con Signed URL `{ download: true }` + `PDF_DOWNLOAD` para profesor asignado (`ACTIVE`/`FINISHED`) y `SUPER_ADMIN` con `?scope=all`.

### Hito 4 — Experiencia y RBAC Padres (`hito4-parent.test.ts` — 4 tests)
1. **Matriz RBAC `PARENT`:** `TEACHER`/`SUPER_ADMIN` puros y `PENDING_ONBOARDING` $\rightarrow$ `403`; `:id` no-UUID $\rightarrow$ `400`; nunca expone `DRAFT`, `specialCare`, `preferences`, PDF ni `biblePassage` en bloqueadas; `GET`, `complete` y `uncomplete` sobre lección futura/`PAUSED`/`FORCE_LOCKED`/`DRAFT` o sin material IA listo $\rightarrow$ `403`; `FORCE_UNLOCKED` $\rightarrow$ `200`.
2. **Historial de traslados y 0 hijos activos:** alumno trasladado permite ver `FINISHED` de la clase anterior y `ACTIVE` de la actual (bloqueando `ACTIVE` de la anterior); padre con `0` hijos `ACTIVE` recibe `403` en `/api/parent/*` mientras `GET /api/auth/me` sigue en `200`.
3. **Visto individual y completado selectivo:** 2da visita actualiza `last_viewed_at` conservando `first_viewed_at`; completado selectivo con 2 hijos en la misma clase sincroniza entre ambos padres; idempotencia sin duplicar `audit_logs`; `uncomplete` conserva `lesson_views`; `studentId` ajeno $\rightarrow$ `403`.

### Hito 5 — Módulo Profesor, IDOR, Asistencia `MIN(created_at)` y Supervisión Admin (`hito5-teacher.test.ts` — 4 tests)
1. **Matriz IDOR horizontal `TEACHER`:** asignado a Clase A recibe `403` sobre Clase B en `students/:id`, `lessons/:id/tracking`, `units/:id/pdf`, `GET`/`PUT attendance` (incluyendo `studentId` de Clase B) y `kpis`; `GET /api/teacher/units` excluye `DRAFT` e incluye lecciones futuras y `specialSundays`; `PARENT` bloqueado (`403`).
2. **Asistencia, ventana 3 días y Supervisión `?scope=all`:**
   - Domingo olvidado (>10 días sin registro previo) $\rightarrow$ `TEACHER` crea por primera vez (`200`); fecha no-domingo $\rightarrow$ `400`.
   - Tras `MIN(created_at)` hace 4 días calendario: `TEACHER` recibe `403` tanto al editar como al agregar alumno nuevo; alumno trasladado dentro de los 3 días sigue editable por su profesor anterior (`200`).
   - `SUPER_ADMIN` sin `?scope=all` recibe `403` en clase no asignada; con `?scope=all` guarda fuera de plazo (`override: true`, `ATTENDANCE_ADMIN_OVERRIDE`) y dentro de plazo (`override: false`, `ATTENDANCE_SAVE`); `historyStudents` expone `INACTIVE` y `transferredOut: true`.
3. **KPIs y tracking multi-rol:** padre con roles `TEACHER+PARENT` contabiliza correctamente en tracking/KPIs, excluyendo padres `INACTIVE` y alumnos sin padre.

### Hito 6 — Cron Diario y Web Push (`hito6-cron-push.test.ts` — 3 tests)
1. **`GET /api/cron/daily`:** `CRON_SECRET` ausente/inválido $\rightarrow$ `401`; exento de `Origin`; en día distinto a lunes ejecuta `SELECT 1` y limpia solo `otp_codes`/`rate_limits` expirados y sesiones vencidas o revocadas con >7 días, preservando sesiones activas vigentes.
2. **Push lunes agrupado:** padre con 2 hijos en 2 clases recibe exactamente **1 notificación agrupada** con cuerpo neutro (sin nombres de menores); excluye `DRAFT`/`FINISHED`/`PAUSED`/`FORCE_LOCKED`, lecciones sin material IA listo, padres `INACTIVE`, hijos `INACTIVE` y otras clases; ante `410 Gone` (o `404 Not Found`) elimina la suscripción de `push_subscriptions`; marca `push_sent = true`.
3. **Suscripción Push y Logout:** `POST /api/push/subscribe` aplica anti-SSRF (`400`), `Origin` (`403`), permite `PENDING_ONBOARDING` (`200`) y reasigna `endpoint` por `UPSERT` al cambiar de usuario; `DELETE /api/push/subscribe` y `POST /api/auth/logout` (con `pushEndpoint`) desvinculan la suscripción.

---

## 4. Protocolo Manual E2E, Seguridad HTTP y PWA (Dispositivos Reales)

Ejecutar antes de cerrar la **Fase 5** y pasar a producción (**Fase 6**):

| # | Prueba en Dispositivo / Navegador | Pasos de verificación | Criterio de éxito |
| :---: | :--- | :--- | :--- |
| **E2E-01** | **Android Chrome (PWA + Multi-Rol + Push)** | Instalar PWA $\rightarrow$ abrir `/` $\rightarrow$ login RUT (pegando `" 12.345.678-5 "`) + OTP $\rightarrow$ Onboarding $\rightarrow$ activar Push $\rightarrow$ probar cuenta **multi-rol** (2–3 roles): cambiar modo en `AppHeader`, visitar `/lecciones`, `/profesor/asistencia`, `/admin/supervision/asistencia` y `/perfil?mode=`. | Pegado de RUT conserva `-5`; alertas de RUT vacío/inválido no mueven el botón; selector multi-rol cambia de contexto sin error; llega Push neutro abriendo `/lecciones`. |
| **E2E-02** | **iPhone Safari (sin instalar vs instalada)** | 1) Abrir URL directo en Safari sin instalar y recorrer Login + Onboarding. 2) Agregar a Pantalla de Inicio $\rightarrow$ abrir desde ícono (`standalone`, logo ACyM) $\rightarrow$ activar Push en `/perfil`. | Paso 1 muestra guía iOS sin bloquear ni lanzar error JS; paso 2 abre sin barra Safari, ícono nítido y Push operativo. |
| **E2E-03** | **Descarga PDF en iOS *standalone*** | Iniciar sesión como Profesor (o Admin en `/admin/supervision/lecciones`) en iPhone *standalone* $\rightarrow$ `/profesor/lecciones` $\rightarrow$ tocar *"Descargar PDF"*. | Descarga/abre limpio mediante Signed URL `{ download: true }`, sin dejar la PWA atrapada sin navegación. |
| **E2E-04** | **CSP, Cabeceras, `robots.txt` y SW Post-Logout** | En despliegue HTTPS (producción/preview), revisar `GET /robots.txt`, headers HTTP en DevTools y `Application -> Cache Storage` tras navegar y ejecutar `Logout`. | `GET /robots.txt` responde `Disallow: /`; headers incluyen `CSP` con *nonce* (sin `'unsafe-inline'` en `script-src`), `Strict-Transport-Security` (en producción), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y `X-Robots-Tag: noindex, nofollow`; SW (`ed-static-v4`) cachea **solo** estáticos (`/_next/static/*`, `/icons/*`, `/manifest.webmanifest`, `/offline.html`), cero `/api/*`, cero `?_rsc=`; cero fugas offline post-logout. |
| **E2E-05** | **UI/UX Táctil (`375px` + Desktop) y Flujo Admin PDF/IA** | 1) **Admin (`/admin/clases` y `/admin/clases/programacion`):** subir PDF con `N` lecciones dinámicas, generar IA (`1/N..N/N`, reintento ante `429`), probar `Clase libre`/`Sin clase` y publicar. 2) **Profesor (`/profesor/asistencia`, `/profesor/alumnos`, `/profesor/lecciones`):** tarjetas 2 filas en `375px` / 1 fila desktop, `"Todos presentes"` sin sobrescribir ausentes, `DatePicker` ACyM, `ConfirmDialog` cambios sin guardar, Historial por domingo en `BottomSheetModal`, calendario por alumno (`StudentAttendanceCalendar`), Ficha Interna en `BottomSheetModal` sin taparse por `BottomNav` y unidades finalizadas colapsadas. 3) **Padres (`/lecciones/[id]`):** estado `Completada` (acordeón detalle) vs `Pendiente` alineado, 1 hijo vs ≥2 hijos, párrafos limpios sin `**` crudos. | Todos los controles táctiles `>= 44px`, sin desbordes ni solapamientos en `375px`, cero `<input type="date">` nativos, contraste blanco/naranjo ACyM y flujo IA/publicación fluido. |

---

## 5. Estado de Cobertura, DoD por Hito y Brechas Detectadas

### 5.1. Matriz de Cierre por Hito (Verificada el 24-11-2026)

| Hito | Suites automatizadas reales | Estado |
| :--- | :--- | :---: |
| **Hito 0** | `hito0-seguridad-http.test.ts` (9) + `hito0-rls-seed.test.ts` (7) | ✅ En verde |
| **Hito 1** | `rut.test.ts` (12) + `validators.test.ts` (43) + `security-origin.test.ts` (17) + `hito1-auth.test.ts` (11) | ✅ En verde |
| **Hito 2** | `hito2-admin.test.ts` (9) | ✅ En verde |
| **Hito 3** | `pdf-gemini.test.ts` (17) + `hito3-units-pdf-ai.test.ts` (8) | ✅ En verde |
| **Hito 4** | `parent-access.test.ts` (5) + `hito4-parent.test.ts` (4) | ✅ En verde |
| **Hito 5** | `timezone.test.ts` (6) + `kpis.test.ts` (3) + `hito5-teacher.test.ts` (4) | ✅ En verde |
| **Hito 6** | `push-ssrf.test.ts` (4) + `hito6-cron-push.test.ts` (3) + **Checklist E2E §4 (`E2E-01..05`)** | 🟡 Tests OK · Pendiente E2E móvil |

### 5.2. Brechas de Borde Auditadas y Cerradas (✅ 7/7)
Durante la auditoría del código real frente a `tests/`, se identificaron y cerraron **7 casos de borde** adicionales:
1. ✅ **`tests/integration/hito4-parent.test.ts`:** usuario multi-rol (`["SUPER_ADMIN", "TEACHER", "PARENT"]`) accediendo, completando y desmarcando en `/api/parent/*`.
2. ✅ **`tests/integration/hito6-cron-push.test.ts`:** Push lunes agrupado para padre multi-rol (`["TEACHER", "PARENT"]`) verificando `payload.url === "/lecciones"` y limpieza `410 Gone`.
3. ✅ **`tests/integration/hito5-teacher.test.ts`:** separación `scope=assigned` vs `?scope=all` para `SUPER_ADMIN+TEACHER` en `/classes`, `/units`, `/kpis`, `/students/:id` y `/tracking`, y bloqueo `403` para `TEACHER` puro con `?scope=all`.
4. ✅ **`tests/integration/hito3-units-pdf-ai.test.ts`:** `PUT /schedule` en `ACTIVE` rechaza `400` una `Clase libre` (`FREE`) sin profesor asignado y rechaza `400` asignar un `SUPER_ADMIN` puro (sin rol `TEACHER`) a lección o `Clase libre`.
5. ✅ **`tests/integration/hito2-admin.test.ts`:** verificación de que ningún `audit_logs.details` persista códigos OTP ni tokens de sesión en texto plano.
6. ✅ **`tests/integration/hito1-auth.test.ts`:** bloqueo `403` de usuario `PENDING_ONBOARDING` multi-rol contra `/api/teacher/classes` y `/api/admin/users` (además de `/api/presence/ping` y `/api/parent/*`).
7. ✅ **`tests/unit/timezone.test.ts`:** test unitario directo de `isMondayInSantiago` en ventana cron (`16:00Z`/`17:00Z` en CLT y CLST) y rechazo de domingo `23:59` Chile.

---

## 6. Cierre de Fase 5 y Siguiente Fase

Con el 100% de las pruebas automatizadas en verde (`116/116` unitarias y `46/46` de integración), restan únicamente dos pasos para cerrar formalmente la **Fase 5 (QA)** y avanzar a la **Fase 6: Implementación y Despliegue (`docs/06-implementacion-y-despliegue.md`)**:
1. Completar el protocolo manual **§4 (`E2E-01` a `E2E-05`)** en dispositivos reales Android/iOS (incluyendo Smoke HTTP/CSP/SW sobre despliegue preview/producción).
2. Actualizar el tablero de **Hito 6** en [04-codificacion.md](./04-codificacion.md) a ✅ y comenzar la **Fase 6** (BD producción Supabase, Resend + DNS `5acym.cl`, llaves `VAPID`/`CRON_SECRET`/`OTP_PEPPER` y despliegue en Vercel Hobby).
