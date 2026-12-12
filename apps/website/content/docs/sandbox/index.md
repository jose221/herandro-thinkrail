---
title: "Sandbox de seguridad opcional"
slug: sandbox
order: 4
description: "Cómo funciona el sandbox, qué corre dentro, cómo activarlo y configurarlo, y qué queda fuera en esta versión."
---

ThinkRail puede ejecutar el trabajo de un proyecto dentro de un contenedor endurecido. Es **opcional**: si no lo activas, la app se comporta como siempre y no arranca contenedores, no consume CPU/RAM extra y no crea entornos.

## ¿Ya viene integrado?

Sí. La app incluye la interfaz, el ciclo de vida, el motor Docker, el proxy de red, el ingress y las definiciones de las imágenes. **No incluye Docker**: necesitas Docker Desktop (macOS/Windows) o un motor Docker compatible en Linux, corriendo antes de activar el sandbox.

La primera vez que uses un entorno, ThinkRail construye automáticamente estas imágenes locales:

- `thinkrail/sandbox-base:3` — el contenedor del proyecto.
- `thinkrail-sandbox-proxy:1` — el proxy de egreso con allowlist.
- `thinkrail-sandbox-ingress:2` — el proxy de entrada para dev servers y el inspector.
- `thinkrail-sandbox-tcp:1` — el puente loopback para adaptadores DAP y el navegador.
- `thinkrail-sandbox-browser:1` — Chromium headless aislado para el panel Navegador.

La primera construcción necesita red para descargar la imagen base de Bun y los paquetes del sistema; después queda en caché. No hay que clonar el repositorio ni ejecutar `docker build` a mano.

## Activar y configurar

1. Abre **Settings → Sandbox**.
2. Activa **Habilitar sandbox**. Si Docker no está corriendo, la tarjeta del motor lo dice y el sandbox no arranca: no hay fallback silencioso al host.
3. Elige el **modo por defecto**:
   - `project` — un entorno por proyecto, compartido por sus worktrees. Es el recomendado.
   - `workspace` — un entorno por workspace, para repos no confiables o aislamiento máximo.
   - `stack` — reservado para varios proyectos que necesitan hablarse; hoy comparte el registro pero no crea una red multi-proyecto.
   - `off` — no sandbox.
4. Ajusta **recursos** (CPU, RAM, PIDs, disco) si tu equipo lo necesita. Los valores por defecto son razonables para desarrollo.
5. Revisa la **allowlist de red**. En modo `allowlist`, el contenedor solo sale a los hosts permitidos (npm, GitHub, PyPI, Go, crates.io, Google OAuth y lo que agregues); la LAN, el host y las IPs privadas quedan bloqueadas. `none` es para trabajo offline y `full` es un puente directo, no recomendado.

Los cambios de red y recursos se aplican al reiniciar el entorno.

## Crear un workspace dentro del sandbox

En el diálogo **New Workspace**, con el sandbox activo, aparece **Run in sandbox** para worktrees. Activado, el workspace nace con un override que lo manda al sandbox aunque el proyecto esté en `off`; desactivado, queda explícitamente en el host. El valor inicial sigue el modo por defecto configurado.

Al crear el workspace, el entorno arranca de forma perezosa en el primer uso. No se crea un contenedor por chat ni por pestaña.

## Qué corre dentro

- El shell del agente, las tools de archivos, instalaciones de paquetes, builds y tests.
- Los targets de **Run**, incluidos los compuestos.
- La **terminal** (PTY real dentro del contenedor, con resize).
- Los servidores **MCP stdio**.
- Las **mitades server de extensiones instaladas**: tools, comandos, hooks, sesiones, `workspaceFiles`, settings, UI, hooks interactivos/artefactos y factorías hijas.
- Los **LSP** cuando el entorno está corriendo; si el servidor no existe en el contenedor, la navegación cae al índice en memoria.
- **DAP con adaptador stdio** y el **V8 Inspector** de Node/Bun. El Inspector se conecta por el ingress del entorno; no se publica un puerto directo.
- Los comandos Git del shell del agente pasan por un broker del host; los scripts y la terminal usan un sidecar Git por entorno. Para remotos HTTPS, el host entrega al sidecar las credenciales que ya tiene configuradas, en un archivo de solo lectura que el contenedor del agente no ve. Para SSH, solo el sidecar recibe el socket de tu agente (nunca `~/.ssh`) y habla por el proxy de egreso. El `.git` del contenedor del agente queda de solo lectura.

## Qué queda en el host

- `pi`, las llamadas al modelo y las API keys. Las claves nunca entran al contenedor.
- Los servidores **MCP HTTP** y su OAuth/headers. La UI los marca como **Host bridge**.
- Las mitades server de las extensiones **integradas** (built-in).
- El navegador integrado y el emulador Android: son puentes explícitos al host, no están aislados. No los uses con código que no confías.
- Los adaptadores DAP que abren un puerto TCP corren dentro y el host los alcanza por un puente loopback; PHP DBGp (Xdebug llama de vuelta al IDE) sigue fallando cerrado.

## Terminal del sandbox

El botón **Terminal del sandbox** del topbar (y el del riel derecho) abre una terminal propia, separada de la terminal normal:

- Muestra el entorno del workspace activo y cambia con él.
- Si no hay un sandbox corriendo, muestra **No hay un sandbox corriendo para este workspace** y un botón **Iniciar sandbox**; no arranca nada solo.
- Si el sandbox está apagado para ese workspace, muestra el aviso y el acceso a Settings → Sandbox.
- Los comandos se ejecutan **solo dentro del contenedor**; no tocan la terminal del host.
- El shell corre como tu uid/gid y usa el prompt `sandbox@…`.

## Ciclo de vida y recursos

- **Lazy start:** el entorno arranca con el primer uso.
- **Auto-stop:** se detiene tras el tiempo de inactividad configurado; un entorno detenido no consume CPU/RAM.
- **Max runtime:** límite opcional de vida del entorno.
- **Disco:** el volumen home tiene una cuota blanda. Si se excede, el entorno se detiene y el error queda visible.
- **Huérfanos:** al arrancar y en el ciclo de inactividad se eliminan contenedores, redes y volúmenes del sandbox que ya no pertenecen a ningún entorno registrado.
- **Memory monitor:** muestra memoria, CPU, PIDs, red, disco y procesos del contenedor, atribuidos al workspace. Los checkpoints incluyen `sandboxBytes`.
- **Topbar:** indica el estado (off/ready/starting/running/stopped/error) y permite arrancar, detener o abrir Settings.

## Seguridad y límites

El sandbox reduce el impacto de dependencias y scripts no confiables, pero no es una frontera multi-tenant ni protege contra un kernel o hipervisor comprometido. El contenedor corre sin capabilities, con `no-new-privileges`, root de solo lectura, `/tmp` acotado y límites de CPU/RAM/PIDs. Usa tu uid/gid de host (o `1000:1000` si no se puede determinar) para que los worktrees montados sigan siendo escribibles en Linux. El home real, `~/.thinkrail`, `~/.ssh`, `~/.aws`, el keychain y otros proyectos no se montan. El socket del agente SSH solo se monta en el sidecar Git, que es código de confianza; el contenedor del agente no lo ve.

Para un repositorio realmente no confiable, usa el modo `workspace`, revisa la allowlist y evita el navegador/emulador del host.

## Problemas comunes

- **“Docker is not running”**: abre Docker Desktop y vuelve a intentar.
- **La primera construcción tarda**: es normal; descarga la imagen base y paquetes. Las siguientes veces usa caché.
- **No hay salida a un host**: agrégalo a la allowlist y reinicia el entorno.
- **Quieres saber qué intentó salir**: en Settings → Sandbox → Entornos, usa **Ver solicitudes bloqueadas** para leer las líneas `DENY` del proxy de egreso.
- **Un dev server no abre**: usa el puerto que muestra el topbar (`p<puerto>.localhost:<ingress>`) o la ruta `/p/<puerto>/`.
- **El debug falla cerrado**: el tipo de proyecto usa DBGp/TCP; configura un `adapterCommand` DAP stdio o desactiva el sandbox para ese debug.
- **Disco lleno**: el entorno se detiene al pasar la cuota; limpia el workspace o sube `diskMb` y vuelve a arrancar.
