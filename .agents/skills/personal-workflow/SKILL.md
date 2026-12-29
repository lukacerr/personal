---
name: personal-workflow
description: El modus operandi para cerrar cualquier tarea en este repo — levantar el stack local con Docker, copiar la base de producción con db:pull, aplicar migraciones locales, probar en el browser, commitear una feature por commit respetando hooks, pushear a main (que despliega) y devolver la máquina al estado en que estaba. Úsala siempre que una tarea cambie código de producto.
---

# Flujo de trabajo de Personal

Este es el camino por defecto para terminar un cambio. Que el usuario no lo
repita en cada pedido no lo vuelve opcional.

## 0. Anotar el estado inicial

Antes de tocar nada, registrá lo que hay que restaurar al final:

- `docker info` — ¿el daemon de Docker Desktop estaba corriendo?
- `docker compose ps` — ¿el stack estaba levantado?
- `git status --short` y `git log -1` — worktree y HEAD de partida.

Si Docker Desktop no corre, en Windows está en
`$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe`.

## 1. Implementar con TDD

Lo de siempre (`AGENTS.md` raíz y los de cada directorio). Al formatear, corré
Biome **solo sobre los archivos tocados**: el checkout de Windows tiene CRLF y
`biome check --write` sobre directorios enteros reescribe cientos de archivos
solo por fin de línea. Si pasa, restaurá con `git checkout --` los que no tienen
diff de contenido.

## 2. Stack local con datos de producción

```powershell
docker compose up --build --wait
bun run db:pull
```

- `db:pull` necesita `pg_dump` y `psql` del **mismo major que producción**
  (PostgreSQL 18, igual que el contenedor `db` de Compose). Si no están en el
  PATH del host, usá los del contenedor: compilá un shim temporal **fuera del
  repo** (`bun build --compile` a `pg_dump.exe` y una copia `psql.exe`) que
  reenvíe los argumentos a `docker compose exec -T -e PGPASSWORD -e PGCONNECT_TIMEOUT db <tool>`,
  cambiando el `--file=<ruta del host>` por `/tmp/…` y moviéndolo con
  `docker compose cp` (de vuelta al host después de `pg_dump`, hacia el
  contenedor antes de `psql`). Anteponé su carpeta al `PATH` solo en esa sesión
  y borrala al terminar. El script no se modifica.
- Después del pull, aplicá a mano las migraciones que todavía no están en
  producción:
  `Get-Content apps/api/migrations/<tag>.sql -Raw | docker compose exec -T db psql -U personal -d personal`.
- Una ruta nueva de React Router (archivo nuevo en `app/routes`) no siempre la
  ve el watcher dentro del contenedor en Windows: `docker compose restart web`.

## 3. Validar

- `bun run typecheck` y `bun run test` (la suite de API usa el stack local).
- **Probar en el browser** con las herramientas de preview contra
  `http://localhost:5173`: el flujo real de la feature, en desktop y en un preset
  móvil. Para lo que ve un tercero sin sesión usá el perfil incógnito. El preset
  móvil no emula `pointer: coarse`; si el comportamiento depende de eso,
  sobrescribí `matchMedia` desde `evaluate` y decilo en el reporte.
- Lo que crees al probar (eventos, archivos, links) vive en la base local; borralo
  igual cuando sea fácil. Cerrá las pestañas de preview que abriste.

## 4. Commitear y pushear

- **Un commit por feature**, con los archivos de esa feature y su documentación.
  Nunca `--no-verify`: el pre-commit (lint-staged, typecheck, tests) tiene que
  pasar. Si falla, se arregla y se commitea de nuevo; no se hace amend de commits
  ya pusheados.
- `git push origin main`. Eso despliega todo en paralelo: migraciones por
  `.github/workflows/migrate.yml`, API por Cloud Run, web por Cloudflare Pages.
  Por eso una migración tiene que servirle también a la API vieja.
- Nunca corras `bun run mig:push` ni `drizzle-kit migrate`: producción la migra
  el workflow.

## 5. Dejar la máquina como estaba

- `docker compose down` si el stack no estaba levantado al empezar (sin `-v`:
  los volúmenes son bind mounts con datos del usuario).
- Cerrá Docker Desktop si no estaba corriendo (`Stop-Process -Name "Docker Desktop"`
  y `wsl --shutdown` si el daemon sigue vivo).
- Borrá los shims y archivos temporales.
- La base local queda con la copia de producción: es el estado sano esperado.
