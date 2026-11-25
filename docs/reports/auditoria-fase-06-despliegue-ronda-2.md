# Informe de Re-Auditoría (Ronda 2) — Fase 6: Implementación y Despliegue (`docs/06-implementacion-y-despliegue.md`)

> **Fecha:** 24-11-2026  
> **Documento auditado:** [06-implementacion-y-despliegue.md](../06-implementacion-y-despliegue.md) (`v1.1`)  
> **Auditoría previa:** [auditoria-fase-06-despliegue.md](./auditoria-fase-06-despliegue.md) (Ronda 1 — `H-01..H-14`)  
> **Archivos de código y docs contrastados:** [src/db/rls.sql](../../src/db/rls.sql), [src/lib/push.ts](../../src/lib/push.ts), [src/app/api/admin/units/[id]/process-pdf/route.ts](../../src/app/api/admin/units/[id]/process-pdf/route.ts), [src/app/api/admin/lessons/[id]/generate/route.ts](../../src/app/api/admin/lessons/[id]/generate/route.ts), [src/app/api/cron/daily/route.ts](../../src/app/api/cron/daily/route.ts) y [docs/00-roadmap-fases.md](../00-roadmap-fases.md).  
> **Resultado global:** 🟢 **Sin brechas Críticas ni Altas de seguridad** — **12 de 14** hallazgos de Ronda 1 cerrados al 100%, **2 cerrados parcialmente** (`H-02`, `H-12`) y **4 hallazgos nuevos** (**2 Medios · 2 Bajos**) detectados en los cambios introducidos en `v1.1`.

---

## 1. Resumen Ejecutivo

La versión `v1.1` de `docs/06-implementacion-y-despliegue.md` (y los ajustes en código y roadmap) resolvió adecuadamente todas las brechas de seguridad de severidad **Alta** reportadas en la Ronda 1 (higiene de historial PowerShell `PSReadLine`, endurecimiento de Supabase Auth/RLS/`authenticated`/`unit-pdfs`, TLS en `DATABASE_URL` y cifrado de respaldos).

Sin embargo, la re-auditoría detectó **2 errores operativos/técnicos de severidad Media** y **2 detalles menores de severidad Baja** en los bloques recién agregados que conviene corregir antes de ejecutar el pase a producción.

---

## 2. Verificación de Cierre de Hallazgos Ronda 1 (`H-01..H-14`)

| ID | Severidad original | Estado Ronda 2 | Evidencia verificada |
| :---: | :---: | :---: | :--- |
| **H-01** | 🔴 Alta | ✅ Cerrado | `Set-PSReadLineOption -HistorySaveStyle SaveNothing`, `Read-Host -AsSecureString`, `$env:PGPASSWORD` y limpieza de variables (`§2`, `§3.3`, `§3.4`, `§7.1`, `§8.1`). |
| **H-02** | 🔴 Alta | ⚠️ Parcial | Session Pooler IPv4 (`5432`) y cifrado `gpg --symmetric --cipher-algo AES256` + borrado del `.dump` en claro agregados correctamente, pero el comando `pg_dump` presenta un error de sintaxis con `"sslmode=require"` (ver **`N-01`**). |
| **H-03** | 🔴 Alta | ✅ Cerrado | Auth Signups OFF (`§3.1`), `REVOKE ALL ... FROM anon, authenticated` en `src/db/rls.sql`, verificación `pg_policies` (`§3.4`) y pruebas `curl.exe` contra el bucket privado `unit-pdfs`. |
| **H-04** | 🟠 Media | ✅ Cerrado | `?sslmode=require` en `DATABASE_URL` y *Enforce SSL on incoming connections* (`§3.1`, `§3.3`, `§6.2`, `§8.3`). |
| **H-05** | 🟠 Media | ✅ Cerrado | *Fluid Compute* documentado (`§6.1`) y `export const maxDuration = 60;` agregado en `process-pdf/route.ts`, `lessons/[id]/generate/route.ts` y `cron/daily/route.ts`. |
| **H-06** | 🟠 Media | ✅ Cerrado | Coherencia estricta `EMAIL_FROM` $\leftrightarrow$ dominio verificado en Resend y casilla técnica `dmarc@5acym.cl` para `rua` (`§4`). |
| **H-07** | 🟠 Media | ✅ Cerrado | Repo GitHub privado en prerrequisitos, *Vercel Authentication* en Preview Deployments y redirección `308` / dominio canónico único en `§6.3`. |
| **H-08** | 🟠 Media | ✅ Cerrado | Restricción de `GEMINI_API_KEY` únicamente a *Generative Language API* y procedimiento de actualización de `GEMINI_MODEL` (`§5`). |
| **H-09** | 🟠 Media | ✅ Cerrado | Smoke Test ampliado (`401` `/api/auth/me`, `403` `Origin`, cero `NEXT_PUBLIC_`) y alerta `WARNING` sobre pruebas manuales del Cron en lunes (`§7.1`). |
| **H-10** | 🟡 Baja | ✅ Cerrado | Corregido a **13 variables** numeradas `1..13` (`§6.2`). |
| **H-11** | 🟡 Baja | ✅ Cerrado | Comandos actualizados a `curl.exe` (`§3.4`, `§7.1`). |
| **H-12** | 🟡 Baja | ⚠️ Parcial | Orden de migraciones futuras (`§8.2`) y matriz de rotación (`§8.3`) agregados, pero la fila de `VAPID_*` afirma limpieza automática de `401`/`403` que no coincide con `src/lib/push.ts` (ver **`N-02`**). |
| **H-13** | 🟡 Baja | ✅ Cerrado | Nuevo `§7.2` con verificación de primer login Super Admin, `SPF/DKIM/DMARC: PASS` y cookie `__Host-ed_session`. |
| **H-14** | 🟡 Baja | ✅ Cerrado | `docs/00-roadmap-fases.md` actualizado con enlace y estado `v1.1`. |

---

## 3. Nuevos Hallazgos Detectados en `v1.1`

| ID | Severidad | Categoría | Ubicación | Resumen |
| :---: | :---: | :--- | :---: | :--- |
| **N-01** | 🟠 **Media** | Bug operativo (`pg_dump`) | `§8.1` (L299–302) | `"sslmode=require"` como argumento posicional junto a `--dbname="postgres"` provoca error `too many command-line arguments`. |
| **N-02** | 🟠 **Media** | Inexactitud técnica (VAPID) | `§8.3` (L341) | `src/lib/push.ts` solo limpia `404`/`410`, no `401`/`403`; tras rotar `VAPID_*` se debe vaciar `push_subscriptions` manualmente. |
| **N-03** | 🟡 **Baja** | Compatibilidad PowerShell 5.1 | `§3.3`, `§3.4`, `§7.1`, `§8.1` | `SecureStringToBSTR` sin `ZeroFreeBSTR` + pérdida de comillas JSON en `curl.exe -d '{...}'` bajo Windows PowerShell 5.1. |
| **N-04** | 🟡 **Baja** | Compuerta QA post-cambios `src/` | `src/db/rls.sql` + 3 routes | Re-ejecutar `npm run lint`, `npm test` y `npm run test:integration` tras los cambios de código de `v1.1`. |

---

### Detalle Técnico y Remediación Exacta

#### 🟠 N-01 — Bug de sintaxis en comando `pg_dump` (`§8.1`, líneas 299–302)
- **Problema:** El comando actual pasa `--dbname="postgres"` y además `"sslmode=require"` como argumento posicional:
  ```powershell
  pg_dump --host="aws-0-sa-east-1.pooler.supabase.com" --port=5432 `
    --username="postgres.<project-ref>" --dbname="postgres" `
    --format=custom --no-owner --no-acl `
    --file="$rawDump" "sslmode=require"
  ```
  `pg_dump` interpreta `"sslmode=require"` como un segundo nombre de base de datos y aborta con `pg_dump: error: too many command-line arguments (first is "sslmode=require")`.
- **Corrección recomendada:** Pasar TLS mediante la variable de entorno estándar `PGSSLMODE` y limpiarla al finalizar junto con `PGPASSWORD`:
  ```powershell
  $env:PGSSLMODE = "require"
  pg_dump --host="aws-0-sa-east-1.pooler.supabase.com" --port=5432 `
    --username="postgres.<project-ref>" --dbname="postgres" `
    --format=custom --no-owner --no-acl `
    --file="$rawDump"
  # ... cifrado gpg y borrado de $rawDump ...
  Remove-Item Env:PGPASSWORD, Env:PGSSLMODE
  ```

#### 🟠 N-02 — Descalce documental en rotación de llaves `VAPID_*` (`§8.3`, línea 341)
- **Problema:** La matriz de rotación indica que al cambiar `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` las suscripciones existentes *"se limpiarán automáticamente ante `401`/`403`/`410` o limpiando la tabla"*. Sin embargo, en `src/lib/push.ts` (líneas 72–74) el código únicamente marca `"gone"` (y elimina de `push_subscriptions`) ante **`410` o `404`**:
  ```ts
  if (statusCode === 410 || statusCode === 404) {
    return "gone";
  }
  ```
  Los servicios Push devuelven habitualmente `401`/`403` ante llaves VAPID rotadas, por lo que esas filas quedarían retornando `"failed"` en cada ejecución de los lunes.
- **Corrección recomendada:** Ajustar el texto de la fila `VAPID_*` en `§8.3` para indicar explícitamente que tras actualizar las llaves en Vercel y hacer Redeploy se debe ejecutar `DELETE FROM push_subscriptions;` en Supabase SQL Editor (limpieza limpia e inmediata antes del siguiente lunes).

#### 🟡 N-03 — Higiene de memoria BSTR y escapado JSON en `curl.exe` en PowerShell 5.1 (`§3.3`, `§3.4`, `§7.1`, `§8.1`)
- **Problema:**
  1. Llamar `SecureStringToBSTR($sec)` inline dentro de `PtrToStringAuto(...)` sin liberar el puntero con `Marshal::ZeroFreeBSTR($bstr)` deja el buffer nativo sin liberar en la memoria del proceso PowerShell.
  2. En Windows PowerShell 5.1 (`powershell.exe`, instalado por defecto en Windows), pasar `-d '{"prefix":""}'` (`§3.4` L137) o `-d '{"rut":"12345670-K"}'` (`§7.1` L242) a `curl.exe` elimina las comillas dobles internas antes de entregar el argumento al binario nativo, pudiendo provocar `400 Invalid JSON` en lugar de probar la autorización real.
- **Corrección recomendada:**
  1. Reemplazar el bloque `Marshal::SecureStringToBSTR` por:
     ```powershell
     $sec = Read-Host "Pega el secreto" -AsSecureString
     $valor = [Net.NetworkCredential]::new("", $sec).Password
     $sec.Dispose()
     ```
  2. Pasar los cuerpos JSON a `curl.exe` por stdin (`--data-binary "@-"`), compatible al 100% con PowerShell 5.1 y PowerShell 7:
     ```powershell
     '{"prefix":""}' | curl.exe -i -X POST "https://<project-ref>.supabase.co/storage/v1/object/list/unit-pdfs" `
       -H "apikey: $anonKey" -H "Content-Type: application/json" --data-binary "@-"
     ```

#### 🟡 N-04 — Validación de suites QA tras cambios de código en `v1.1`
- **Problema:** Para cerrar `H-03` y `H-05`, se modificaron `src/db/rls.sql` y 3 Route Handlers (`process-pdf`, `lessons/[id]/generate`, `cron/daily`).
- **Corrección recomendada:** Antes de hacer push a `main` y desplegar en Vercel, re-ejecutar `npm run lint`, `npm test` y `npm run test:integration` para confirmar que las 116 pruebas unitarias y 46 de integración siguen en verde (opcionalmente agregando en `hito0-rls-seed.test.ts` una verificación de `SET LOCAL ROLE authenticated`).

---

## 4. Conclusión

El documento `docs/06-implementacion-y-despliegue.md` (`v1.1`) **no presenta brechas de seguridad Críticas ni Altas**. Corrigiendo los 2 ajustes medios (`N-01` y `N-02`) y los 2 menores (`N-03` y `N-04`), la guía queda **100% lista para ejecución en producción**.
