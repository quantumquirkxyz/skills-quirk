# Especificación Unificada del Protocolo QSLP (Quirk Skills Lifecycle Protocol)

**Repositorio:** /home/quantumquirkxyz/skills-quirk  
**Estado:** Diseño (sin modificaciones de archivos aún)  
**Versión de esquema objetivo:** `1.0`  
**Idioma del documento:** español

Este documento es la entrada para las ondas de implementación. Resuelve TODAS las contradicciones entre los tres documentos de protocolo existentes, los 29 schemas y `scripts/qslp-autopilot.mjs`. No modifica ningún archivo.

---

## 0. Resumen de contradicciones resueltas

| Área | Doc 1 (qslp-autopilot-protocol.md) | Doc 2 (skill-lifecycle-protocol.md) | Doc 3 (qslp-autopilot/SKILL.md) | Decisión unificada |
|---|---|---|---|---|
| Perspectivas | 9 (sin accesibilidad, operatividad, test/eval) | 8 (sin accesibilidad, operatividad, test/eval) | 12 (incluye accesibilidad, operatividad, test/eval) | **12** de SKILL.md |
| Estados | 19 (`COMPLETED`) | 18 (`COMPLETE`, +RETIRED, +ABANDONED) | 19 (`COMPLETED`) | **21 estados**, `COMPLETED` + `ROLLED_BACK` resumible, `BLOCKED` no terminal |
| Decisiones de skill | NO_CHANGE/DEFERRED/BLOCKED | Adopt/Adapt/Defer/Reject/Monitor | adopt/improve/defer/reject/investigate/no-change/blocked | **7**: adopt, improve, defer, reject, investigate, no-change, blocked |
| Versión schema | `"1"` | `"1"` | `"1.0"` | **`"1.0"`** |
| artifactTypes prefijo | 6 con `qslp-` en envelope, sin prefijo en schemas | — | — | **Quitar `qslp-` del envelope** (ver B.1) |
| Herencia envelope | 4 schemas no heredan (composition, routing, loop-verdict, invocation-handoff) | — | — | **Los 4 heredan el envelope común** (ver B.2) |
| fixedPoint.inputs | Siempre `[]` en script | — | — | **Poblado con hashes de inputs** (ver C) |
| Perspectivas en código | Declaradas, no usadas | — | — | **Activas en revisión** (ver C) |

---

## A. Especificación del documento normativo unificado

A. Reemplaza `docs/reference/agents/qslp-autopilot-protocol.md` y `docs/reference/agents/skill-lifecycle-protocol.md` por un único documento canónico: `docs/reference/agents/qslp-unified-protocol.md`.

### A.1 Una sola lista de perspectivas (12)

Cada campaña evalúa cada skill con todas las perspectivas aplicables. `NOT_APPLICABLE` requiere rationale + firmante.

1. technical/contract
2. security/authority
3. agentic routing
4. compatibility/integration
5. documentation/UX
6. performance/cost/reliability
7. maintainability/evolution
8. community/adoption
9. integrity/generated-view
10. accessibility
11. operational/release
12. test/evaluation quality

Fuente: SKILL.md (líneas de la cláusula Wave 1 y tabla de perspectives). Se eliminan las listas de 8 y 9 de los docs 1 y 2.

### A.2 Una sola máquina de estados de campaña

Estados canónicos (21):

`INTAKE`, `INVENTORYING`, `REVIEWING`, `RESEARCHING`, `PRIORITIZING`, `ISSUE_SLICING`, `DEPENDENCY_WAVES`, `IMPLEMENTING`, `VALIDATING`, `VERSIONING`, `RELEASE_READY`, `PUBLISHING`, `POST_RELEASE_VERIFYING`, `COMPLETED`, `BLOCKED`, `VALIDATION_FAILED`, `OUTCOME_UNKNOWN`, `STALE`, `ABORTED`, `ROLLED_BACK`, `CAPABILITY_ROUTING`.

Reglas de terminalidad:
- Terminales: `COMPLETED`, `VALIDATION_FAILED`, `OUTCOME_UNKNOWN`, `STALE`, `ABORTED`, `ROLLED_BACK`.
- `BLOCKED` es **resumable**, no terminal. Reanuda solo tras resolver el bloqueador, revalidar el fixed point y enlazar un nuevo intento.
- `COMPLETED` (unifica `COMPLETED` de doc1/3 con `COMPLETE` de doc2).
- `ROLLED_BACK` puede abrir un nuevo `INTAKE`; nunca reescribe historial.

Transiciones (matriz unificada):

```
INTAKE -> INVENTORYING -> REVIEWING -> RESEARCHING -> PRIORITIZING
       -> ISSUE_SLICING -> DEPENDENCY_WAVES -> IMPLEMENTING -> VALIDATING
       -> VERSIONING -> RELEASE_READY -> PUBLISHING -> POST_RELEASE_VERIFYING
       -> COMPLETED
```

Cada transición registra: predecessor, actor, timestamp, razón, fixed-point digest, evidence IDs, next consumer. Transiciones inválidas fallan cerradas (fail-closed).

Cambio respecto al estado actual:
- Doc 1 usa `COMPLETED`; doc 2 usa `COMPLETE`. Se estandariza `COMPLETED`.
- Se añade `CAPABILITY_ROUTING` (ya en `STATES` del script) como estado intermedio de composición.
- `BLOCKED` pasa a ser resumable explícito (actualmente doc 2 lo marca terminal).

### A.3 Una sola lista de decisiones de skill (7)

`adopt`, `improve`, `defer`, `reject`, `investigate`, `no-change`, `blocked`.

Cada operación de skill termina con exactamente una decisión. Una decisión no es evidencia de ejecución. Fuente: las 7 de SKILL.md. Se eliminan `NO_CHANGE`/`DEFERRED` (doc 1) y `Adopt/Adapt/Defer/Reject/Monitor` (doc 2); `Adopt`→`adopt`, `Adapt`→`improve`, `Defer`→`defer`, `Reject`→`reject`, `Monitor`→`investigate`, `NO_CHANGE`→`no-change`, `BLOCKED`→`blocked`.

### A.4 Versión de esquema única: `"1.0"`

Todos los schemas y el envelope declaran `schemaVersion: const "1.0"` y `protocol: const "QSLP"`. Se elimina `"1"`.

### A.5 Perfiles de campaña (5)

Un perfil de campaña define alcance, obligatoriedad de perspectivas y profundidad de gates:

1. **all-skills**: todo el bundle `.agents/skills/**`. Obligatorio para release train y auditoría completa.
2. **bundle-audit**: solo integridad, lockfile, generated views y consistencia de versiones (sin revisión de comportamiento por skill).
3. **skill-change**: una skill + sus dependencias directas y consumidores directos.
4. **incident-hotfix**: urgente, controles explícitos, rollback obligatorio, revisión de seguridad/operatividad obligatoria, publicación exprés con aprobación de release authority.
5. **release**: release train completo (candidato, versión, publicación, post-release).

El perfil se declara en `campaign.payload.profile` y afecta qué perspectivas y gates son obligatorios (ver A.6).

### A.6 Revisiones dependientes del riesgo

Cada operación de skill recibe un nivel de riesgo (Critical/High/Medium/Low/editorial) registrado en Phase 0. Reglas de revisión obligatoria:

| Riesgo | Perspectivas obligatorias | Integridad | Routing | Otros |
|---|---|---|---|---|
| Critical | Todas las 12 | Obligatoria | Obligatoria | Release authority + rollback |
| High | Todas las 12 | Obligatoria | Obligatoria | Release authority |
| Medium | Aplicables + integridad + routing | Obligatoria | Obligatoria | — |
| Low | Técnica + compatibilidad + integridad | Obligatoria | Opcional | — |
| editorial | Reducida (documentación/UX + integridad) con justificación | Opcional | No | Justificación requerida |

El nivel más alto gana en desacuerdos entre revisores. Critical/bloquean publicación hasta resolución o excepción documentada.

### A.7 Fixed point formalizado

El fixed point incluye: repository identity, commit o working-tree digest, todos los hashes de skills canonicales, lockfile y estado de generated views, fixtures/evals, tool versions, adapter identity, policy digest, environment constraints.

**Regla dura:** `fixedPoint.inputs` nunca vacío; debe contener al menos un `{path, sha256}` por skill canonical en scope. Cada interpretación distingue `observed`, `derived`, `inferred`, `unavailable`, `unknown`.

Si el fixed point cambia durante la campaña → estado `STALE`; re-inventario y nuevo intento; nunca se fusiona evidencia entre fixed points.

### A.8 Modelo de evidencia

Estados de evidencia (únicos, en todos los artifacts):

`planned`, `executed`, `verified`, `passed`, `failed`, `skipped`, `unavailable`, `unknown`, `stale`.

Una evidencia `skipped`/`unavailable`/`unknown` nunca se eleva a `passed` por narrativa. Cada evidencia preserva: source, method, timestamp, digest, scope, limitations.

### A.9 Máquina de efectos remotos

Estados: `INTENT` -> `APPROVED` -> `SUBMITTED` -> `OBSERVED` -> `RECONCILED`.

Caminos adicionales:
- `UNKNOWN`: respuesta ambigua/timeout → reconcilia por provider operation ID antes de reintentar.
- `CONFLICT`: estado remoto divergente → registra conflicto, rechaza duplicado.

Reglas:
- Idempotency key obligatoria cuando el proveedor lo soporte.
- Intento registrado antes del efecto: operation/effect ID, provider, target, fixed-point fence, candidate/tag digest, approval token, checkpoint.
- Reintentos finitos, consumen budget, recheck fixed point, crean intento vinculado. Nunca repetir mutación ambigua antes de reconciliar.
- Un efecto nunca satisface a otro.

### A.10 Política de privacidad y retención para artifacts

- Los artifacts NO contienen secretos, credenciales ni datos personales; se redactan por defecto.
- Retención: artifacts de campaña se conservan durante el ciclo de vida del release + 12 meses; evidencias de investigación y post-release 24 meses; registros de efectos remotos (sin secretos) 12 meses.
- Los efectos remotos que escriban tracker/Git requieren aprobación por efecto y actor distinto del implementador.

### A.11 Campañas con alcance focalizado

No es obligatorio `all-skills` para todo. Los perfiles `skill-change`, `bundle-audit`, `incident-hotfix` y `release` permiten alcance reducido. `all-skills` es obligatorio solo para release train y auditoría completa del bundle.

---

## B. Especificación de cambios a schemas/qslp/*.schema.json

### B.1 Unificación artifactTypes (quitar prefijo `qslp-` del envelope)

Decisión: quitar el prefijo `qslp-` de los artifactTypes en el envelope (`qslp-artifact-envelope.schema.json`) y dejar los schemas individuales tal cual (ya no llevan prefijo). Es el cambio de un solo archivo vs editar 6 schemas.

Envelope `artifactType` enum pasa de:
```
["qslp-campaign","bundle-inventory-artifact","skill-review-artifact","research-dossier","improvement-backlog","issue-plan","wave-plan","implementation-artifact","verification-artifact","release-candidate","post-release-verification","preflight-artifact","prioritization-artifact","version-ledger","publication-plan","qslp-metrics-artifact","qslp-cadence-artifact","qslp-reconciliation-artifact","qslp-adapter-conformance-artifact","qslp-attempt-artifact","qslp-remote-effect-artifact","qslp-blocker-artifact"]
```
a:
```
["campaign","bundle-inventory-artifact","skill-review-artifact","research-dossier","improvement-backlog","issue-plan","wave-plan","implementation-artifact","verification-artifact","release-candidate","post-release-verification","preflight-artifact","prioritization-artifact","version-ledger","publication-plan","metrics","cadence","reconciliation","adapter-conformance","attempt","remote-effect","blocker","composition","routing","loop-verdict","invocation-handoff"]
```
Se añaden los 4 schemas que no tenían entrada: `composition`, `routing`, `loop-verdict`, `invocation-handoff`. Total 25 tipos (29 archivos menos los 4 de composición que ya están en `COMPOSITION_ARTIFACTS` del script; ahora también en el enum).

### B.2 Herencia del envelope común en los 4 schemas no-envelope

Modificar `composition.schema.json`, `routing.schema.json`, `loop-verdict.schema.json`, `invocation-handoff.schema.json` para usar `allOf: [{$ref: "qslp-common.schema.json#/$defs/envelope"}, {...}]` en lugar de `type: object` plano. Cada uno añade su `artifactType` const correspondiente (`composition`, `routing`, `loop-verdict`, `invocation-handoff`) y conserva sus campos específicos en `payload` o propiedades de nivel raíz, todos bajo el envelope común (`schemaVersion`, `protocol`, `artifactId`, `traceId`, `campaignId`, `operationId`, `attemptId`, `effectId`, `status`, `state`, `fixedPoint`, `provenance`, `policy`, `approvals`, `checks`, `evidence`, `limitations`, `blockers`, `nextAction`, `noFalsePass`, `producer`, `owner`, `nextConsumer`, `sourceArtifacts`, `sourceDigests`, `createdAt`, `updatedAt`, `expiresAt`, `payload`).

### B.3 Campos de nivel de riesgo y privacidad

Añadir al `payload` de cada artifact de campaña/operación (y al envelope como opcional):
- `riskLevel`: enum `["critical","high","medium","low","editorial"]` (obligatorio en `qslp-campaign` y `skill-review-artifact`).
- `privacy`: objeto `{ containsPersonalData: boolean, redacted: boolean, retentionMonths: integer }` (obligatorio en artifacts que eviden observaciones o efectos).

Añadir al `decision` def (ya existe) no cambia. Añadir `riskLevel` al `skillDecision` opcional.

### B.4 Conflicto de provenance en release-candidate

En `release-candidate.schema.json`, el `payload.provenance` redefine provenance con `commitSha` + `sourceDigests`, duplicando el envelope. Decisión: eliminar `payload.provenance` de release-candidate; usar exclusivamente el `provenance` del envelope común. El commit SHA se mueve a `payload.candidateFixedPoint.repositoryRevision` o `payload.sourceCommit` (nuevo campo obligatorio en payload). El payload conserva `candidateDigest`, `verificationId`, `scope`, `gates`, `rollback`, `publicationPlan`, `approvals`, `evidence`, `limitations`.

### B.5 Duplicación status/state en attempt-artifact

En `attempt-artifact.schema.json`, el payload tiene tanto `state` como `status`. Decisión: mantener `state` (máquina de estados de campaña/operación) en el envelope y eliminar `status` del payload de attempt-artifact (o viceversa, pero unificarlo en uno solo). Decisión definitiva: el envelope lleva `status` (estado del artifact) y `state` (estado de la máquina de campaña); el payload de attempt-artifact conserva `state` y elimina `status` para evitar duplicación semántica. Se añade `parentAttemptId` (ya existe) y `phase`.

---

## C. Especificación de cambios a scripts/qslp-autopilot.mjs

### C.1 Estados y transiciones unificados

Reemplazar `STATES` y `TRANSITIONS` por la máquina de A.2 (21 estados, `COMPLETED`, `CAPABILITY_ROUTING`, `BLOCKED` resumible). `TERMINAL` = `['COMPLETED','VALIDATION_FAILED','OUTCOME_UNKNOWN','STALE','ABORTED','ROLLED_BACK']`.

`PERSPECTIVES` (línea ~1090 del script actual: `['purpose','inputs-outputs',...,'metadata']`) se reemplaza por las 12 perspectivas de A.1 y se usa activamente en `review-all` (no solo como lista inactiva).

### C.2 Soporte para perfiles de campaña

Añadir opción `--profile <perfil>` a `run-all` y a los comandos de planificación. Perfil por defecto `all-skills`. El perfil se guarda en `campaign.payload.profile` y afecta qué perspectivas/checks son obligatorios según A.6.

### C.3 Perspectivas activas en revisión

`review-all` debe emitir una fila por skill y por perspectiva aplicable (12 filas por skill en `all-skills`), con veredicto, reviewer, evidence y `NOT_APPLICABLE` con rationale. No dejar todo en `not-reviewed`.

### C.4 fixedPoint.inputs poblado

En `fixedPoint()` (línea ~175 del script), `inputs: []` cambiar a `inputs: records.map(...)`. Cada input: `{ path: <repo-relative>, sha256: <digest> }`. Nunca vacío cuando hay skills en scope.

### C.5 Modelo de efectos con estado de reconciliación

Añadir artifact `qslp-remote-effect-artifact` con estados `INTENT`, `APPROVED`, `SUBMITTED`, `OBSERVED`, `RECONCILED`, `UNKNOWN`, `CONFLICT`. Comando `reconcile` opera sobre efectos: compara `provider operation ID` + `target` + `candidate digest` + `observed state`; adopta efecto existente exacto, registra `CONFLICT` para divergente, rechaza duplicados. `--effect` selecciona el efecto a reconciliar.

### C.6 Registros inmutables append-only + vista materializada de estado

Los writes usan flag `wx` (ya en `writeImmutable`). Añadir `state-view.json` por campaña: vista materializada (sobrescribible) que refleja el estado actual de la campaña, derivada del log inmutable. `status`/`resume` leen la vista materializada y validan contra el fixed point.

---

## D. Especificación de cambios a documentación

### D.1 Unificar los dos docs de protocolo

Crear `docs/reference/agents/qslp-unified-protocol.md` con todo el contenido de A (perspectivas, estados, decisiones, versión schema, perfiles, riesgos, fixed point, evidencia, efectos, privacidad, perfiles de alcance). Marcar los dos docs originales (`qslp-autopilot-protocol.md`, `skill-lifecycle-protocol.md`) como `DEPRECATED` con puntero al nuevo, sin borrarlos todavía (la eliminación se hace en una onda posterior).

### D.2 Actualizar qslp-autopilot/SKILL.md

- `version: 4` → `5` (o el campo de versión del skill).
- `artifactType`: `qslp-autopilot` → `autopilot` (coherente con B.1).
- `schemaVersion`: `"1.0"` ya declarado, mantener.
- Añadir los 12 perspectives en la sección de contract/capabilities.
- Añadir perfiles de campaña y revisiones por nivel de riesgo.
- Actualizar `clauses` y `check` referencias al nuevo documento normativo.

### D.3 Documentar perfiles de campaña y revisiones por nivel de riesgo

Sección dedicada en el documento unificado (A.5, A.6) con tabla de obligatoriedad por perfil y riesgo.

---

## E. Especificación de cambios a tests

### E.1 Tests para perfiles de campaña

Nuevo test `tests/qslp-profiles.test.mjs` (o agregar a `qslp-autopilot.test.mjs`):
- `run-all --profile bundle-audit` produce inventario sin revisiones de comportamiento por skill.
- `run-all --profile skill-change <skillId>` limita scope a la skill + dependencias.
- `run-all --profile incident-hotfix` requiere rollback y seguridad obligatorios.
- `run-all --profile release` exige candidato, versión, publicación y post-release.

### E.2 Tests para revisiones por nivel de riesgo

Tests que inyecten `riskLevel` en `skill-review-artifact` y verifiquen:
- Critical/High bloquean priorización hasta reparación o excepción.
- Medium requiere integridad + routing obligatorios.
- Low requiere técnica + compatibilidad + integridad.
- Editorial requiere justificación.

### E.3 Tests para máquina de efectos

Nuevo test `tests/qslp-remote-effects.test.mjs`:
- Intento → APPROVED → SUBMITTED → OBSERVED → RECONCILED.
- Respuesta ambigua → UNKNOWN; `--effect <id>` reconcilia y no reintenta ciegamente.
- Estado divergente → CONFLICT; rechaza duplicado.
- Idempotency key `qslp:` en efectos.

### E.4 Happy path parcial

En `qslp-autopilot.test.mjs` y `qslp-planning.test.mjs`:
- Happy path de inventario fijo: `run-all --write` → `review-all` → `research-all` → `prioritize-all` → `issues-all` → `waves-all` sin bloqueos, todos los estados avanzan.
- fixedPoint.inputs no vacío tras `run-all`.
- `status`/`resume` devuelven `IN_PROGRESS` (no `STALE`) cuando el fixed point coincide.
- Al menos un release-candidate `BLOCKED` con provenance del envelope (no del payload redefinido).

### E.5 Validación de schemas

Test que valide todos los artifacts emitidos contra `schemas/qslp/*.schema.json` (incluidos los 4 que ahora heredan envelope) y que el enum `artifactType` coincida con el nombre del archivo de schema sin prefijo `qslp-`.

---

## Apéndice: matriz de trazabilidad rápida

| Elemento actual | Línea/aprox. | Cambio especificado | Sección |
|---|---|---|---|
| `STATES` | script: ~19 | 21 estados, `COMPLETED`, `CAPABILITY_ROUTING` | C.1 |
| `TRANSITIONS` | script: ~1090 | matriz unificada A.2 | C.1 |
| `PERSPECTIVES` | script: ~1095 | 12 perspectivas activas | C.3 |
| `fixedPoint.inputs` | script: ~175 | poblado con `{path, sha256}` | C.4 |
| `artifactType` enum | envelope schema | quitar `qslp-`, añadir 4 tipos | B.1 |
| 4 schemas sin envelope | composition, routing, loop-verdict, invocation-handoff | `allOf` envelope | B.2 |
| `release-candidate.payload.provenance` | release-candidate schema | eliminar, usar envelope | B.4 |
| `attempt-artifact` status/state | attempt-artifact schema | eliminar `status` del payload | B.5 |
| Dos docs de protocolo | qslp-autopilot-protocol.md, skill-lifecycle-protocol.md | unificar en qslp-unified-protocol.md | D.1 |
