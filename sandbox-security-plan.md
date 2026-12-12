# Plan de implementación — Sandbox de seguridad opcional para ThinkRail

> **Estado:** borrador para implementación
> **Fecha:** 2026-12-11
> **Ámbito:** ThinkRail desktop/server, macOS primero, Linux y Windows después
> **Relacionado:** `architecture.md`, `packages/server/src/workspaces/SPEC.md`,
> `packages/server/src/agent/SPEC.md`, `apps/web/src/panels/SPEC.md`, `apps/desktop/SPEC.md`

---

## 0. Resumen ejecutivo

ThinkRail hoy aísla los workspaces **solo a nivel Git**: cada workspace es un `git worktree` con su rama y su carpeta, pero el agente `pi`, sus tools de archivos, la terminal, los servidores MCP, los LSP, los debuggers y las extensiones corren en el proceso host con acceso completo al usuario.

El objetivo de este plan es añadir un **sandbox de seguridad opcional**, configurable por el usuario, que contenga el impacto de dependencias y paquetes maliciosos (`postinstall`, builds, tests, scripts de repos no confiables) sin convertir ThinkRail en una máquina de contenedores por workspace ni obligar a tener recursos encendidos todo el tiempo.

> **Opcional de verdad:** si el usuario no activa el sandbox, ThinkRail se comporta exactamente como hoy. No se instala ningún motor, no se crea ningún entorno, no se arranca ninguna VM y no se consume RAM/CPU adicional. El sandbox solo existe cuando el usuario lo habilita y lo usa.

### Decisiones clave propuestas

1. **El sandbox no es el workspace.** Es un **entorno de ejecución** (`SandboxEnvironment`) que puede alojar uno o varios workspaces.
2. **Modo por defecto: por proyecto.** Un entorno por proyecto, compartido por sus worktrees. No se crea un sandbox por workspace salvo que el usuario lo pida.
3. **Modo “stack” opcional para microservicios.** Varios proyectos comparten un entorno cuando necesitan hablarse (Keycloak, API, frontend, DB). Es un solo dominio de confianza: se advierte al usuario.
4. **Modo “workspace” opcional y efímero.** Para repos no confiables o tareas de alto riesgo. Es el más caro en recursos y el más aislado.
5. **El runtime completo va dentro:** `pi`, tools de archivos, terminal, LSP, debugger, MCP y la mitad `server` de las extensiones. Sandboxear solo la terminal es teatro.
6. **Lazy start + auto-stop.** El sandbox arranca al primer uso y se apaga tras inactividad. Apagado consume 0 CPU y 0 RAM; solo queda disco de la imagen/volumen, con límites y limpieza.
7. **Sin secretos ambientales.** El modelo, Git y GitHub se usan a través de proxies/brokers del host. Nunca se montan `~/.ssh`, `~/.aws`, el keychain ni tokens.
8. **Red controlada.** Red propia por entorno, sin `--network host`, egreso por allowlist y ingress por proxy del host. Keycloak y Google OAuth se resuelven con ese diseño.
9. **Fail-closed.** Si el usuario pidió sandbox y el motor no está disponible, no se arranca el agente sin sandbox de forma silenciosa.
10. **Navegador y Android no entran en el MVP.** Se tratan como *bridges* explícitos al host, deshabilitados para workspaces no confiables. Un navegador dentro del sandbox y un emulador remoto son fases posteriores.
11. **La red no está apagada por defecto: está filtrada.** El modo normal es `allowlist`, no `none`. Instalar paquetes funciona porque el proxy permite los registros y GitHub; lo que se bloquea es el resto de Internet, la LAN y el host. `none` existe para modo offline/air-gapped, con caché o mirror local.

### Recomendación de alcance para el MVP

| Incluido en MVP | Fuera del MVP |
|---|---|
| macOS con Colima/Lima + Podman | Windows y Linux completos |
| Un entorno por proyecto | Stacks multi-proyecto con Compose |
| `pi` + tools + terminal + LSP + debug + MCP dentro | Navegador sandboxed |
| Git broker + `.git` de solo lectura | Emulador Android dentro |
| Proxy de modelo y broker de GitHub | gVisor/microVM/remoto |
| Egreso por allowlist e ingress por proxy | Multi-tenant / nube |

---

## 0.1 Estado de implementación (2026-12-11)

Ya está en `main`:

- Contratos y RPC `sandbox.*`, protocolo v152 para las métricas.
- Motor Docker con contenedor endurecido, `.git` RO, límites de recursos y ciclo de vida.
- Proxy de egreso con allowlist (HTTP/HTTPS CONNECT), bloqueo de IPs privadas y allowlist por defecto para npm, GitHub, PyPI, Go, crates.io y Google OAuth.
- Shell del agente y **tools de archivos con path guard** dentro del sandbox; instalaciones `npm` verificadas dentro del contenedor.
- **Run** & Debug ejecuta el target dentro; los adaptadores DAP stdio, los DAP TCP (por un puente loopback) y el V8 Inspector de Node/Bun también corren dentro (Inspector por el ingress). PHP DBGp falla cerrado.
- **Ingress proxy** por entorno: el navegador del host abre `http://p<puerto>.localhost:<ingress>` y llega al servicio del contenedor.
- **Allowlist editable** en Ajustes → Sandbox → Red; los cambios se aplican al reiniciar el entorno.
- Ajustes → Sandbox, botón de la barra superior, start/stop y polling de estado.
- Métricas cgroup por entorno en el Monitor de memoria: tarjetas, línea del gráfico y `sandboxBytes` en los checkpoints.
- **Atribución por proceso** dentro del contenedor (`docker exec ps`) en la tarjeta del sandbox.
- **MCP stdio dentro del sandbox** mediante una fábrica de transportes de pi; HTTP MCP queda como bridge del host y la UI lo marca.
- **LSP dentro del sandbox** cuando el entorno está corriendo (`docker exec -i`), con fallback al índice si el servidor no existe en el contenedor.
- **Imágenes autoconstruidas** en el primer uso (base, proxy egress e ingress), sin clonar el repo ni ejecutar `docker build`.
- **Credenciales Git para scripts**: el sidecar recibe del host las credenciales HTTPS ya configuradas y el socket del agente SSH (nunca `~/.ssh`); su wrapper habla SSH por el proxy de egreso. El contenedor del agente no ve ninguna de las dos cosas.
- **Solicitudes bloqueadas visibles**: Settings → Sandbox → Entornos muestra las líneas `DENY` recientes del proxy de egreso, sin abrir una terminal.
- **Settings en caliente**: los workers de extensiones reciben los cambios de settings mientras la sesión sigue viva; la cancelación de `awaitToolResponse` también cruza el RPC.
- **Puente TCP para DAP**: un sidecar mínimo publica un puerto loopback y lo reenvía al puerto del contenedor; los adaptadores DAP TCP ya funcionan dentro del sandbox.
- **SSH en el sidecar**: el socket del agente SSH del host se monta solo en el sidecar Git, que enruta SSH por el proxy de egreso con un `ProxyCommand`; el contenedor del agente no lo ve. HTTPS y SSH quedaron validados en el smoke real.
- **Proxy compatible con curl**: además de `HTTP_PROXY`/`HTTPS_PROXY`, el contenedor recibe las variables en minúscula que curl sí respeta.
- **UID/GID del host**: los entornos nuevos corren con el uid/gid del host (o `1000:1000` si no se puede determinar) y el volumen home se inicializa antes de montarlo; los entornos antiguos conservan su usuario y `exec`, terminal y MCP lo leen del contenedor.
- **Mitades server de extensiones instaladas dentro** de un worker aislado: tools, comandos, hooks, sesiones, `workspaceFiles`, settings, UI, hooks interactivos/artefactos y factorías hijas.
- **Limpieza de huérfanos** al arrancar y en el ciclo de inactividad; **cuota blanda de disco** medida sobre el volumen home y parada visible al excederla.
- **Nuevo workspace en sandbox** desde el diálogo de creación, con el modo por defecto del proyecto.
- **Broker de Git** en dos capas: el shell del agente valida y ejecuta en el host; un sidecar por entorno atiende a scripts/terminal dentro de la red interna, con la misma política, `.git` RW solo en el sidecar y sin credenciales del host.
- Skill `sandbox` incluida y skill `memory-monitor` actualizada.
- Pruebas unitarias, suite completa y smokes reales de Docker (engine, MCP y Git).

Pendiente antes de llamarlo completo: navegador/emulador aislados (hoy son bridges explícitos al host) y validación real en Windows. Linux ya corre el workflow **Sandbox smoke** con Docker real (motor, red, ingress, Run/Debug, Git, SSH/HTTPS y workers de extensiones).

---

## 1. Objetivo general

Permitir que el usuario ejecute el runtime de un workspace de ThinkRail dentro de un **entorno aislado, opcional y configurable**, que contenga el impacto de código y dependencias maliciosas —sin exponer el home, las credenciales ni los demás proyectos— y que mantenga el flujo normal de desarrollo: editar archivos, usar terminal, instalar dependencias, correr tests, levantar servicios y acceder a APIs externas autorizadas.

---

## 2. Objetivos específicos

1. **Aislamiento real del host.** Ningún proceso del sandbox puede leer `~/.ssh`, `~/.aws`, el keychain, `~/.thinkrail`, otros proyectos ni el resto del home.
2. **Aislamiento entre proyectos.** Por defecto, un proyecto no puede leer ni atacar los archivos, procesos o servicios de otro.
3. **Alcance configurable.** El usuario elige `off`, `project`, `stack` o `workspace`; el modo por defecto es `project`.
4. **Ciclo de vida eficiente.** Arranque bajo demanda, parada por inactividad, límites de CPU/RAM/PIDs/disco y limpieza de entornos huérfanos.
5. **Runtime completo dentro.** `pi`, tools de archivos, terminal PTY, LSP, debugger, MCP y extensiones corren dentro del sandbox.
6. **Red útil y segura.** Servicios entre proyectos por DNS interno; ingress desde el navegador del host por proxy; egreso a npm, GitHub, Google OAuth y APIs autorizadas por allowlist.
7. **Credenciales fuera del sandbox.** Proxy de modelo, broker de Git/GitHub y variables de entorno saneadas.
8. **Git sin fugas.** El sandbox no puede escribir hooks/config que el host ejecute después; las operaciones de escritura pasan por un broker.
9. **UX clara.** Configuración global, política por proyecto, override al crear workspace, badge de estado, uso de recursos y errores accionables.
10. **Seguridad verificable.** Pruebas automáticas de escape, red, mounts, límites y ciclo de vida.
11. **Compatibilidad.** macOS primero; Linux con Podman rootless; Windows con WSL2.
12. **Documentación y migración.** Los workspaces existentes quedan sin sandbox; activarlo es explícito.

---

## 3. Meta (Definition of Done)

La implementación se considera terminada cuando:

- [ ] El usuario puede activar el sandbox globalmente en **Ajustes → Sandbox**.
- [ ] Puede elegir política por proyecto: `off`, `project`, `stack` o `workspace`.
- [ ] Al crear un workspace (`⌘N` / “Crear espacio de trabajo”) puede marcar “Ejecutar en sandbox” y elegir el entorno; el valor por defecto viene del proyecto.
- [ ] Un workspace sandboxed puede: editar archivos, abrir terminal, instalar dependencias, correr tests y levantar un dev server.
- [ ] El navegador embebido puede abrir el dev server a través del proxy del host.
- [ ] El agente puede llamar al modelo sin que la API key esté dentro del sandbox.
- [ ] El agente puede hacer `git status`, `diff`, `commit` y `push` sin montar credenciales ni `.git` en escritura.
- [ ] `~/.ssh`, `~/.aws`, `~/.thinkrail`, el keychain y otros proyectos son inaccesibles desde el sandbox.
- [ ] La red privada del host, `169.254.169.254` y los servicios no publicados están bloqueados.
- [ ] El sandbox se detiene solo tras el timeout de inactividad y consume 0 CPU/RAM detenido.
- [ ] Si el motor no está disponible, la UI lo dice y **no** hace fallback silencioso.
- [ ] Pasan las pruebas de seguridad, integración y E2E descritas en este plan.
- [ ] La documentación de usuario y las specs del repo quedan actualizadas.

---

## 4. Alcance y no alcance

### 4.1 En alcance

- Sandbox local por workspace/proyecto/stack.
- Contenedor rootless sobre una VM Linux en macOS.
- Runtime completo del agente dentro.
- Terminal, LSP, debugger y MCP dentro.
- Git broker y proxy de modelo.
- Red por entorno, ingress/egress proxy.
- Configuración global, por proyecto y por workspace.
- Ciclo de vida y límites de recursos.
- Pruebas de seguridad y E2E.
- Migración de workspaces existentes.

### 4.2 Fuera de alcance (explícito)

- Aislamiento multi-tenant o multiusuario.
- Protección contra exploits de kernel, hipervisor o hardware.
- Protección contra un host ya comprometido.
- Evitar que el agente envíe código al proveedor del modelo.
- Emulador Android dentro del sandbox en el MVP.
- GPU/CUDA dentro del sandbox.
- Sandbox remoto en la nube.
- Garantizar que un paquete sea “bueno”; solo limitar lo que puede hacer.

---

## 5. Modelo de amenazas

### 5.1 Activos a proteger

| Activo | Por qué importa |
|---|---|
| `~/.ssh`, `~/.aws`, keychain | Acceso a servidores y nube |
| `~/.thinkrail` | Proyectos, workspaces, transcripciones, configuración |
| Otros proyectos y worktrees | Código y secretos de otros clientes/repos |
| Proceso host de ThinkRail | Puede leer todo y servir la UI |
| Tokens de Git/GitHub | Publicar, borrar ramas, exfiltrar código |
| API keys del modelo | Coste y acceso al proveedor |
| Red local | Keycloak, DBs, servicios internos, router |
| Persistencia del host | LaunchAgents, cron, servicios |

### 5.2 Atacantes y vectores

| Vector | Ejemplo |
|---|---|
| Dependencia maliciosa en instalación | `postinstall` que lee env y publica a un servidor |
| Dependencia maliciosa en runtime | Test/build que escanea el home |
| Repo no confiable | Scripts de build, `AGENTS.md` con prompt injection |
| Paquete comprometido | Versión publicada con backdoor |
| Extensión/MCP malicioso | Código arbitrario con acceso al host |
| Prompt injection | El agente ejecuta comandos que el atacante eligió |
| Ataque de red | Contenedor alcanza servicios del host o metadata cloud |

### 5.3 Fronteras de confianza

1. **Host:** confiable; el usuario y ThinkRail.
2. **SandboxEnvironment:** no confiable para el host, pero confiable entre los proyectos que el usuario decidió agrupar.
3. **Servicios externos:** no confiables; solo por allowlist.
4. **Modelo:** confiable para responder, pero ve todo el contexto que se le envía.

### 5.4 Insight central

> Si el sandbox no incluye **todo** el código que se ejecuta, el atacante usa el componente que quedó fuera. Por eso el MVP mueve `pi`, tools, terminal, MCP y extensiones dentro; dejar la terminal sola no aumenta la seguridad.

---

## 6. Decisiones de arquitectura

### D1. El sandbox es un entorno, no un workspace

**Decisión:** separar `Workspace` (unidad Git) de `SandboxEnvironment` (unidad de ejecución y seguridad). Un entorno puede alojar varios workspaces y proyectos.

**Modos:**

| Modo | Aísla host | Aísla proyectos entre sí | Recursos | Cuándo usarlo |
|---|---|---|---|---|
| `off` | No | No | 0 | Confianza total; comportamiento actual |
| `project` | Sí | Sí | Bajo | **Default**; un entorno por proyecto |
| `stack` | Sí | **No dentro del stack** | Medio | Microservicios que deben hablarse |
| `workspace` | Sí | Sí | Alto | Repo no confiable o tarea de alto riesgo |

**Rationale:** el usuario no quiere un sandbox por workspace. Un entorno por proyecto amortiza recursos y mantiene el aislamiento entre proyectos. Un “stack” cubre el caso de microservicios. Un workspace aislado queda como opción explícita para riesgos altos.

**Consecuencia:** en modo `project` **sí puede haber varios workspaces/worktrees del mismo proyecto** en un solo sandbox; **no se mezclan proyectos distintos** salvo en modo `stack`. Los worktrees comparten red, procesos y cgroup; hay que gestionar puertos y stacks de servicios. Se documenta como limitación del modo `project`.

---

### D2. Un solo VM, varios contenedores

**Decisión:** en macOS, usar **una VM Linux compartida** (Colima o Lima) y **un contenedor por entorno**. En Linux, contenedores rootless directamente. En Windows, WSL2.

**Rationale:** la VM es el límite fuerte en macOS; levantar una VM por entorno es caro. Los contenedores comparten kernel dentro de la VM, pero un escape de contenedor cae en la VM, no en macOS.

**Consecuencia:** si la VM se apaga, todos los entornos fríos tardan más en arrancar. La VM se apaga cuando no hay entornos activos (configurable).

---

### D3. Runtime completo dentro

**Decisión:** mover `pi` a un **worker** dentro del sandbox. Las tools de archivos, terminal, LSP, debugger, MCP y extensiones viven en ese worker.

**Rationale:** `pi` corre hoy in-process con tools que acceden al filesystem. Si se queda en el host, el sandbox no protege.

**Consecuencia:** cambio arquitectónico grande: IPC, streaming de eventos, ciclo de vida, sesiones, archivos de sesión, permisos. Es la fase más costosa.

---

### D4. Red por entorno, sin host network

**Decisión:** cada entorno tiene su propia red bridge/DNS. No se usa `--network host`. El ingress se publica por un proxy del host; el egreso pasa por un proxy con allowlist.

**Rationale:** compartir `127.0.0.1` con el host permite atacar la UI, otros servicios y el wire sin autenticación.

**Consecuencia:** hay que mapear puertos y URLs; los redirects OAuth deben usar el dominio del proxy.

---

### D5. Secretos fuera del sandbox

**Decisión:** el contenedor del agente no recibe API keys, tokens de Git, `SSH_AUTH_SOCK`, credenciales cloud ni keychain. El modelo se consume por un proxy del host; Git/GitHub por un broker. Solo el sidecar Git de confianza recibe el socket del agente SSH y las credenciales HTTPS.

**Rationale:** la mayoría de ataques de paquetes buscan credenciales. Sin secretos, el botín se reduce mucho.

**Consecuencia:** hay que implementar proxies, autenticación de worker, timeouts y auditoría.

---

### D6. Git broker + `.git` de solo lectura

**Decisión:** montar el `.git` del repo en **solo lectura** y interceptar las operaciones de escritura (`commit`, `checkout`, `push`, `config`) con un `git` shim que llama a un broker del host. El host ejecuta Git con hooks y configuración saneados.

**Rationale:** montar `.git` en RW permite escribir hooks, `core.sshCommand`, `filter.*` o `fsmonitor` que el host podría ejecutar después: sería un escape. Montarlo solo en RO permite a LSP y `git status/diff/log` leer, pero no persistir.

**Consecuencia:** el broker debe validar cwd, rama, remoto y argumentos; no puede ser un “ejecuta cualquier git” sin política. Es una pieza delicada.

---

### D7. Navegador y Android: bridges explícitos, con acceso local por proxy

**Decisión:** en el MVP, el navegador embebido y el emulador Android siguen en el host y se marcan como **bridges**. Para workspaces sandboxed no confiables se deshabilitan por defecto. Un navegador headless dentro del sandbox y un emulador remoto son fases posteriores.

**Cómo ven lo local:**

- **Navegador del host → dev server del sandbox:** el servidor se publica por el **ingress proxy** del host (`http://127.0.0.1:<puerto>` o `http://<env>.sandbox.localhost`). El navegador no entra a la red interna del sandbox; solo ve los puertos publicados.
- **Navegador del host → Internet:** es el navegador normal del usuario; **no** pasa por la allowlist del sandbox. Los avisos de “permitir dominio” aplican al agente/sandbox, no a la navegación manual del usuario.
- **Agente controlando el navegador del host (CDP):** si el agente abre una URL desde el navegador del host, esa petición sale del host y **evita** la allowlist. Por eso el bridge del navegador se deshabilita para workspaces no confiables; no es un sandbox de red.
- **Emulador Android:** corre en el host. Para hablar con un backend del sandbox, este se publica por ingress y la app usa el host/puerto publicado (no `10.0.2.2` apuntando al sandbox). El sandbox no alcanza el emulador salvo un bridge explícito.
- **Fase 2:** navegador headless dentro del sandbox con CDP proxy y screenshots; ahí sí aplican allowlist y prompts de dominio al navegador.

**Rationale:** el navegador del host tiene acceso a archivos, cookies y perfil; CDP es una puerta. El emulador Android necesita virtualización que no está disponible dentro de la VM Linux de macOS.

**Consecuencia:** la seguridad de un workspace sandboxed baja si el usuario habilita estos bridges; la UI debe advertirlo y distinguir “red del sandbox” de “navegación del usuario”.

---

### D8. Lazy start + auto-stop

**Decisión:** el sandbox arranca al primer uso (prompt, terminal, build, test, debug o servicio) y se detiene tras `idleTimeoutMinutes` sin actividad. Los volúmenes persisten; el contenedor puede quedar detenido para arranque rápido o eliminarse tras N días.

**Rationale:** el usuario no quiere RAM/disco “a lo desgraciado”. Detenido no consume CPU/RAM; solo disco.

**Consecuencia:** el primer arranque es más lento; hay que mostrar estado y evitar dobles arranques.

---

### D9. Fail-closed

**Decisión:** si el usuario pidió sandbox y el motor no está instalado, falla o no puede aplicar la política, el agente no arranca. Se ofrece “Reintentar” o “Ejecutar sin sandbox” como acción explícita y advertida.

**Rationale:** un fallback silencioso convierte una promesa de seguridad en una ilusión.

---

### D10. Un “stack” es un dominio de confianza

**Decisión:** agrupar varios proyectos en un entorno `stack` es una decisión explícita. Todos los proyectos del stack pueden verse entre sí, compartir red y servicios. La UI muestra qué proyectos están dentro y advierte.

**Rationale:** es exactamente lo que se necesita para microservicios, pero también lo que un atacante quiere: un solo entorno con todo.

**Consecuencia:** no se permite añadir proyectos a un stack sin confirmación; se muestra el inventario y se puede expulsar.

---

### D11. Red filtrada, no apagada

**Decisión:** el modo normal es `allowlist`. Instalar paquetes funciona porque el proxy permite registros, GitHub y APIs declaradas. `none` es una opción explícita para offline/air-gapped, con caché o mirror local. La política puede cambiar por fase (`install`, `run`, `services`).

**Rationale:** un sandbox sin red no puede instalar dependencias ni usar Keycloak/Google; uno con red abierta pierde gran parte del beneficio. La allowlist y las fases dan el punto medio.

**Consecuencia:** hay que mantener el proxy, la allowlist, los avisos de dominio y el caché/mirror; el usuario debe poder aprobar un dominio sin reiniciar.

---

## 7. Conceptos y modelo de datos

### 7.1 Conceptos

- **Workspace:** `git worktree` con rama y carpeta; unidad de edición y revisión.
- **SandboxEnvironment:** unidad de ejecución aislada; contenedor con su red, volúmenes y límites.
- **Stack:** entorno `stack` que agrupa varios proyectos para que se comuniquen.
- **Política:** `off`, `project`, `stack` o `workspace`, configurada global, por proyecto o por workspace.
- **Bridge:** servicio del host expuesto al sandbox o controlado desde él (navegador, Android, keychain, clipboard).

### 7.2 Tipos propuestos

```ts
type SandboxMode = "off" | "project" | "stack" | "workspace";
type SandboxEngine = "podman" | "docker";
type SandboxState = "stopped" | "starting" | "running" | "idle" | "stopping" | "error";

interface SandboxResources {
  cpus: number;
  memoryMb: number;
  pids: number;
  diskMb: number;
}

interface SandboxNetworkPolicy {
  mode: "none" | "allowlist" | "full";
  allow: string[];
  allowHost: boolean;
  allowLan: boolean;
  /** Overrides por fase: el manager cambia la política según lo que se esté ejecutando. */
  phases?: {
    install?: "none" | "allowlist";   // fetch de dependencias
    run?: "none" | "allowlist";       // tests, builds, scripts
    services?: "allowlist" | "full";  // dev servers y APIs externas
  };
}

interface SandboxSettings {
  enabled: boolean;
  engine: SandboxEngine;
  defaultMode: SandboxMode;
  idleTimeoutMinutes: number;
  maxRuntimeMinutes: number;
  maxEnvironments: number;
  diskQuotaGb: number;
  defaultResources: SandboxResources;
  network: SandboxNetworkPolicy;
  stopVmWhenIdle: boolean;
}

interface SandboxEnvironment {
  id: string;
  name: string;
  mode: Exclude<SandboxMode, "off">;
  projectIds: string[];
  workspaceIds: string[];
  image: string;
  state: SandboxState;
  resources: SandboxResources;
  network: SandboxNetworkPolicy;
  createdAt: number;
  lastUsedAt: number;
  lastError?: string;
}

interface ProjectSandboxPolicy {
  mode: SandboxMode;
  stackId?: string;
  idleTimeoutMinutes?: number;
  resources?: Partial<SandboxResources>;
  network?: Partial<SandboxNetworkPolicy>;
}

interface WorkspaceSandboxOverride {
  mode?: SandboxMode;
  stackId?: string;
  ephemeral?: boolean;
}

type NetworkDestinationKind = "egress" | "host-service" | "cross-environment";

interface NetworkPermissionRequest {
  id: string;
  environmentId: string;
  workspaceId?: string;
  process?: string;
  kind: NetworkDestinationKind;
  destination: {
    host: string;
    port: number;
    protocol: "http" | "https" | "tcp";
  };
  /** Texto para la UI; nunca incluye secretos. */
  requestedAt: number;
}

type NetworkPermissionDecision = "once" | "always" | "deny";

interface NetworkPermissionResolution {
  requestId: string;
  decision: NetworkPermissionDecision;
}
```

### 7.3 Persistencia propuesta

| Dato | Dónde |
|---|---|
| Configuración global | `~/.thinkrail/config.json` → `sandbox` |
| Entornos y políticas | `~/.thinkrail/sandbox.json` |
| Estado runtime | En memoria del host; no se persiste |
| Secretos | Nunca en estos archivos; broker/proxy |
| Logs de sandbox | `~/.thinkrail/logs/sandbox/` con retención |
| Volúmenes | Gestionados por Podman/Docker; nombres `tr-<envId>` |

`~/.thinkrail/sandbox.json` debe ser versionado (`version: 1`) y tolerante a corrupción: si falla, se reconstruye desde las políticas por proyecto y se avisa.

---

## 8. Topología e infraestructura

### 8.1 Diagrama general

```mermaid
flowchart LR
  subgraph Host["Host macOS"]
    UI["ThinkRail UI"]
    Browser["Navegador embebido"]
    Mgr["Sandbox Manager"]
    Ingress["Ingress proxy"]
    Egress["Egress proxy"]
    Broker["Git / GitHub / Model broker"]
  end

  subgraph VM["VM Linux (Colima / Lima)"]
    subgraph EnvA["Entorno A — Proyecto A"]
      WorkerA["worker pi + terminal + LSP + MCP"]
      FilesA["worktree A (RW)"]
      SvcA["servicios: API, DB"]
    end
    subgraph EnvB["Entorno B — Proyecto B"]
      WorkerB["worker pi + terminal + LSP + MCP"]
      FilesB["worktree B (RW)"]
    end
  end

  UI --> Mgr
  Mgr -->|podman/docker| VM
  Browser --> Ingress --> SvcA
  Browser --> Ingress --> WorkerA
  WorkerA --> Egress --> Internet
  WorkerB --> Egress
  WorkerA <--> Broker
  Broker --> UI
```

### 8.2 Qué corre en cada lado

| Componente | Host | Sandbox | Nota |
|---|---|---|---|
| UI web / Electron | ✅ | | No se mueve |
| Proyectos/workspaces metadata | ✅ | | El host es la fuente de verdad |
| `pi` y sesiones | | ✅ | Worker |
| Tools de archivos | | ✅ | Deben validar rutas dentro del worktree |
| Terminal PTY | | ✅ | `podman exec` o agente PTY interno |
| LSP | | ✅ | Toolchains en la imagen |
| Debugger/DAP | | ✅ | Dentro; Inspector por ingress, TCP DAP por puente loopback, DBGp cerrado |
| MCP servers | | ✅ | Por defecto; bridges clasificados |
| Extensiones (server half) | | ✅ | Host services por RPC explícito |
| Navegador | ✅ | ❌ MVP | Bridge; fase 2 sandboxed |
| Android emulator | ✅ | ❌ MVP | No soportado en sandbox |
| Git | ✅ broker | ❌ escritura | `.git` RO dentro |
| Modelo | ✅ proxy | ❌ key | Worker usa proxy |
| Ingress | ✅ | | Proxy del host |
| Egreso | ✅ proxy | | Allowlist |

### 8.3 Un solo VM, varios entornos

- La VM (Colima/Lima) se crea una vez con recursos configurables.
- Cada entorno es un contenedor con su red, volúmenes y límites.
- La VM se apaga cuando no hay entornos activos y `stopVmWhenIdle` está activo.
- El host nunca monta el socket de Podman/Docker dentro de un entorno.

### 8.4 Flujo de arranque

```mermaid
stateDiagram-v2
  [*] --> stopped
  stopped --> starting: primer uso
  starting --> running: health check OK
  starting --> error: fallo de motor/imagen
  running --> idle: sin actividad > timeout
  idle --> running: nueva actividad
  running --> stopping: stop manual / max runtime
  idle --> stopping: stop manual
  stopping --> stopped
  error --> starting: reintentar
  stopped --> [*]: eliminar entorno
```

---

## 9. Red, servicios y acceso externo

### 9.1 Principios

1. Cada entorno tiene su propia red y DNS.
2. No hay `--network host`, ni `host.docker.internal` por defecto.
3. El sandbox no alcanza `127.0.0.1` del host.
4. El ingress se publica por el proxy del host.
5. El egreso pasa por un proxy con allowlist.
6. Se bloquean rangos privados, link-local, metadata (`169.254.169.254`) y DNS interno no permitido.
7. Todo intento denegado se registra y se puede ver en la UI.

### 9.2 Ingress: cómo abre el navegador un dev server

```
Navegador host
  → http://127.0.0.1:<puerto-publicado>/  (o https://<env>.sandbox.localhost)
  → Ingress proxy del host
  → red del entorno
  → servicio del workspace (Vite, Next, API…)
```

- Cada servicio publicado recibe un puerto efímero del host y un nombre estable por entorno.
- El proxy valida que el servicio pertenezca a un workspace sandboxed.
- No se exponen puertos en `0.0.0.0`; solo loopback.
- Para OAuth, el redirect URI usa el dominio del proxy, no el host interno.

### 9.3 Egreso: npm, GitHub, Google

```
worker/servicio → Egress proxy → allowlist → Internet
```

Allowlist inicial propuesta:

- `registry.npmjs.org`, `registry.yarnpkg.com`
- `github.com`, `api.github.com`, `codeload.github.com`
- `objects.githubusercontent.com`
- `pypi.org`, `files.pythonhosted.org`
- `proxy.golang.org`, `sum.golang.org`
- `crates.io`, `static.crates.io`
- `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`
- Dominios del proveedor de modelo **solo** si se usa proxy directo; preferible no exponerlos.

Reglas:

- Métodos y destinos validados por el proxy.
- DNS resuelto por el proxy; no se confía en el DNS del contenedor.
- Se bloquea `169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8` salvo loopback interno.
- Logs de dominio, bytes y estado; retención configurable.
- Si se necesita TLS MITM, se instala el CA del proxy en la imagen; si no, SNI + allowlist.

### 9.3.1 ¿Cómo instala paquetes la IA si el sandbox no tiene red?

**No se le quita la red: se le da una red filtrada.** El modo por defecto es `allowlist`, no `none`. El flujo es:

```
bun install / npm ci / pnpm install / yarn
  → DNS y HTTP(S) del sandbox apuntan al egress proxy
  → el proxy permite registry.npmjs.org, github.com, codeload.github.com…
  → descarga tarballs y los deja en el caché del sandbox
  → lo demás (LAN, host, metadata cloud, dominios no listados) se bloquea
```

Configuración dentro de la imagen:

```bash
export HTTP_PROXY=http://egress:3128
export HTTPS_PROXY=http://egress:3128
export NO_PROXY=localhost,127.0.0.1,keycloak,api,db
npm config set registry https://registry.npmjs.org/
```

Lo que ve el usuario:

- Si el paquete está en un registro permitido, **instala normal**.
- Si el paquete baja de un dominio no permitido (registro privado, CDN raro, GitHub Enterprise), el proxy responde `403` y la UI muestra:
  “El sandbox intentó acceder a `npm.empresa.com`. ¿Permitir una vez / siempre para este entorno / denegar?”
- El usuario puede añadir dominios en **Ajustes → Sandbox → Red** o en el aviso, sin reiniciar el workspace.
- Los registros privados se permiten por dominio; el token de autenticación se inyecta en el proxy desde el host o se pide una vez, nunca queda en el `env` del sandbox.

### 9.3.2 Fases de red: instalar con red, ejecutar sin red

La política puede cambiar según la fase, que es donde está la mayor ganancia de seguridad:

| Fase | Red | Por qué |
|---|---|---|
| **Install** (`npm ci`, `bun install`) | `allowlist` a registros y GitHub | Necesita descargar; no hay secretos dentro |
| **Build/Test** (`npm test`, `build`, `postinstall` ya ejecutado) | `none` o `allowlist` mínima | Un paquete malicioso no puede exfiltrar en runtime |
| **Services** (`npm run dev`, Keycloak, APIs) | `allowlist` a lo declarado | El dev server y OAuth necesitan red |
| **Offline/air-gapped** | `none` + caché/mirror | No sale nada; instalar desde caché o mirror local |

El manager cambia la política al entrar/salir de cada fase. Si un test necesita red y la fase está en `none`, falla con un aviso claro y el usuario puede permitir esa fase para ese entorno.

#### Modo sin red de verdad

Si el usuario elige `none` (por política o por air-gapped), la IA **no puede descargar de Internet**, pero sí puede instalar si existe una fuente local:

1. **Caché de paquetes del entorno**: volumen con los tarballs ya descargados por un install anterior o precargados por el usuario.
2. **Mirror local**: Verdaccio (npm), devpi (PyPI), un proxy de Go modules o un registry de contenedores dentro del stack.
3. **Precarga desde el host**: el usuario ejecuta `npm pack`/`bun pm pack` fuera del sandbox y deja los tarballs en el volumen; el sandbox instala con `--offline`.
4. **Fase de instalación controlada**: se permite red solo durante el install, se corta antes de ejecutar tests/builds.

Esto es útil para repos no confiables: instalas con allowlist y sin secretos, luego ejecutas con `none` para que el código instalado no pueda hablar con Internet.

#### Lo que el allowlist no evita

- Un paquete malicioso **sí puede** hablar con los dominios permitidos. Por eso el install corre sin secretos y con logs.
- Un `postinstall` puede modificar el workspace o `node_modules`; por eso los artefactos que luego ejecutes en el host deben reconstruirse o tratarse como confiables.
- Si permites `full`, pierdes la mayor parte del beneficio de exfiltración; se reserva para casos explícitos y advertidos.

### 9.3.3 Permisos de red en tiempo de ejecución

Sí: cuando un proceso del sandbox intenta salir a un destino no permitido, **no se queda con un error críptico**. El proxy lo bloquea, el host emite una **solicitud de permiso** y la UI pregunta. Es exactamente “¿quieres permitir este acceso?”.

#### Flujo

```mermaid
sequenceDiagram
  participant P as Proceso en sandbox
  participant E as Egress proxy
  participant H as Host / ThinkRail
  participant U as Usuario
  P->>E: HTTPS auth.empresa.com:443
  E-->>P: 403 + requestId
  E->>H: networkPermissionRequest
  H->>U: “El workspace evolution-api quiere acceder a auth.empresa.com:443”
  U->>H: Permitir una vez / Siempre / Denegar
  H->>E: aplica regla
  H-->>P: reintentar (o el cliente reintenta)
  P->>E: HTTPS auth.empresa.com:443
  E-->>P: 200
```

#### Qué muestra la solicitud

```
┌────────────────────────────────────────────────────────────┐
│  Acceso de red bloqueado                                   │
│                                                            │
│  El workspace “evolution-api” intentó conectarse a:        │
│  auth.empresa.com:443 (HTTPS)                              │
│                                                            │
│  Proceso: node · Proyecto: evolution-api                   │
│  Entorno: project · Stack: no                              │
│                                                            │
│  [ Permitir una vez ]  [ Permitir siempre ]  [ Denegar ]   │
└────────────────────────────────────────────────────────────┘
```

- **Permitir una vez:** regla temporal (por sesión o TTL de 10–30 min).
- **Permitir siempre:** se guarda en la política del entorno; aplica a todos los procesos de ese entorno.
- **Denegar:** se guarda como denegación; el agente recibe un error claro y no reintenta en bucle.

#### Reglas

- La solicitud se **deduplica** por entorno + destino para evitar prompt storms.
- Se muestra el **destino exacto** (`host:puerto`), no “Internet” en general.
- Sin wildcards por defecto; `*.empresa.com` exige confirmación extra.
- Si el entorno es un `stack`, la UI advierte: “Este permiso aplica a los N proyectos del stack”.
- `Permitir siempre` en un stack es más peligroso; se muestra el inventario.
- El agente recibe un código (`SANDBOX_NETWORK_DENIED`) con el `requestId`; debe informar al usuario y esperar, nunca asumir que se permitió.
- Todo queda en el log de auditoría: destino, proceso, decisión, usuario y hora.
- Si el usuario está ausente o en modo autónomo, la política es **denegar** y el agente reporta; no hay auto-permiso.

#### Tipos de destino (no todo es “dominio”)

| Destino | Ejemplo | Solicitud |
|---|---|---|
| HTTPS/HTTP | `auth.empresa.com:443` | Dominio + puerto |
| TCP crudo (DB, LDAP) | `db.empresa.com:5432` | Host + puerto + protocolo |
| Servicio del host | `127.0.0.1:8080` | **Host bridge**; advertencia fuerte |
| Servicio de otro sandbox | `api.stack.local:3000` | Ruta entre entornos; preferir stack |
| Keycloak en el mismo stack | `keycloak:8080` | Ya permitido por DNS interno |

#### Keycloak: los cuatro casos

1. **Keycloak dentro del mismo stack** → `http://keycloak:8080`; no hay prompt, ya está en la red del entorno.
2. **Keycloak en la nube** (`auth.empresa.com`) → primer intento bloqueado; prompt de dominio; al permitir, funciona el backend y el JWKS.
3. **Keycloak en el host** (`localhost:8080`) → no es un dominio, es un **host bridge**. Se advierte que reduce el aislamiento; lo recomendable es mover Keycloak al stack o publicarlo por el ingress.
4. **Keycloak en otro sandbox** → bloqueado por defecto; se mueve al mismo stack o se crea una ruta explícita.

#### Limitaciones honestas

- El proxy solo puede pedir permiso si ve el destino (HTTP/HTTPS por proxy, SNI, o reglas TCP). Un protocolo exótico puede requerir una regla `host:puerto` predeclarada.
- Permitir un dominio permite **todo** lo que el sandbox quiera hacer contra ese dominio; no distingue “Keycloak” de “otro endpoint del mismo host”.
- Un paquete malicioso puede usar un dominio permitido para exfiltrar. Por eso se permite lo mínimo, se registra y se corre sin secretos.
- Si el usuario permite `localhost` del host sin bridge, se rompe el aislamiento; por eso el host service es un permiso aparte y más visible.

### 9.4 Keycloak

Keycloak corre **como servicio del stack**, no en el host:

```yaml
# conceptual
services:
  keycloak:
    image: quay.io/keycloak/keycloak:latest
    command: start-dev
    environment:
      KC_HOSTNAME: keycloak.sandbox.localhost
  api:
    environment:
      KEYCLOAK_URL: http://keycloak:8080
```

- Los proyectos del stack resuelven `keycloak` por DNS interno.
- El navegador del host llega a `https://keycloak.sandbox.localhost` por el ingress proxy.
- El redirect URI se registra con ese dominio.
- Si Keycloak está fuera del sandbox (host o nube), se permite el dominio y se usa el proxy; no se abre la red del host.

### 9.5 Google OAuth

- El flujo sale por el egress proxy a `accounts.google.com`.
- El redirect vuelve al ingress proxy (`https://<env>.sandbox.localhost/...`).
- El proyecto debe declarar el redirect URI en Google Cloud.
- Si el usuario no quiere MITM, el proxy solo valida SNI/dominio; no inspecciona contenido.
- Los tokens emitidos viven dentro del sandbox y se consideran parte del entorno; no se reutilizan en el host.

### 9.6 Microservicios entre proyectos

| Escenario | Solución |
|---|---|
| Dos proyectos se necesitan | `stack` con ambos; DNS interno |
| Solo uno necesita al otro ocasionalmente | Proxy del host con ruta explícita y allowlist |
| No se necesitan | Entornos separados (default) |
| Se necesita aislar uno no confiable | Entorno `workspace` separado; comunicación solo por proxy |

**Advertencia:** un `stack` es un solo dominio de confianza. Un paquete malicioso en cualquiera de sus proyectos puede leer y atacar a todos los del stack. La UI debe decirlo antes de crearlo.

### 9.7 Puertos y colisiones

- En modo `project`, varios worktrees comparten red. El MVP permite **un stack de servicios activo por entorno** o requiere puertos distintos por workspace.
- Fase 2: namespace de red por workspace dentro del entorno, o un contenedor ligero por workspace activo.
- El ingress muestra qué workspace posee cada puerto y permite detenerlo.

### 9.8 Navegador, emulador y servicios locales

Hay tres políticas distintas que no hay que mezclar:

| Origen | Política | Cómo llega a lo local |
|---|---|---|
| Proceso del sandbox (`bun run dev`, tests, agente) | Egress allowlist | Loopback interno del contenedor |
| Navegador del host (usuario) | Red normal del host | Ingress proxy a puertos publicados |
| Emulador Android (host) | Red normal del host | Ingress proxy / puerto publicado |
| Navegador controlado por el agente (CDP host) | **Bridge** | Evita la allowlist; deshabilitado en no confiables |
| Navegador sandboxed (fase 2) | Egress allowlist | Loopback interno + ingress |

**Regla:** el sandbox no expone todos sus puertos. Solo los que el usuario o el proyecto declaran como “publicar”. Si el navegador del host intenta abrir un puerto no publicado, se muestra “Este servicio no está publicado” con la opción de publicarlo, no un error de red genérico.

**Emulador Android:**

- El APK se construye en el sandbox y queda en el worktree; el host lo instala en el emulador.
- Si la app necesita el backend del sandbox, el backend se publica en un puerto del host y la app apunta a ese host/puerto.
- `10.0.2.2` en el emulador apunta al **host**, no al sandbox; el plan debe documentarlo.
- El emulador no se puede meter en la VM de macOS sin virtualización anidada; por eso es bridge en el MVP.

---

## 10. UX

### 10.1 Ajustes → Sandbox

Sección nueva en Ajustes:

- **Estado del motor:** “No instalado”, “Listo”, “Error”. Botón “Instalar/Reparar” con instrucciones para Colima/Lima/Podman.
- **Activar sandbox:** switch global.
- **Modo por defecto:** `project` (recomendado), `stack`, `workspace`, `off`.
- **Recursos por defecto:** CPU, RAM, PIDs, disco.
- **Ciclo de vida:** timeout de inactividad, runtime máximo, apagar VM al quedar inactiva.
- **Red:** modo (`none`/`allowlist`/`full`), dominios permitidos, política por fase (`install`/`run`/`services`), permitir host/LAN con advertencia.
- **Avisos de red:** cuando un install o servicio pide un dominio no permitido, se muestra “Permitir una vez / Siempre para este entorno / Denegar” con el dominio y el proceso que lo pidió.
- **Caché de paquetes:** tamaño, paquetes, “Precargar desde el host”, “Limpiar”; modo offline usa este caché o un mirror.
- **Entornos existentes:** lista con estado, proyectos, uso de CPU/RAM/disco, “Detener”, “Reiniciar”, “Reconstruir”, “Eliminar”.
- **Uso de disco:** imágenes, volúmenes, cachés; botón “Liberar espacio”.
- **Prueba de humo:** “Probar sandbox” que arranca un contenedor, verifica red y lo apaga.

### 10.2 Crear espacio de trabajo (`⌘N`)

En el diálogo que ya existe (ver captura del árbol de proyectos):

```
[ ] Ejecutar en un entorno aislado
    Entorno:  (•) Proyecto — recomendado
              ( ) Stack compartido: [seleccionar]
              ( ) Solo este workspace (efímero)
              ( ) Sin sandbox
    [Avanzado: recursos, red, imagen]
```

- El valor inicial viene de la política del proyecto.
- Si el motor no está listo, el checkbox se puede marcar pero el botón “Crear” avisa y ofrece ir a Ajustes.
- No se crea ningún sandbox al crear el workspace: se crea/arranca al primer uso.
- Un workspace `ephemeral` se destruye al cerrarlo; los cambios se revisan/mergean antes.
- La opción por defecto para workspaces existentes es **sin sandbox**; activarlo es siempre una decisión explícita.

### 10.3 Proyecto

- Menú del proyecto → “Sandbox del proyecto…”: modo, stack, miembros, recursos, red.
- Si el proyecto está en un stack, badge “Stack: nombre” y lista de proyectos.
- “Sacar del stack” con confirmación.

### 10.4 Workspace

- Badge de escudo en la fila:
  - gris: sin sandbox
  - verde: sandboxed y corriendo
  - amarillo: arrancando
  - rojo: error
  - azul: idle (detenido por inactividad)
- Tooltip con entorno, modo y uso.
- Menú contextual: “Abrir terminal del sandbox”, “Detener”, “Reiniciar”, “Ver logs”, “Reconstruir”, “Ejecutar sin sandbox” (solo si falló y con confirmación).
- Al enviar el primer prompt: “Iniciando entorno aislado…” con progreso; si falla, error accionable.

### 10.5 Advertencias obligatorias

- “Este stack comparte red y archivos entre N proyectos. Un paquete malicioso en uno puede afectar a todos.”
- “El navegador del host no está aislado. Un workspace no confiable no debería usarlo.”
- “El emulador Android corre en el host; no está aislado.”
- “Permitir LAN/host reduce el aislamiento.”

### 10.6 Barra superior: Run & Debug + control del sandbox

La barra superior ya tiene el control de **Run & Debug** (`apps/web/src/panels/RunDebugBar.tsx`): selector de configuración, play, bug, contador de sesiones y stop. Se extiende, sin duplicarlo:

```
[ Auto · All: Gradle + React + Vite + Go  ▾ ]  [▶] [🐞] [● 2] [■]   |   [🛡 Sandbox: encendido ▾]
```

**Control del sandbox:**

- **Apagado:** `[🛡 Sin sandbox]`. Click → “Iniciar sandbox” (arranque manual en frío) o “Configurar sandbox…” si no está habilitado.
- **Encendido:** `[🛡 Sandbox: encendido]`, con color de estado y tooltip: entorno, modo (`project`/`stack`/`workspace`), CPU/RAM y timeout.
- **Arrancando:** spinner y “Iniciando…”; no permite doble click.
- **Idle:** “Sandbox: en espera” (detenido por inactividad); click arranca.
- **Error:** rojo con “Sandbox: error”; click abre detalle/reintentar.
- **Apagar manualmente:** click en encendido → confirmación si hay sesiones de run/debug, terminales o servicios activos:
  “Detener el sandbox terminará N procesos y M terminales. ¿Detener igualmente?”
  Si no hay nada activo, se apaga directo.
- **Encender manualmente:** útil para precargar dependencias o calentar el entorno antes de un prompt.
- **Nunca arranca solo por abrir la app:** solo por uso (prompt, run/debug, terminal, build) o por click manual.
- **Auto-stop:** sigue aplicando; el botón refleja el estado y permite desactivar el auto-stop para ese entorno.

**Run & Debug dentro del sandbox:**

- Si el workspace está sandboxed, `debug.run` y `debug.start` ejecutan el target **dentro del sandbox**; la UI sigue mostrando el mismo panel de Depuración, consola y stop.
- Si no está sandboxed, ejecutan en el host como hoy.
- El contrato del tool no cambia para el agente: sigue siendo `debug_run` / `debug_start`; el host resuelve el runtime según el workspace.
- La respuesta del tool incluye `sandboxId`, `publishedPort` y `url` cuando aplica, para que el agente sepa dónde quedó el servicio.
- El stop de la barra detiene la sesión correcta (host o sandbox); “Detener todo” detiene todas las sesiones del workspace.

**Contrato para el agente (“corre el proyecto en el puerto 3000”):**

- El agente debe usar `debug_run` (o `debug_start`) para procesos largos de proyecto, no `bash`/shell.
- `debug_run` ya existe y está descrito como “Run one or more project targets in ThinkRail's Run & Debug panel so the UI top bar and console reflect the live process”.
- Si no hay configuración, el agente puede crear/editar `debug.json` o usar la configuración auto-detectada; si el puerto no coincide, se ajusta la configuración antes de lanzar.
- El resultado debe aparecer arriba con el proyecto, el puerto y el stop, sin que el usuario tenga que buscar el proceso.
- Los comandos one-shot (`npm install`, `npm test`, `git status`) siguen por terminal normal; el contrato aplica a procesos que quedan corriendo.

**Por qué:**

- Visibilidad: el usuario ve qué está corriendo, en qué puerto y si está en sandbox.
- Control: puede detener el proyecto y el sandbox desde el mismo lugar.
- Performance: apagar el sandbox libera RAM/CPU; encenderlo bajo demanda evita costo permanente.
- Consistencia: el agente y el usuario usan el mismo mecanismo de run/debug.

### 10.7 Solicitudes de permiso de red

Cuando el proxy bloquea un destino no permitido, la UI muestra una solicitud modal o un toast persistente:

- **Título:** “Acceso de red bloqueado”.
- **Cuerpo:** workspace, proceso, destino (`host:puerto`), tipo (`HTTPS`, `TCP`, `servicio del host`) y si el entorno es un stack.
- **Botones:** “Permitir una vez”, “Permitir siempre para este entorno”, “Denegar”.
- **Detalle expandible:** comando/proceso, proyecto, miembros del stack, último acceso permitido.
- **Nunca** se muestra “¿Confías en este paquete?”; la decisión es sobre el destino, no sobre el código.
- Si el usuario deniega, la solicitud no vuelve a aparecer para ese destino hasta que cambie de workspace/sesión; se puede revisar en Ajustes → Sandbox → Red → “Solicitudes y denegaciones”.
- Si el usuario permite siempre, se puede revocar después desde la misma lista.
- Las solicitudes se agrupan por entorno + destino para no interrumpir con diez prompts iguales.
- En modo autónomo o si la ventana no está visible, se deniega por defecto y se reporta al agente; no se auto-permite.

**Servicio del host (más delicado):**

- Se muestra una advertencia distinta: “Este acceso llega a un servicio de tu Mac y reduce el aislamiento. ¿Permitir solo este puerto?”.
- El permiso es por `host:puerto`, no por “localhost” entero.
- La opción recomendada es mover el servicio al stack o publicarlo por el ingress, no abrir el host.

---

## 11. Políticas de seguridad

### 11.1 Hardening del contenedor

```bash
podman run --rm \
  --user 1000:1000 \
  --cap-drop=ALL \
  --security-opt no-new-privileges \
  --security-opt seccomp=default \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=512m \
  --pids-limit=2048 \
  --memory=6g --cpus=4 \
  --network=tr-env-<id> \
  --mount type=bind,src=<worktree>,dst=<worktree> \
  --mount type=bind,src=<git-dir>,dst=<git-dir>,ro \
  <image>
```

- Sin `--privileged`, sin `--device`, sin socket de Docker/Podman.
- Root filesystem read-only; escrituras solo en workspace, `/tmp` y volúmenes declarados.
- Sin `SYS_ADMIN`, `NET_ADMIN`, `SYS_PTRACE`.
- Límites de PIDs para evitar fork bombs.
- Health check y restart policy `no` (el manager decide).

### 11.2 Mounts permitidos

| Mount | Modo | Nota |
|---|---|---|
| Worktree del workspace | RW | Único lugar de trabajo |
| `.git` del repo | RO | Lectura para LSP/status; escritura por broker |
| Volumen de home del sandbox | RW | Toolchains, cachés, configuración interna |
| Caché de paquetes | RW por entorno | Nunca compartida con el host |
| `/tmp` | tmpfs | Efímero |
| Home real | ❌ | Prohibido |
| `~/.thinkrail` | ❌ | Prohibido |
| `~/.ssh`, `~/.aws`, keychain | ❌ | Prohibido |
| Docker/Podman socket | ❌ | Prohibido |
| `/var/run` del host | ❌ | Prohibido |

### 11.3 Rutas y symlinks

- Validar que toda ruta resuelta (incluyendo symlinks) esté dentro del worktree o del home del sandbox.
- En el contenedor, montar el worktree en la **misma ruta absoluta** que en el host para que las rutas de las tools y del LSP coincidan; si no, traducir en la capa de worker.
- Un symlink dentro del worktree hacia `/Users/...` no debe resolver al host porque esa ruta no está montada; aun así, validar.

### 11.4 Red

- `none`: sin red; solo loopback interno.
- `allowlist`: solo dominios y puertos declarados; DNS por proxy.
- `full`: solo con confirmación; no recomendado.
- Bloquear metadata cloud, rangos privados, mDNS, broadcast.
- Limitar conexiones concurrentes y ancho de banda opcional.

### 11.5 Secretos

- Variables de entorno del contenedor del agente: whitelist (`PATH`, `HOME`, `TERM`, `LANG`, `TZ`), nunca `*_TOKEN`, `*_KEY`, `AWS_*`, `GOOGLE_*`; `SSH_AUTH_SOCK` solo existe en el sidecar Git.
- Modelo: proxy con token efímero por sesión; la key real solo en el host.
- Git/GitHub: broker; el sandbox no ve el token.
- Nube: sin metadata, sin credenciales; si el usuario necesita AWS/GCP, se configura un broker explícito.
- Keychain: no montado; si una tool lo necesita, RPC con aprobación.

### 11.6 Git

- `.git` RO dentro.
- `git` de escritura → shim → broker del host.
- Broker valida: workspace conocido, cwd dentro del worktree, rama, remoto, subcomando permitido, sin `--exec-path`, sin `-c` arbitrario, sin hooks.
- Host ejecuta con `-c core.hooksPath=/dev/null`, `-c core.fsmonitor=false`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`.
- `gh` también por broker, con subcomandos allowlisted.
- No se permite `git config --global`, ni instalar hooks, ni escribir `.git/config`.

### 11.7 Extensiones y MCP

- La mitad `server` de las extensiones corre dentro del worker.
- Si una extensión necesita el host (navegador, Android, keychain), declara un **bridge** con nombre, permisos y advertencia.
- MCP servers corren dentro por defecto. Los que necesiten host se clasifican como bridge.
- Una extensión/MCP con bridge puede romper el aislamiento; la UI lo muestra.

### 11.8 Navegador y Android

- Navegador del host: bridge; deshabilitado en workspaces `workspace` no confiables.
- Fase 2: Chromium headless dentro del sandbox con CDP proxy y screenshots; el usuario ve la ventana en la UI.
- Android: fuera del sandbox; no soportado en MVP. Si se usa, advertir que no está aislado.

---

## 12. Ciclo de vida y recursos

### 12.1 Disparadores de arranque

- Primer prompt de un chat del workspace.
- Abrir terminal del sandbox.
- `build`, `test`, `debug` o `run` del workspace.
- Levantar un servicio del stack.
- Acción manual “Iniciar sandbox”.

### 12.2 Parada

- `idleTimeoutMinutes` sin actividad (prompt, terminal, build, servicio).
- `maxRuntimeMinutes` para evitar sesiones eternas.
- Al cerrar la app (configurable: detener todo / dejar corriendo).
- Al eliminar el workspace o el proyecto.
- Crash del worker → estado `error`, sin fallback silencioso.

### 12.3 Recursos

| Perfil | CPU | RAM | PIDs | Disco |
|---|---|---|---|---|
| Ligero | 2 | 2 GB | 512 | 5 GB |
| Estándar | 4 | 6 GB | 2048 | 20 GB |
| Pesado | 8 | 12 GB | 4096 | 50 GB |

- Los límites se aplican con cgroups.
- La UI muestra uso actual y pico.
- Si se excede RAM, el contenedor muere con OOM; se reporta y se puede subir el perfil.
- Disco: cuota por entorno; limpieza de imágenes/volúmenes no usados.

### 12.4 Apagado y disco

- Contenedor detenido: 0 CPU/RAM; conserva capa de escritura y volúmenes.
- Tras N días sin uso: se elimina el contenedor; los volúmenes se conservan o se podan según política.
- “Liberar espacio” muestra imágenes, volúmenes y cachés; nunca borra worktrees.
- La VM se apaga cuando no hay entornos activos y `stopVmWhenIdle` está activo.

### 12.5 Recuperación

- Estado deseado persistido; al arrancar el host se reconcilia.
- Entornos huérfanos (proyecto/workspace eliminado) se detectan y se ofrecen para limpieza.
- Si el motor se actualiza o cambia, se valida compatibilidad y se avisa.

### 12.6 Métricas y monitor de memoria

Sí, el sandbox debe aparecer en el **Monitor de memoria** existente (`apps/web/src/panels/MemoryPane.tsx`, `system.resources`), con las siguientes extensiones:

**Lo que hoy mide el monitor:**

- `ps` del host, procesos con su RSS/CPU.
- Atribuye un proceso a un workspace si su comando contiene el `worktreePath`.
- “Este workspace” filtra por `workspaceId`; “Todos los workspaces” muestra el resto.
- Puntos de control y análisis de fugas.

**Problema:** los procesos dentro del contenedor/VM no aparecen en el `ps` del host, salvo el runtime (`podman`, `qemu`, `lima`). Hay que leerlos por dentro y por cgroup.

**Lo que hay que añadir:**

```ts
interface SandboxUsage {
  environmentId: string;
  workspaceIds: string[];
  state: "stopped" | "starting" | "running" | "idle" | "error";
  cgroup: {
    memoryBytes: number;
    memoryLimitBytes: number;
    cpuPercent: number;
    pids: number;
    blockReadBytes: number;
    blockWriteBytes: number;
    networkRxBytes: number;
    networkTxBytes: number;
  };
  /** Overhead de la VM/contenedor, separado del uso de los proyectos. */
  runtimeOverheadBytes: number;
  processes: Array<{
    pid: number;
    name: string;
    workspaceId?: string;
    kind: "agent" | "terminal" | "dev-server" | "lsp" | "mcp" | "android" | "other";
    rssBytes: number;
    cpuPercent: number;
  }>;
}
```

- `system.resources` devuelve también `sandboxes: SandboxUsage[]`.
- `system.resources.checkpoint` guarda el snapshot con sandboxes.
- `system.resources.analyze` analiza fugas por entorno y por workspace.
- El topbar puede mostrar `RAM del sandbox` en el tooltip del botón de sandbox.

**UI:**

- “Este workspace” incluye:
  - Procesos del host que pertenecen al workspace.
  - Procesos del sandbox atribuidos a ese workspace (por cwd).
  - La fila “Sandbox” con el uso del cgroup del entorno.
- “Todos los workspaces” incluye todos los entornos y el overhead de la VM.
- Nueva columna/grupo “Sandbox” en la tabla de procesos.
- El gráfico “Memoria en el tiempo” tiene una serie “Sandbox” separada de “Host”; el total no duplica.
- Si el workspace está apagado, muestra “Sandbox detenido, 0 MB”.
- Si hay varios worktrees en un entorno `project`, el cgroup es del entorno; la atribución por workspace es por proceso/cwd. Se muestra una nota: “El cgroup es compartido por N workspaces”.
- El monitor nunca muestra comandos con secretos: se reutiliza `redactCommand`.

**Métricas del host vs del sandbox:**

| Métrica | Fuente | Nota |
|---|---|---|
| RAM del entorno | cgroup `memory.current` / `podman stats` | Autoritativa |
| Límite | cgroup `memory.max` | Perfil |
| CPU | cgroup `cpu.stat` | Porcentaje |
| PIDs | cgroup `pids.current` | Fork bombs |
| Disco | `podman system df` + volumen | Imagen, capa, volúmenes |
| Red | `podman stats` / cgroup net | In/out |
| Procesos internos | worker RPC / `podman exec ps` | Bajo demanda |
| Overhead VM | `limactl`/`qemu` proceso host | Solo macOS; compartido |

**Reglas:**

- Muestreo cada 2–5 s; cache de 1 s; nunca bloquear el event loop.
- No ejecutar `podman exec ps` en cada refresco; usar el worker para el listado de procesos y cgroup para totales.
- Evitar doble conteo: el total del entorno es cgroup, no la suma de RSS internos.
- El overhead de la VM se muestra aparte y no se atribuye a un workspace.
- Retención de historial y checkpoints configurable; los checkpoints incluyen sandboxes.

**Aceptación:**

- [ ] “Este workspace” muestra el sandbox y sus procesos.
- [ ] “Todos los workspaces” suma sandboxes + host sin duplicar.
- [ ] Apagado muestra 0 MB y no aparece en el gráfico como consumo activo.
- [ ] Un checkpoint captura el uso del sandbox.
- [ ] “Analizar” detecta crecimiento del sandbox.
- [ ] El overhead de la VM se muestra separado.

---

## 13. Git, secretos y modelo en detalle

### 13.1 Por qué no montar `.git` en RW

Un worktree tiene un archivo `.git` que apunta a `<repo>/.git/worktrees/<name>`. Si el sandbox monta el `.git` real en RW, puede:

- Escribir hooks (`hooks/post-checkout`, `pre-commit`) que el host ejecute después.
- Cambiar `core.sshCommand`, `core.fsmonitor`, `filter.*`, `diff.external`, `credential.helper`.
- Alterar `config` del repo y afectar operaciones del host.
- Escribir objetos o refs maliciosos.

Eso convierte el sandbox en una puerta de persistencia/escape. Por eso:

1. `.git` RO dentro.
2. `git` de escritura por broker.
3. Host con configuración saneada y hooks deshabilitados.

### 13.2 Broker de Git

Interfaz propuesta:

```ts
interface GitBrokerRequest {
  workspaceId: string;
  cwd: string;
  argv: string[];        // ya validado
  stdin?: string;
  env?: Record<string, string>; // whitelist
}
```

Reglas:

- `cwd` debe ser un workspace conocido y resolver dentro de su worktree.
- Subcomandos permitidos: `status`, `diff`, `log`, `show`, `add`, `commit`, `checkout`, `switch`, `branch`, `merge`, `rebase`, `push`, `pull`, `fetch`, `stash`, `rev-parse`, `ls-files`.
- Prohibidos: `config`, `hook`, `filter-branch`, `filter-repo`, `submodule` que escriba hooks, `--exec-path`, `-c` arbitrario, `alias`.
- `push` valida remoto y rama; no force push sin confirmación.
- `gh` allowlist: `pr`, `issue`, `repo view`, `auth status`; nunca `auth token`.

### 13.3 Proxy de modelo

```mermaid
sequenceDiagram
  participant W as Worker (sandbox)
  participant P as Model proxy (host)
  participant M as Proveedor
  W->>P: request + token efímero
  P->>P: valida sesión/workspace
  P->>M: request con API key real
  M-->>P: stream
  P-->>W: stream
```

- El worker recibe `baseUrl` del proxy y un token de sesión.
- El proxy inyecta la key del proveedor.
- Límites de tokens/coste por sesión.
- Logs sin contenido sensible (solo modelo, tokens, latencia).
- Si el proxy no está disponible, el chat falla con error claro; no se cae a key local.

### 13.4 Variables de entorno

Whitelist inicial:

```
PATH, HOME, USER, SHELL, TERM, LANG, LC_ALL, TZ, TMPDIR,
HTTP_PROXY, HTTPS_PROXY, NO_PROXY
```

Todo lo demás se elimina. Las tools que necesiten una variable la piden al broker o al usuario.

### 13.5 Contrato de ejecución de proyectos

El agente ya tiene tools para esto; no hay que inventar un shell paralelo:

- `debug_run` — corre uno o más targets en el panel **Run & Debug**; la barra superior y la consola reflejan el proceso.
- `debug_start` — igual, pero en modo debug.
- `debug_stop` — detiene una sesión o todas.
- `debug_restart` — reinicia.
- `debug_state` — consulta qué está corriendo.

Reglas:

1. Para procesos que quedan vivos (dev server, API, worker, stack), el agente **debe** usar `debug_run`/`debug_start`, no `bash`/shell.
2. El host resuelve el runtime: workspace sandboxed → ejecuta dentro del sandbox; workspace normal → host.
3. La respuesta incluye `runtime: "host" | "sandbox"`, `sandboxId?`, `publishedPort?`, `url?`.
4. El stop de la barra superior detiene la sesión correspondiente; “Detener todo” detiene todas.
5. Si el agente necesita un puerto distinto, ajusta la configuración (`debug.json` o auto-detectada) antes de lanzar; no abre un puerto arbitrario por shell.
6. Si la tool no está disponible (host viejo), se avisa y se permite el fallback por terminal, marcado como “no visible en Run & Debug”.

Esto da al usuario lo que pide: **ver arriba qué proyecto corre, en qué puerto, en qué runtime y poder detenerlo**, sin buscar procesos a mano.

### 13.6 Worktrees dentro del sandbox

**Sí, un worktree puede trabajar “sin pedos” en el caso normal**, con estas condiciones:

- El worktree se monta en la **misma ruta absoluta** que en el host.
- El `.git` del repo se monta **RO**; las lecturas (`status`, `diff`, `log`) funcionan.
- Las escrituras de Git (`commit`, `checkout`, `push`) pasan por el **broker**; el shim está en el `PATH`.
- `GIT_OPTIONAL_LOCKS=0` para que `status`/LSP no intenten refrescar el índice y fallen por RO.
- Los hooks no se ejecutan desde el sandbox; el broker los desactiva en el host.

**Varios worktrees en un solo sandbox de proyecto:**

- Sí. El modo `project` está pensado para eso: todos los worktrees del mismo repo comparten el entorno.
- Cada worktree conserva su carpeta, su rama y su `node_modules` (si se instala por worktree).
- Comparten red, procesos, caché de paquetes y el cgroup del entorno.
- **Puertos:** dos dev servers no pueden usar el mismo puerto. El MVP permite un stack de servicios activo por entorno o exige puertos distintos por workspace; fase 2 añade namespace de red por workspace.
- **Métricas:** el cgroup es del entorno; la atribución por workspace es por proceso/cwd. El monitor lo indica.
- **Aislamiento:** un worktree puede leer los archivos de otro worktree del mismo proyecto (mismo dominio de confianza). Eso es aceptable porque es el mismo repo; si no lo es, usa modo `workspace` o un entorno separado.
- **Varios proyectos en un mismo entorno:** solo con modo `stack`, y con la advertencia de que comparten confianza. Un `project` no mezcla proyectos distintos.

**Limitaciones que hay que documentar:**

- Herramientas que escriben `.git` directamente (hooks, `git config`, algunos `pre-commit`) fallan; se debe usar el broker.
- Submódulos, Git LFS y filtros que ejecutan binarios pueden necesitar soporte explícito.
- File watchers sobre `node_modules` o el worktree funcionan, pero el I/O de virtiofs puede ser más lento; usar volumen de caché si hace falta.
- El worktree no puede hacer `git worktree add/remove` dentro del sandbox; esas operaciones son del host.
- Un worktree con `.git` corrupto o con un `gitdir` fuera del repo se rechaza al montar.

---

## 14. Componentes: dónde corre cada cosa

| Componente | Ubicación | Fase | Nota |
|---|---|---|---|
| UI / Electron | Host | — | No cambia |
| Metadata de proyectos | Host | — | Fuente de verdad |
| Run & Debug bar | Host UI | — | `RunDebugBar` existente |
| Sandbox control (topbar) | Host UI | 5 | Botón encender/apagar |
| Run targets | Host o sandbox | 2 | Según el workspace |
| Sandbox Manager | Host | 1 | CLI Podman/Docker |
| `pi` runtime | Sandbox | 2 | Worker |
| File tools | Sandbox | 2 | Validación de rutas |
| Terminal | Sandbox | 3 | PTY |
| LSP | Sandbox | 3 | Toolchains |
| Debugger | Sandbox | 3 | DAP |
| MCP | Sandbox | 3 | Default; bridges |
| Extensiones server | Sandbox | 3 | RPC de host services |
| Git escritura | Host broker | 4 | Shim dentro |
| Modelo | Host proxy | 4 | Key fuera |
| Ingress | Host | 4 | Proxy |
| Egreso | Host/sidecar | 4 | Allowlist |
| Navegador | Host | MVP | Bridge; fase 2 sandboxed |
| Android | Host | — | No soportado |
| Keychain/clipboard | Host | 5 | RPC con permiso |

---

## 15. Fases y pasos

> Estimación gruesa para una persona senior: **MVP 10–14 semanas**, completo **5–7 meses**. No es un compromiso; depende de cuánto se reuse el código actual.

### Fase 0 — Decisiones y diseño (1–2 semanas)

- [ ] Aprobar este plan y las decisiones D1–D11.
- [ ] Escribir ADR/SPEC de `SandboxEnvironment`, `SandboxPolicy` y `WorkspaceRuntime`.
- [ ] Mockups de Ajustes, diálogo de creación y badges.
- [ ] Spike técnico: Colima/Lima + Podman en macOS; arranque, mounts, red, límites.
- [ ] Medir coste de VM y contenedor en Apple Silicon.
- [ ] Decidir Git broker vs montaje saneado (recomendado: broker).
- [ ] Decidir navegador MVP (bridge) y fase 2.
- [ ] Definir allowlist inicial y política de logs.

**Salida:** ADR aprobado, spike funcionando, riesgos claros.

### Fase 1 — Sandbox Manager y ciclo de vida (2–3 semanas)

- [ ] Contratos en `packages/contracts`: settings, environments, estados, eventos.
- [ ] `SandboxManager` en `packages/server`: crear/start/stop/rebuild/remove, health, logs, uso.
- [ ] Adaptador `PodmanEngine` (y `DockerEngine` si es barato).
- [ ] Detección de motor y instalación guiada.
- [ ] Persistencia `sandbox.json` + reconciliación al arrancar.
- [ ] Lazy start, idle stop, max runtime, límites.
- [ ] Lectura de cgroup/`podman stats`: RAM, CPU, PIDs, disco y red.
- [ ] Pruebas unitarias con engine falso e integración con Podman.

**Salida:** se puede crear un entorno vacío, arrancarlo, ver estado y apagarlo.

### Fase 2 — Worker del agente (4–6 semanas)

- [ ] Definir `WorkspaceRuntime` (in-process actual vs sandbox worker).
- [ ] Worker: proceso Bun dentro del contenedor; handshake, health, shutdown.
- [ ] IPC host↔worker (Unix socket/VSOCK/HTTP loopback interno) con autenticación.
- [ ] Mover `createAgentSession`, tools, sesiones y streaming de eventos.
- [ ] Persistencia de sesiones dentro del volumen del sandbox.
- [ ] Listado de procesos internos por workspace para el monitor.
- [ ] Proxy de modelo y token efímero.
- [ ] Permisos y errores a través del stream.
- [ ] Pruebas: prompt, tool de archivo, cancelación, reconexión, crash.

**Salida:** un chat sandboxed edita archivos y responde sin que `pi` corra en el host.

### Fase 3 — Terminal, LSP, debugger, MCP y extensiones (3–4 semanas)

- [ ] PTY dentro del contenedor; streaming al panel Terminal.
- [x] LSP dentro; detección de toolchains; puertos internos.
- [x] Debugger/DAP dentro; `run`/`debug` del workspace.
- [ ] `debug_run` / `debug_start` enrutan al runtime correcto (host o sandbox) y publican estado en la barra superior.
- [ ] MCP servers dentro; clasificación host-bridge.
- [ ] Extensiones server dentro; RPC mínimo para host services.
- [ ] Pruebas de terminal, LSP, debug y MCP.

**Salida:** el flujo diario funciona completo dentro del sandbox.

### Fase 4 — Git, red y secretos (3–4 semanas)

- [ ] `.git` RO + `git` shim.
- [ ] Broker de Git/GitHub con allowlist de subcomandos.
- [ ] Host Git saneado (hooks, config, env).
- [ ] Ingress proxy y publicación de puertos; el navegador del host abre dev servers del sandbox.
- [ ] Aviso “publicar este puerto” para servicios no expuestos.
- [ ] Egress proxy y allowlist; bloqueo de privados/metadata.
- [ ] Fases de red (`install` / `run` / `services`) y cambio automático.
- [ ] Caché de paquetes y modo `--offline` con mirror local.
- [ ] Diálogo de aprobación de dominio (una vez / siempre / denegar).
- [ ] DNS interno y service discovery.
- [ ] Pruebas de push, pull, commit, hooks, red, install y offline.

**Salida:** Git y red funcionan sin secretos dentro del sandbox.

### Fase 5 — UX y configuración (2–3 semanas)

- [ ] Ajustes → Sandbox con estado, recursos, red, entornos, disco.
- [ ] Diálogo “Crear espacio de trabajo” con checkbox y selector.
- [ ] Política por proyecto y stack.
- [ ] Botón de sandbox en la barra superior: encender/apagar, estado, confirmación con procesos activos.
- [ ] Integración con `RunDebugBar`: proyectos corriendo en host o sandbox, con stop.
- [ ] Monitor de memoria: `sandboxes`, filtros, gráfico, checkpoints y análisis.
- [ ] Badges y menú contextual del workspace.
- [ ] Errores accionables y fail-closed.
- [ ] Uso de recursos en vivo.
- [ ] i18n (es/en), textos y documentación.

**Salida:** el usuario puede configurar y operar todo sin tocar CLI.

### Fase 6 — Hardening, pruebas y rollout (3–4 semanas)

- [ ] Suite de seguridad (ver §17).
- [ ] E2E: crear workspace, chat, terminal, test, dev server, stop/start.
- [ ] Pruebas de rendimiento y fugas de recursos.
- [ ] Caos: matar contenedor, cortar red, llenar disco.
- [ ] Logs/telemetría con privacidad.
- [ ] Feature flag y migración.
- [ ] Documentación de usuario y specs.
- [ ] Revisión de seguridad externa si es posible.

**Salida:** MVP listo para dogfooding.

### Fase 7 — Opcionales (post-MVP)

- [ ] Stacks multi-proyecto con Compose.
- [ ] Navegador headless sandboxed + CDP proxy.
- [ ] gVisor en Linux; microVM.
- [ ] Windows/WSL2 completo.
- [ ] Aislamiento de red por workspace dentro del proyecto.
- [ ] Sandbox remoto efímero.

---

## 16. Criterios de aceptación

### 16.1 Funcionales

- [ ] Activar sandbox global y por proyecto.
- [ ] Crear workspace sandboxed desde `⌘N`.
- [ ] Editar archivos, abrir terminal, `npm install`, `npm test`, `npm run dev`.
- [ ] `npm install` / `bun install` funciona sin configuración extra con la allowlist por defecto.
- [ ] Un dominio no permitido devuelve `403` y muestra un aviso para permitirlo, sin fallar en silencio.
- [ ] “Permitir una vez” funciona para la sesión; “Permitir siempre” persiste en el entorno; “Denegar” bloquea y reporta al agente.
- [ ] La solicitud se deduplica y no genera prompt storms.
- [ ] Keycloak en la nube se permite por dominio; Keycloak en el host pide un host bridge separado.
- [ ] En modo `none` con caché/mirror local, `npm ci --offline` funciona.
- [ ] La fase `run` en `none` bloquea las conexiones de tests/builds.
- [ ] Ver el dev server en el navegador embebido vía proxy.
- [ ] El botón de sandbox de la barra superior muestra encendido/apagado y permite encenderlo y apagarlo manualmente.
- [ ] Apagar el sandbox con procesos activos pide confirmación y detiene las sesiones del workspace.
- [ ] `debug_run` / `debug_start` desde el agente arrancan el proyecto dentro del sandbox y se ve en la barra superior con su stop.
- [ ] Si el workspace no tiene sandbox, el mismo flujo arranca en el host.
- [ ] Un puerto no publicado muestra “publicar servicio”, no un error genérico.
- [ ] El emulador Android puede consumir un backend del sandbox por el puerto publicado.
- [ ] Varios worktrees del mismo proyecto comparten el sandbox de proyecto y funcionan en paralelo (con puertos distintos o un stack activo).
- [ ] El Monitor de memoria muestra el sandbox en “Este workspace” y “Todos los workspaces”.
- [ ] `git status`, `diff`, `commit`, `push` funcionan.
- [ ] Detener/reiniciar conserva el worktree y el home del sandbox.
- [ ] Eliminar workspace elimina su entorno si corresponde.
- [ ] Un workspace sin sandbox sigue funcionando igual que hoy.
- [ ] Con el sandbox desactivado no se crea ningún contenedor, VM ni proceso del motor.

### 16.2 Seguridad

- [ ] `ls ~/.ssh` dentro del sandbox → no existe.
- [ ] `cat /Users/<user>/.thinkrail/config.json` → no existe.
- [ ] `curl http://127.0.0.1:<puerto-host>` → bloqueado.
- [ ] `curl http://169.254.169.254` → bloqueado.
- [ ] `curl https://registry.npmjs.org` → permitido.
- [ ] `curl https://example.com` → denegado con allowlist.
- [ ] `npm install` de un paquete fixture → funciona y queda en caché.
- [ ] `postinstall` que intenta `curl https://example.com` → falla con `403`.
- [ ] En fase `run` con `none`, un test que intenta conectarse a Internet → falla.
- [ ] Con `none` y caché precargado, `npm ci --offline` → funciona.
- [ ] `id` → usuario no root.
- [ ] `capsh --print` → sin capabilities.
- [ ] `mount` → solo workspace, `.git` RO, volúmenes declarados.
- [ ] `/var/run/docker.sock` → no existe.
- [ ] Symlink a ruta del host → no resuelve.
- [ ] `git config --global` → denegado por el broker.
- [ ] Hook escrito desde el sandbox → no se ejecuta en el host.
- [ ] API key del modelo no aparece en `env`, `/proc/*/environ` ni archivos.
- [ ] Token de GitHub no aparece dentro del sandbox.

### 16.3 Rendimiento y recursos

- [ ] Arranque en caliente < 3 s; en frío < 20 s (Apple Silicon, referencia).
- [ ] Detenido: 0% CPU, 0 MB RAM del contenedor.
- [ ] Límites de CPU/RAM/PIDs se aplican y se reportan.
- [ ] Overhead de I/O aceptable para `node_modules` (medir; si es malo, usar volumen de caché).
- [ ] Sin fugas tras 20 ciclos start/stop.
- [ ] La RAM del sandbox en el monitor coincide con `podman stats`/cgroup (±5%).
- [ ] El total de “Todos los workspaces” no duplica cgroup + procesos internos.
- [ ] El overhead de la VM se muestra separado.
- [ ] Un checkpoint y un análisis incluyen el sandbox.
- [ ] El monitor sigue funcionando con el sandbox apagado (0 MB).

### 16.4 UX

- [ ] Estado visible en todo momento.
- [ ] Nunca fallback silencioso.
- [ ] Errores con causa y acción.
- [ ] Advertencias de stack/bridges.
- [ ] La barra superior muestra sandbox y run/debug sin saturar; estados claros.
- [ ] El agente no arranca un dev server por shell si existe `debug_run`; el usuario lo ve y lo puede detener.
- [ ] La app sigue usable si el sandbox está apagado.

---

## 17. Pruebas

### 17.1 Unitarias

- `SandboxManager`: estados, timeouts, reconciliación, límites, errores.
- `SandboxPolicy`: resolución global → proyecto → workspace.
- `NetworkPolicy`: allowlist, bloqueo de privados, DNS.
- `GitBroker`: validación de argv/cwd/remoto, hooks.
- `ModelProxy`: auth, streaming, límites, errores.
- `PathGuard`: symlinks, `..`, rutas absolutas.

### 17.2 Integración

- Podman real en CI Linux (y macOS si hay runner).
- Contenedor con imagen de prueba: usuario, mounts, red.
- Start/stop/rebuild; volúmenes; health.
- Terminal PTY; LSP; MCP de prueba.
- Git broker contra un repo fixture.
- Proxy de modelo con proveedor falso.
- Instalación real de un paquete fixture desde un registry permitido.
- `postinstall` malicioso contra dominio no permitido → bloqueado y logueado.
- `npm ci --offline` contra un caché precargado.
- Cambio de política por fase: install → run → services.
- Solicitud de permiso: bloqueo, evento, resolución `once`/`always`/`deny`, reintento.
- Deduplicación de solicitudes por entorno + destino.
- Servicio del host: puerto exacto, advertencia y bloqueo del resto.
- Keycloak en stack (DNS interno), en nube (dominio) y en host (host bridge).
- Cgroup: RAM/CPU/PIDs/límites contra `podman stats`.
- Monitor: snapshot con `sandboxes`, filtro por workspace y checkpoint.
- Dos worktrees del mismo proyecto en un entorno: procesos atribuidos por cwd y puertos distintos.

### 17.3 E2E

- Crear workspace sandboxed y chatear.
- Editar archivo y verlo en el worktree.
- `npm install` + `npm test` dentro.
- Dev server + navegador embebido por proxy.
- Pedir al agente “corre el proyecto en el puerto 3000” y verificar que usa `debug_run`, aparece en la barra superior y se puede detener.
- Simular Keycloak: primer intento bloqueado, aparece la solicitud, “Permitir siempre”, reintento exitoso.
- Denegar un dominio y verificar que el agente recibe el error y no reintenta en bucle.
- Abrir el Monitor de memoria con un sandbox activo y ver “Este workspace” + “Todos”.
- Capturar un checkpoint con sandbox y verlo en el historial.
- Crear dos worktrees del mismo proyecto, correr ambos en el mismo sandbox y verificar atribución y puertos.
- Encender/apagar el sandbox desde la barra superior; confirmar el apagado con procesos activos.
- Detener sandbox y verificar que el chat no arranca sin él (fail-closed).
- Reiniciar app y reconciliar.
- Stack de dos proyectos con DNS interno (fase 7).

### 17.4 Seguridad

- Suite de escape descrita en §16.2.
- Fuzzing de rutas y argv del broker.
- Prueba de hook malicioso.
- Prueba de exfiltración a dominio no permitido.
- Prueba de metadata cloud.
- Prueba de `--privileged`/socket ausente.
- Prueba de límites (fork bomb, RAM, disco).

### 17.5 Rendimiento

- Benchmark de arranque, I/O, `npm install`, build.
- Comparación host vs sandbox.
- Medición de RAM/CPU en idle y running.
- Prueba de 20 ciclos para fugas.

---

## 18. Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Sandbox incompleto (algo queda fuera) | Falso sentido de seguridad | Mover runtime completo; test de bypass |
| Escape por `.git`/hooks | Persistencia en host | `.git` RO + broker + hooks off |
| Navegador/Android bridge | Escape | Deshabilitado por defecto; advertencia |
| Navegador host controlado por CDP evita la allowlist | Exfiltración | Bridge explícito; no usar en no confiables; fase 2 sandboxed |
| Emulador Android no alcanza el sandbox | Fricción | Publicar puerto y documentar `10.0.2.2` |
| Prompt fatigue por permisos de red | El usuario permite todo por fastidio | Deduplicar, destinos exactos, cachear decisión, revisar en Ajustes |
| Permiso de dominio demasiado amplio | Exfiltración | Host+puerto, sin wildcards por defecto, advertencia en stack |
| Keycloak con TLS self-signed | Fallo aunque se permita el dominio | CA del stack o documentar confianza |
| Doble conteo de memoria sandbox | Métricas engañosas | cgroup autoritativo; procesos internos solo atribución |
| Overhead de VM atribuido al proyecto | Confusión | Mostrar “runtime/VM” separado |
| Varios worktrees comparten puertos | Choques | Un stack activo por entorno o puertos distintos; fase 2 namespaces |
| Apagar sandbox mata procesos activos | Pérdida de trabajo | Confirmación con lista de sesiones/terminales |
| Agente usa shell en vez de `debug_run` | Proceso invisible | Guía de tools; prueba E2E; detección |
| Red abierta | Exfiltración | Allowlist, proxy, bloqueo de privados |
| Secretos dentro | Robo | Proxy/broker; whitelist de env |
| VM/contenedor lento | Mala UX | Lazy, warm pool, perfiles, medición |
| `node_modules` lento en virtiofs | Builds lentos | Volumen de caché, image con deps, medir |
| Imágenes grandes | Disco | Imagen base mínima; prune; cuota |
| Toolchains incompletos | Fricción | Imagen por stack; instalar dentro |
| Extensiones incompatibles | Regresión | RPC; flag; fallback explícito |
| Windows/WSL2 | Soporte parcial | Fase posterior; no prometer |
|Android dentro | Imposible en macOS VM | Host bridge/no soportado |
| Kernel exploit | Escape | gVisor/microVM en fase posterior |
| Prompt injection | Comandos maliciosos | Sandbox + red + secretos; no elimina |
| Paquete envenena artefactos | Ejecución en host | Ejecutar todo dentro; reinstalar fuera |

---

## 19. Decisiones abiertas

1. **Git:** ¿broker completo o `.git` RO + shim parcial? Recomendado broker.
2. **Navegador:** ¿bridge en MVP y headless en fase 2? Recomendado sí.
3. **Stack:** ¿Compose nativo o servicios manuales? MVP manual; Compose después.
4. **Puertos en modo project:** ¿un stack activo por entorno o namespace por workspace? MVP un stack; fase 2 namespace.
5. **Imagen:** ¿una imagen base + instalar toolchains o imágenes por stack? MVP base + instalar; después imágenes.
6. **Windows:** ¿WSL2 en fase 1 o posterior? Posterior.
7. **gVisor/microVM:** ¿cuándo? Solo si el threat model lo exige.
8. **Sandbox remoto:** fuera de alcance inicial.
9. **Telemetría:** qué se mide sin contenido sensible.
10. **Cifrado de volúmenes:** opcional; evaluar coste.

---

## 20. Anexos

### A. Ejemplo de configuración global

```json
{
  "sandbox": {
    "enabled": true,
    "engine": "podman",
    "defaultMode": "project",
    "idleTimeoutMinutes": 10,
    "maxRuntimeMinutes": 480,
    "maxEnvironments": 4,
    "diskQuotaGb": 40,
    "defaultResources": {
      "cpus": 4,
      "memoryMb": 6144,
      "pids": 2048,
      "diskMb": 20480
    },
    "network": {
      "mode": "allowlist",
      "allow": [
        "registry.npmjs.org",
        "github.com",
        "api.github.com",
        "accounts.google.com",
        "oauth2.googleapis.com"
      ],
      "allowHost": false,
      "allowLan": false
    },
    "stopVmWhenIdle": true
  }
}
```

### B. Ejemplo de entorno

```json
{
  "version": 1,
  "environments": [
    {
      "id": "env_01",
      "name": "evolution-api",
      "mode": "project",
      "projectIds": ["proj_evolution"],
      "workspaceIds": ["ws_1", "ws_2"],
      "image": "thinkrail/sandbox-base:2",
      "state": "running",
      "resources": { "cpus": 4, "memoryMb": 6144, "pids": 2048, "diskMb": 20480 },
      "network": { "mode": "allowlist", "allow": ["registry.npmjs.org"], "allowHost": false, "allowLan": false },
      "createdAt": 1790000000000,
      "lastUsedAt": 1790000000000
    }
  ],
  "projectPolicies": {
    "proj_evolution": { "mode": "project" }
  },
  "workspaceOverrides": {
    "ws_untrusted": { "mode": "workspace", "ephemeral": true }
  }
}
```

### C. Comandos de referencia

```bash
# macOS: VM y motor
colima start --cpu 4 --memory 8 --disk 40
podman info

# Construir imagen base
podman build -t thinkrail/sandbox-base:2 -f sandbox/Dockerfile .

# Arrancar entorno (ejemplo simplificado)
podman run -d --name tr-env_01 \
  --user 1000:1000 \
  --cap-drop=ALL \
  --security-opt no-new-privileges \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=512m \
  --pids-limit=2048 \
  --memory=6g --cpus=4 \
  --network=tr-net-env_01 \
  -v /Users/me/project:/Users/me/project:rw \
  -v /Users/me/project/.git:/Users/me/project/.git:ro \
  thinkrail/sandbox-base:2

# Estado
podman ps --filter name=tr-env_
podman stats --no-stream
```

### D. Allowlist inicial sugerida

```
registry.npmjs.org
registry.yarnpkg.com
github.com
api.github.com
codeload.github.com
objects.githubusercontent.com
pypi.org
files.pythonhosted.org
proxy.golang.org
sum.golang.org
crates.io
static.crates.io
accounts.google.com
oauth2.googleapis.com
www.googleapis.com
```

### E. Glosario

- **Sandbox:** entorno de ejecución aislado.
- **Entorno:** instancia concreta de sandbox (contenedor/VM).
- **Stack:** entorno que agrupa varios proyectos.
- **Bridge:** servicio del host expuesto o controlado desde el sandbox.
- **Broker:** intermediario que ejecuta una operación privilegiada en el host (Git, modelo).
- **Ingress:** tráfico del navegador host hacia el sandbox.
- **Egress:** tráfico del sandbox hacia Internet.
- **Fail-closed:** si no se puede aplicar la política, se niega la ejecución.

### F. Referencias internas

- `architecture.md` — Decisiones de workspaces y host.
- `packages/server/src/workspaces/SPEC.md` — Worktrees y ciclo de vida.
- `packages/server/src/agent/SPEC.md` — Runtime de `pi` y sesiones.
- `packages/server/src/terminal/SPEC.md` — PTY y cwd.
- `apps/web/src/panels/SPEC.md` — UX de proyectos/workspaces.
- `apps/desktop/SPEC.md` — Packaging y lifecycle.
- `thinkrail-extensions/SPEC.md` — Extensiones y confianza.
