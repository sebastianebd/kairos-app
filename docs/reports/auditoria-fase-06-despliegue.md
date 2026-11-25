# Informe de Auditoría — Fase 6: Implementación y Despliegue (`docs/06-implementacion-y-despliegue.md`)

> **Fecha de auditoría:** 24-11-2026  
> **Documento auditado:** [06-implementacion-y-despliegue.md](../06-implementacion-y-despliegue.md) (`v1.0`)  
> **Referencias contrastadas:** [00-roadmap-fases.md](../00-roadmap-fases.md), [02-diseno-y-arquitectura.md](../02-diseno-y-arquitectura.md) (`v1.6`), [03-seguridad.md](../03-seguridad.md) (`v1.4`), [04-codificacion.md](../04-codificacion.md) (`v1.2`), [05-pruebas-y-qa.md](../05-pruebas-y-qa.md) (`v1.2`) y código fuente real del repositorio.  
> **Resultado global:** 🟡 **Aprobado con observaciones** — La guía está bien estructurada y alineada con la arquitectura `$0`, pero presenta **3 hallazgos de severidad Alta**, **6 de severidad Media** y **5 de severidad Baja / Completitud** que deben corregirse antes de ejecutar el pase a producción.

---

## 1. Resumen Ejecutivo

La auditoría verificó la **completitud operativa**, la **coherencia con el código real** y las **brechas de seguridad** de `docs/06-implementacion-y-despliegue.md` (`v1.0`).

### Lo que está correctamente cubierto
- Coherencia exacta con el stack `$0` (`Vercel Hobby`, `Supabase Free`, `Resend Free`, `Google AI Studio`).
- Generación de secretos con 256 bits de entropía (`OTP_PEPPER`, `CRON_SECRET`) y llaves `VAPID` sin prefijo `NEXT_PUBLIC_`.
- Uso correcto del Transaction Pooler de Supabase (puerto `6543`) compatible con `postgres(DATABASE_URL, { prepare: false, max: 1 })` en `src/db/index.ts`.
- Creación del bucket privado `unit-pdfs` (`25 MB`, `application/pdf`, `Public = OFF`) y verificación de `vercel.json` (`0 16 * * *` UTC).
- Integración del cierre del protocolo manual móvil `E2E-01..05` sobre HTTPS real.

### Brechas detectadas por severidad

| ID | Severidad | Categoría | Sección Doc 06 | Hallazgo resumido |
| :---: | :---: | :--- | :---: | :--- |
| **H-01** | 🔴 **Alta** | Seguridad (Secretos) | `§3.3`, `§7.1`, `§8.1` | Exposición de `DATABASE_URL` y `CRON_SECRET` en el historial persistente de PowerShell (`PSReadLine`) y argumentos de proceso. |
| **H-02** | 🔴 **Alta** | Privacidad / Operación | `§8.1` | `pg_dump -Fc` **no cifra** el respaldo (expone datos de menores en disco) y la conexión directa de Supabase es **IPv6-only**. |
| **H-03** | 🔴 **Alta** | Seguridad (Supabase) | `§3.1`, `§3.2`, `§3.4` | Falta deshabilitar *Auth Signups*, revocar privilegios a `authenticated`, verificar `pg_policies` y probar bloqueo `anon` en bucket `unit-pdfs`. |
| **H-04** | 🟠 **Media** | Seguridad (Transporte) | `§3.1`, `§3.3`, `§6.2` | `DATABASE_URL` omitida sin `?sslmode=require` (riesgo de conexión sin TLS forzado). |
| **H-05** | 🟠 **Media** | Disponibilidad / Vercel | `§1`, `§6.1` | No se documenta activar *Fluid Compute* ni existe `maxDuration` en rutas pesadas (`process-pdf` y `generate` con timeout de 25s). |
| **H-06** | 🟠 **Media** | Seguridad / Entregabilidad | `§4` | Contradicción entre usar subdominio `mail.5acym.cl` y fijar `EMAIL_FROM` en `@5acym.cl` (fallo de envío/DMARC). |
| **H-07** | 🟠 **Media** | Seguridad (Vercel/Git) | `§1`, `§6.2`, `§6.3` | Falta exigir repositorio privado, *Deployment Protection* en Previews y documentar bloqueo `Origin`/`403` si se accede vía `.vercel.app`. |
| **H-08** | 🟠 **Media** | Seguridad (API Key) | `§5` | Falta restringir `GEMINI_API_KEY` únicamente a *Generative Language API* y documentar mitigación ante cambios de modelo. |
| **H-09** | 🟠 **Media** | Seguridad (Smoke Test) | `§7.1` | Smoke HTTP incompleto frente a `docs/03 §9` (falta probar `Origin` `403`, Storage `anon`, ausencia de `NEXT_PUBLIC_` y advertencia de Cron en lunes). |
| **H-10** | 🟡 **Baja** | Completitud | `§6.2` | Error de conteo: el texto indica **12 variables obligatorias**, pero la tabla contiene **13 variables**. |
| **H-11** | 🟡 **Baja** | Operación (Windows) | `§3.4`, `§7.1` | Comandos usan `curl` en PowerShell (donde es alias de `Invoke-WebRequest` y falla con `-i`/`-I`/`-H`); debe usarse `curl.exe`. |
| **H-12** | 🟡 **Baja** | Operación / Continuidad | `§8.2`, `§8.3` | Falta impacto de rotar `VAPID_*`, `GEMINI_API_KEY` y `DATABASE_URL`, y orden seguro de migraciones manuales futuras. |
| **H-13** | 🟡 **Baja** | Completitud (Go-Live) | `§3.3`, `§7` | Falta prueba explícita de primer login del Super Admin sembrado y verificación real de entrega de correo OTP sin caer en Spam. |
| **H-14** | 🟡 **Baja** | Trazabilidad | `docs/00` | `docs/00-roadmap-fases.md` mantiene Fase 6 como `⚪ Pendiente` sin enlace a `06-implementacion-y-despliegue.md`. |

---

## 2. Detalle de Hallazgos

### 🔴 Severidad Alta

#### H-01 — Fuga de credenciales en historial de PowerShell y argumentos CLI
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 76–87 (`§3.3`), línea 191 (`§7.1`) y línea 213 (`§8.1`).
- **Descripción:** Aunque `§3.3` limpia las variables de entorno de la sesión con `Remove-Item Env:...`, Windows PowerShell guarda todos los comandos ejecutados en texto plano en `%APPDATA%\Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt`. Pegar `$env:DATABASE_URL = "postgresql://...:<PASSWORD>@..."`, `CRON_SECRET` en `curl -H "Authorization: Bearer ..."` o `<SUPABASE_DIRECT_URL>` en `pg_dump` deja secretos productivos persistidos en disco y visibles en la lista de procesos del sistema operativo.
- **Remediación recomendada:**
  1. Instruir al inicio de la sesión de despliegue: `Set-PSReadLineOption -HistorySaveStyle SaveNothing`.
  2. Leer secretos interactivamente sin eco (`Read-Host -AsSecureString` convertido a variable en memoria) o cargarlos desde un archivo temporal fuera del repositorio que se borra con `Remove-Item` inmediatamente al terminar.
  3. En `pg_dump`, pasar la contraseña vía `$env:PGPASSWORD` en lugar de incrustarla en el argumento CLI.

#### H-02 — Respaldos locales sin cifrado real (datos de menores) + incompatibilidad IPv6 de Supabase
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 208–214 (`§8.1`).
- **Descripción:**
  1. **Brecha de privacidad:** El texto indica *"ejecuta un respaldo cifrado local con `pg_dump`"*, pero el comando documentado (`pg_dump ... -Fc -f "C:\Backups\ed_prod_....dump"`) únicamente **comprime** el dump en formato *custom*, **no lo cifra**. La base contiene RUT, correos, teléfonos y **datos sensibles de menores** (`students.special_care`, fechas de nacimiento, asistencias), contraviniendo `docs/03-seguridad.md §1`.
  2. **Fallo operativo:** En Supabase Free, la conexión directa (`db.<ref>.supabase.co:5432`) es exclusivamente **IPv6**; en la mayoría de conexiones residenciales en Chile (IPv4), `pg_dump` fallará con error de resolución/timeout.
- **Remediación recomendada:**
  1. Usar el **Session Pooler** de Supabase (puerto `5432` en `aws-0-sa-east-1.pooler.supabase.com`, compatible con IPv4) para `pg_dump`.
  2. Cifrar el respaldo antes o inmediatamente después de generarlo (ej. con `age`, `gpg --symmetric --cipher-algo AES256`, o 7-Zip con cifrado AES-256 + eliminación del `.dump` sin cifrar) y definir política de retención/ubicación segura (BitLocker o almacenamiento cifrado fuera de Git y fuera de carpetas sincronizadas sin cifrado).

#### H-03 — Endurecimiento incompleto de Supabase (rol `authenticated`, Auth Signups, `pg_policies` y bucket `unit-pdfs`)
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 49–106 (`§3.1`, `§3.2`, `§3.4`) y `src/db/rls.sql` líneas 24–26.
- **Descripción:**
  1. `src/db/rls.sql` revoca privilegios sobre `public` solo a `anon` (`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon`), pero **no** a `authenticated`. Aunque RLS sin políticas bloquea acceso por defecto, si **Supabase Auth** mantiene habilitado *Allow new users to sign up* (valor por defecto en proyectos nuevos), cualquier persona que conozca la `anon key` podría crear cuentas falsas en `auth.users` y obtener un JWT `authenticated`.
  2. La verificación SQL de `§3.4` solo consulta `rowsecurity = false`, pero **no verifica que no existan políticas RLS permisivas** en `pg_policies`.
  3. No existe una prueba post-creación que confirme que el bucket `unit-pdfs` rechaza acceso anónimo directo (`/storage/v1/object/public/unit-pdfs/...` y listado).
- **Remediación recomendada:**
  1. Agregar en `§3.1` un paso explícito en Supabase Dashboard: **Authentication $\rightarrow$ Providers / Sign In $\rightarrow$ deshabilitar "Allow new users to sign up"** (la app usa autenticación propia RUT+OTP).
  2. Como defensa en profundidad, revocar también privilegios a `authenticated` en `src/db/rls.sql` (o vía SQL en `§3.4`) y agregar a `§3.4` la consulta:
     ```sql
     SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'; -- Debe devolver 0 filas
     ```
  3. Añadir verificación `curl.exe` contra Storage público para confirmar rechazo `400`/`403`/`404` sobre `unit-pdfs`.

---

### 🟠 Severidad Media

#### H-04 — Falta exigir TLS (`?sslmode=require`) en `DATABASE_URL`
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 57, 76, 144 (`§3.1`, `§3.3`, `§6.2`) y `src/db/index.ts`.
- **Descripción:** Ni la URI documentada ni `postgres(url, { prepare: false, max: 1 })` fuerzan SSL explícitamente. Aunque el pooler de Supabase soporta TLS, exigir `?sslmode=require` en `DATABASE_URL` (y/o `ssl: "require"` en producción) evita degradación silenciosa de transporte.
- **Remediación recomendada:** Documentar la URI con `?sslmode=require` al final en `§3.1`, `§3.3` y `§6.2` (verificando además que en `Supabase -> Database -> Settings` esté activo **Enforce SSL on incoming connections**).

#### H-05 — Timeouts de Vercel Hobby (`maxDuration` / Fluid Compute) no documentados para PDF + Gemini
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 15 y 134–137 (`§1`, `§6.1`); contrastado con `src/lib/gemini.ts` (`GEMINI_REQUEST_TIMEOUT_MS = 25_000`), `src/app/api/admin/units/[id]/process-pdf/route.ts` y `src/app/api/admin/lessons/[id]/generate/route.ts`.
- **Descripción:** Ningún Route Handler exporta `maxDuration` ni `vercel.json` configura `functions`. Tanto `process-pdf` (descarga PDF hasta 25 MB + `unpdf` + extracción de títulos con Gemini) como `lessons/[id]/generate` (timeout de 25s + backoff + fallback a `gemini-3.5-flash-lite`) pueden exceder fácilmente `10s`–`30s`. Si Fluid Compute no está activo o `maxDuration` queda en el mínimo por defecto, Vercel abortará con `504` antes de completar el fallback.
- **Remediación recomendada:**
  1. Documentar en `§6.1` verificar que **Fluid Compute** esté habilitado en **Vercel $\rightarrow$ Project Settings $\rightarrow$ Functions** y confirmar el *Function Max Duration* del proyecto (mínimo `60s`).
  2. Evaluar exportar `export const maxDuration = 60;` en `process-pdf/route.ts`, `lessons/[id]/generate/route.ts` y `cron/daily/route.ts`.

#### H-06 — Contradicción `EMAIL_FROM` vs subdominio `mail.5acym.cl` en Resend y casilla DMARC `rua`
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 111–120 (`§4`).
- **Descripción:** La línea 111 sugiere agregar `5acym.cl` *(o `mail.5acym.cl`)*, pero la línea 120 fija `EMAIL_FROM` en `<iglesia@5acym.cl>`. Si se verifica solo `mail.5acym.cl` en Resend, enviar desde `@5acym.cl` será rechazado por Resend o fallará alineación DMARC. Además, apuntar `rua=mailto:iglesia@5acym.cl` enviará reportes XML técnicos diarios al correo principal de la iglesia.
- **Remediación recomendada:** Aclarar explícitamente que el dominio de `EMAIL_FROM` debe coincidir con el dominio verificado en Resend (ej. `iglesia@mail.5acym.cl` si se usa subdominio) y recomendar un alias/casilla técnica para `rua` (o advertir del volumen de reportes XML).

#### H-07 — Gobernanza de repositorio GitHub, Preview Deployments y dominio dual `.vercel.app`
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 14, 138–165 (`§1`, `§6.2`, `§6.3`).
- **Descripción:**
  1. No se exige en prerrequisitos que el repositorio `sebastianebd/proyecto-ed` sea **Private** (consistente con `docs/04 §4`).
  2. No se indica revisar **Vercel Deployment Protection** para despliegues Preview (evitar URLs de preview públicas indexables o accesibles sin autenticación).
  3. Una vez configurado `APP_URL=https://ed.5acym.cl`, la URL `<proyecto>.vercel.app` sigue activa: si alguien ingresa por `.vercel.app`, `checkOrigin()` en `src/lib/security.ts` rechazará todas las mutaciones con `403 Origen no permitido`.
- **Remediación recomendada:** Documentar repositorio privado, protección de Previews en Vercel y configurar redirección (o deshabilitar acceso público de `.vercel.app` / advertir que solo debe usarse el dominio canónico de `APP_URL`).

#### H-08 — Restricción de alcance de `GEMINI_API_KEY`
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 124–128 (`§5`).
- **Descripción:** El paso crea una API key en Google AI Studio sin indicar buenas prácticas mínimas: restringir la clave en Google Cloud Console únicamente a **Generative Language API** y revisar límites/alertas del proyecto para prevenir uso abusivo si la clave llegara a filtrarse.
- **Remediación recomendada:** Añadir una nota de endurecimiento en `§5` para restringir la API key solo a *Generative Language API* y recordar que si Google renombra/depreca el modelo, basta con actualizar `GEMINI_MODEL` en Vercel y hacer Redeploy.

#### H-09 — Smoke Test HTTP incompleto frente al checklist de `docs/03-seguridad.md §9`
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 176–192 (`§7.1`).
- **Descripción:** El smoke test solo prueba `robots.txt`, headers de `/login` y `/api/cron/daily`. Faltan pruebas rápidas críticas del checklist de seguridad:
  1. **Anti-CSRF (`Origin`):** `POST /api/auth/request-otp` sin header `Origin` debe responder `403`.
  2. **Auth cerrada:** `GET /api/auth/me` sin cookie debe responder `401`.
  3. **Cero secretos `NEXT_PUBLIC_`:** verificar en Vercel Environment Variables que ninguna variable comienza con `NEXT_PUBLIC_`.
  4. **Efecto colateral del Cron en lunes:** ejecutar manualmente el paso 4 (`curl .../api/cron/daily -H "Authorization: Bearer ..."`) **en un día lunes** con unidades `ACTIVE` y padres suscritos disparará notificaciones Push reales y marcará `push_sent = true`.
- **Remediación recomendada:** Incorporar los 3 checks de seguridad en `§7.1` y agregar una advertencia `> [!WARNING]` sobre el efecto del disparo manual de `/api/cron/daily` en lunes si ya existen usuarios reales.

---

### 🟡 Severidad Baja / Completitud

#### H-10 — Error de conteo en tabla de variables de entorno (`§6.2`)
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` línea 140.
- **Descripción:** El texto afirma *"Carga las siguientes **12 variables obligatorias**"*, pero la tabla siguiente lista **13 variables** (`DATABASE_URL`, `APP_URL`, `OTP_PEPPER`, `RESEND_API_KEY`, `EMAIL_FROM`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`).
- **Remediación:** Corregir el número a **13 variables obligatorias** (o aclarar que `GEMINI_MODEL`, `EMAIL_FROM` y `VAPID_SUBJECT` tienen defaults en código, aunque se recomienda definir las 13 explícitamente).

#### H-11 — Incompatibilidad de `curl` en Windows PowerShell (`§3.4`, `§7.1`)
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 104 y 182–191.
- **Descripción:** En Windows PowerShell, `curl` es alias de `Invoke-WebRequest`, que no acepta flags POSIX como `-i`, `-I` ni `-H "Header: Valor"`. Ejecutar los bloques tal cual fallará con error de parámetros.
- **Remediación:** Reemplazar `curl` por `curl.exe` en todos los bloques `powershell`.

#### H-12 — Rotación de secretos incompleta y procedimiento de migraciones futuras (`§8.2`, `§8.3`)
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` líneas 216–224.
- **Descripción:**
  1. `§8.3` no menciona el impacto operativo de rotar **`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`** (invalida todas las suscripciones Web Push existentes; los padres deberán volver a activar notificaciones en `/perfil`), ni cubre **`GEMINI_API_KEY`** ni la contraseña de **`DATABASE_URL`**.
  2. `§8.2` no deja explícito que `npm run build` en Vercel **no ejecuta migraciones automáticamente**, por lo que futuros despliegues con cambios de esquema deben seguir el orden: **respaldo cifrado $\rightarrow$ `npx tsx src/db/migrate.ts` $\rightarrow$ push/deploy en Vercel**.
- **Remediación:** Completar `§8.2` y `§8.3` con ambos puntos.

#### H-13 — Falta verificación explícita del primer login del Super Admin y entregabilidad OTP
- **Ubicación:** `docs/06-implementacion-y-despliegue.md` `§3.3` y `§7`.
- **Descripción:** No se incluye un paso explícito post-deploy para confirmar que el Super Admin creado por `seed.ts` (`status = 'ACTIVE'`, entra directo a `/admin` sin `/onboarding`) recibe correctamente el OTP desde `iglesia@5acym.cl` en bandeja principal (no Spam), completa login y recibe la cookie `__Host-ed_session` con flags `HttpOnly; Secure; SameSite=Lax`.
- **Remediación:** Agregar subpaso `7.1.b` (Verificación de primer acceso Super Admin + inspección de cookie `__Host-ed_session` + entregabilidad SPF/DKIM/DMARC en el correo recibido).

#### H-14 — Trazabilidad en `docs/00-roadmap-fases.md`
- **Ubicación:** `docs/00-roadmap-fases.md` línea 14.
- **Descripción:** La fila de la Fase 6 sigue figurando como `⚪ Pendiente` y sin enlace Markdown hacia `[06-implementacion-y-despliegue.md](./06-implementacion-y-despliegue.md)`.
- **Remediación:** Actualizar la fila a enlace clicable y estado `🟢 Lista para ejecución (v1.0)` (o `v1.1` tras aplicar esta auditoría).

---

## 3. Plan de Remediación Recomendado (Previo a Go-Live)

1. **Bloqueantes de seguridad (corregir antes de ejecutar el despliegue):** `H-01` (historial PowerShell), `H-02` (cifrado de `pg_dump` + Session Pooler IPv4) y `H-03` (Supabase Auth Signups OFF + `authenticated` + `pg_policies` + test bucket `unit-pdfs`).
2. **Ajustes técnicos y de robustez:** `H-04` (`?sslmode=require`), `H-05` (*Fluid Compute* / `maxDuration`), `H-06` (`EMAIL_FROM` vs dominio Resend), `H-07` (repo privado + Previews + dominio canónico), `H-08` (restricción `GEMINI_API_KEY`) y `H-09` (Smoke Test completo).
3. **Pulido documental:** `H-10` (13 variables), `H-11` (`curl.exe`), `H-12` (rotación VAPID + orden de migraciones), `H-13` (primer login Super Admin) y `H-14` (`00-roadmap-fases.md`).


---

## 4. Ronda 2 — Re-auditoría de `docs/06-implementacion-y-despliegue.md` (`v1.1`)

> **Fecha de re-auditoría:** 24-11-2026  
> **Versión verificada:** `v1.1` + cambios en `src/db/rls.sql`, `src/app/api/admin/units/[id]/process-pdf/route.ts`, `src/app/api/admin/lessons/[id]/generate/route.ts`, `src/app/api/cron/daily/route.ts` y `docs/00-roadmap-fases.md`.  
> **Resultado Ronda 2:** 🟢 **Casi lista para producción** — **12 de 14 hallazgos cerrados al 100%**, **2 parcialmente cerrados** (`H-02`, `H-12`) y **3 hallazgos nuevos** (`N-01` a `N-03`) introducidos en los nuevos bloques de `v1.1` (cero brechas críticas/altas de seguridad abiertas).

### 4.1. Verificación de Cierre de Hallazgos Previos (`H-01..H-14`)

| ID | Estado Ronda 2 | Evidencia verificada |
| :---: | :---: | :--- |
| **H-01** | ✅ Cerrado | `Set-PSReadLineOption -HistorySaveStyle SaveNothing`, `Read-Host -AsSecureString`, `$env:PGPASSWORD` y limpieza de variables (`§2`, `§3.3`, `§3.4`, `§7.1`, `§8.1`). |
| **H-02** | ⚠️ Parcial | Session Pooler IPv4 (`5432`) y cifrado `gpg --symmetric --cipher-algo AES256` + borrado del `.dump` agregados correctamente, pero el comando `pg_dump` tiene error de sintaxis con `"sslmode=require"` (ver `N-01`). |
| **H-03** | ✅ Cerrado | Auth Signups OFF (`§3.1`), `REVOKE ... FROM anon, authenticated` en `src/db/rls.sql`, consulta `pg_policies` (`§3.4`) y pruebas `curl.exe` contra bucket `unit-pdfs`. |
| **H-04** | ✅ Cerrado | `?sslmode=require` en `DATABASE_URL` y *Enforce SSL on incoming connections* (`§3.1`, `§3.3`, `§6.2`, `§8.3`). |
| **H-05** | ✅ Cerrado | *Fluid Compute* documentado (`§6.1`) y `export const maxDuration = 60;` agregado en `process-pdf/route.ts`, `lessons/[id]/generate/route.ts` y `cron/daily/route.ts`. |
| **H-06** | ✅ Cerrado | Coherencia estricta `EMAIL_FROM` $\leftrightarrow$ dominio verificado en Resend y casilla técnica `dmarc@5acym.cl` para `rua` (`§4`). |
| **H-07** | ✅ Cerrado | Repo privado en prerrequisitos, *Vercel Authentication* en Preview Deployments y redirección `308` / dominio canónico único en `§6.3`. |
| **H-08** | ✅ Cerrado | Restricción de `GEMINI_API_KEY` a *Generative Language API* y procedimiento de cambio de `GEMINI_MODEL` (`§5`). |
| **H-09** | ✅ Cerrado | Smoke Test ampliado (`401` `/me`, `403` `Origin`, cero `NEXT_PUBLIC_`) y alerta `WARNING` para pruebas de Cron en lunes (`§7.1`). |
| **H-10** | ✅ Cerrado | Corregido a **13 variables** numeradas `1..13` (`§6.2`). |
| **H-11** | ✅ Cerrado | Todos los comandos actualizados a `curl.exe` (`§3.4`, `§7.1`). |
| **H-12** | ⚠️ Parcial | Orden de migraciones futuras y matriz de rotación agregados, pero la fila de `VAPID_*` describe una limpieza automática de `401`/`403` que no existe en `src/lib/push.ts` (ver `N-02`). |
| **H-13** | ✅ Cerrado | Nuevo `§7.2` con verificación de primer login Super Admin, `SPF/DKIM/DMARC: PASS` y flags de cookie `__Host-ed_session`. |
| **H-14** | ✅ Cerrado | `docs/00-roadmap-fases.md` actualizado con enlace a `06-implementacion-y-despliegue.md` (`v1.1`). |

---

### 4.2. Nuevos Hallazgos Detectados en `v1.1`

| ID | Severidad | Categoría | Ubicación | Hallazgo y corrección exacta |
| :---: | :---: | :--- | :---: | :--- |
| **N-01** | 🟠 **Media** | Bug operativo (`pg_dump`) | `§8.1` (L299–302) | **El comando `pg_dump` fallará al ejecutarse:** pasa `--dbname="postgres"` y además `"sslmode=require"` como argumento posicional, lo que provoca `pg_dump: error: too many command-line arguments (first is "sslmode=require")`. **Corrección:** definir `$env:PGSSLMODE = "require"` antes de `pg_dump` (y limpiarlo junto a `PGPASSWORD`) eliminando `"sslmode=require"` de los argumentos posicionales. |
| **N-02** | 🟠 **Media** | Inexactitud técnica (Rotación VAPID) | `§8.3` (L341) | La matriz indica que al rotar `VAPID_*` las suscripciones inválidas *"se limpiarán automáticamente ante `401`/`403`/`410`"*. Sin embargo, `src/lib/push.ts` (L72) solo retorna `"gone"` (y elimina de `push_subscriptions`) ante **`404` o `410`**; los `401`/`403` por llave VAPID inválida retornan `"failed"` y quedan acumulados indefinidamente. **Corrección:** indicar en `§8.3` que tras rotar `VAPID_*` se debe ejecutar explícitamente `DELETE FROM push_subscriptions;` (o ampliar `src/lib/push.ts` si se desea limpieza automática, aunque en rotación es más seguro vaciar la tabla una vez). |
| **N-03** | 🟡 **Baja** | Higiene PowerShell / Windows PS 5.1 | `§3.3`, `§3.4`, `§7.1`, `§8.1` | 1) `SecureStringToBSTR($sec)` llamado inline sin `ZeroFreeBSTR($bstr)` deja el buffer nativo BSTR sin liberar en memoria del proceso PowerShell; usar `[Net.NetworkCredential]::new('', $sec).Password` es más limpio y compatible con PS 5.1 y PS 7. <br>2) En Windows PowerShell 5.1 (`powershell.exe`), los payloads JSON en `curl.exe ... -d '{"prefix":""}'` (`§3.4` L137) y `-d '{"rut":"12345670-K"}'` (`§7.1` L242) pierden las comillas dobles internas al pasar a un binario nativo; usar pipe stdin (`'{"prefix":""}' \| curl.exe ... --data-binary "@-"`) funciona de forma idéntica en PS 5.1 y PS 7. |
| **N-04** | 🟡 **Baja** | Verificación QA post-cambios `src/` | `src/db/rls.sql` + 3 routes | Como `v1.1` modificó código fuente (`src/db/rls.sql` y `export const maxDuration = 60` en 3 Route Handlers), re-ejecutar `npm run lint`, `npm test` y `npm run test:integration` antes de hacer push a `main` para mantener la compuerta de prerrequisitos (`§1`) al 100% en verde. |
