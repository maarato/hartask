PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

-- Every origin that participates in sync. The one that created the database
-- keeps an empty public_id prefix, so existing task ids never change.
CREATE TABLE IF NOT EXISTS sync_origins (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  public_id_prefix TEXT NOT NULL DEFAULT '',
  is_local INTEGER NOT NULL DEFAULT 0,
  -- Lamport counter, not a wall clock: two machines with skewed clocks must
  -- still agree on which write happened later.
  lamport INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Row ids are per-database; uuid is what identifies a task across origins.
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  -- The clock value this row last agreed on with a peer. A row whose lamport
  -- has moved past it was edited locally since the last sync, which is what
  -- separates a real conflict from simply receiving the peer's newer version.
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  public_id TEXT UNIQUE NOT NULL,
  parent_id INTEGER REFERENCES tasks(id),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'BACKLOG' CHECK(status IN ('BACKLOG','READY','IN_PROGRESS','BLOCKED','REVIEW','DONE','CANCELLED')),
  priority INTEGER NOT NULL DEFAULT 0,
  next_action TEXT,
  blocked_reason TEXT,
  -- Optional label grouping tasks by the part of the product they touch.
  -- Nullable on purpose: a task without one is normal, not incomplete.
  category TEXT,
  -- Orthogonal to status: archiving hides a task from the board without
  -- losing whether it was finished or abandoned.
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author_type TEXT NOT NULL DEFAULT 'agent',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  summary TEXT,
  payload_json TEXT,
  agent_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','READY','CLAIMED','RUNNING','DONE','FAILED','CANCELLED')),
  priority INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prompt_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  prompt_id INTEGER NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
  agent_id TEXT,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  summary TEXT,
  error TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS project_handoff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  current_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  what_was_done TEXT,
  current_state TEXT,
  next_step TEXT,
  known_problems TEXT,
  important_files_json TEXT,
  important_decisions TEXT,
  source TEXT NOT NULL DEFAULT 'agent-generated',
  agent_run_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS harness_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT,
  runtime TEXT,
  scope TEXT,
  metadata_json TEXT,
  content_hash TEXT,
  last_scan_at TEXT
);

CREATE TABLE IF NOT EXISTS harness_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  summary_json TEXT
);

-- Shared contexts: documents an agent writes for the next agent, and for the
-- one on another machine. Rows rather than files on disk, so they sync, carry
-- an event trail, and are addressable in a store that holds several projects.
--
-- The boundary that keeps this from duplicating the repo's own docs: anything
-- that must travel with a clone belongs in git; this table is for what
-- describes the ongoing work of one project.
CREATE TABLE IF NOT EXISTS shared_contexts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  -- Addressed by slug, not by row id: the same document on two machines has
  -- two row ids and one slug, and the slug is what an agent asks for.
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  -- One line, carried in listings so a reader can tell whether to open it
  -- without paying for the body.
  purpose TEXT,
  body TEXT,
  -- What this row is for. A document explains a part of the project; an agent
  -- describes a role someone works in. They share every column, which is the
  -- reason they share a table: if telling them apart ever needs more than this,
  -- they were two things after all.
  kind TEXT NOT NULL DEFAULT 'doc' CHECK(kind IN ('doc','agent')),
  -- Same vocabulary as tasks, normalised through the same function.
  category TEXT,
  -- The task this was last known to be true as of, as a public id. A plain
  -- string and not a link: it is a marker on prose rather than a foreign key,
  -- and a document whose reference cannot be resolved should still be
  -- readable rather than fail to load.
  valid_as_of TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Micho Store (rama micho-store): liga cada carpeta de producto con la tarea
-- que hace de su ficha. Por uuid y no por id, para que el vínculo siga
-- apuntando a la misma tarea después de sincronizar.
CREATE TABLE IF NOT EXISTS micho_product_tasks (
  slug TEXT PRIMARY KEY,
  task_uuid TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Micho Store: insumos con precio por unidad (material, horas de máquina,
-- empaque...) y lo que cada producto usa de ellos. El costo de un producto
-- se calcula de aquí; precio NULL = todavía sin precio.
CREATE TABLE IF NOT EXISTS micho_insumos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL COLLATE NOCASE,
  -- '' = sin marca. Con la marca, "PETG" de Jayo y de Esun son dos insumos.
  marca TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  tipo TEXT NOT NULL DEFAULT 'Material',
  unidad TEXT NOT NULL,
  precio REAL,
  -- Lo que se paga por la presentación y cuántas unidades trae: $350 por
  -- 1000 g. precio (por unidad) se calcula de estos dos.
  precio_compra REAL,
  presentacion REAL NOT NULL DEFAULT 1,
  -- Uso: temperatura de cama (°C) y notas (secado, ventilador...). La de
  -- boquilla depende de la velocidad: micho_insumo_temperaturas.
  temp_cama REAL,
  uso TEXT,
  -- Lo que pesa una unidad, en gramos: el de una caja se suma al del producto
  -- para el peso del paquete.
  peso_g REAL,
  -- Lo que de verdad cuesta una unidad cuando es menos que precio (filamento
  -- base: $1/m de negocio, $0.70 real). Se muestra junto al de negocio; los
  -- precios de venta salen del de negocio. NULL: el mismo precio.
  precio_real REAL,
  notas TEXT,
  -- Foto del insumo, ruta dentro del proyecto (Taller/Insumos/Fotos/...).  NULL: sin foto.
  foto TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(nombre, marca)
);

-- Micho Store: medidas de un insumo (imán, socket, palo, interruptor...) y la
-- holgura que lleva la pieza impresa que lo recibe, para diseñar sin adivinar.
CREATE TABLE IF NOT EXISTS micho_insumo_medidas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  insumo_id INTEGER NOT NULL REFERENCES micho_insumos(id) ON DELETE CASCADE,
  -- "Diámetro", "Alto", "Agujero (largo)"...
  nombre TEXT NOT NULL COLLATE NOCASE,
  valor REAL NOT NULL,
  -- Cuando varía de pieza a pieza (palos de 20.8 a 21.5): valor es lo menos y
  -- valor_max lo más. NULL: mide siempre lo mismo.
  valor_max REAL,
  unidad TEXT NOT NULL DEFAULT 'mm',
  -- Lo que se suma a la medida para dibujar la pieza impresa que lo recibe:
  -- -0.1 = hueco de 11.9 para un imán de 12 (a presión). Positiva se cuenta
  -- desde valor_max (que pase lo más grueso), negativa desde valor. NULL: no se sabe.
  holgura REAL,
  -- Nominal (lo que dice el vendedor), Medido (calibrador) o Probado (probeta o pieza impresa).
  fuente TEXT NOT NULL DEFAULT 'Nominal',
  nota TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(insumo_id, nombre)
);

CREATE TABLE IF NOT EXISTS micho_producto_insumos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  insumo_id INTEGER NOT NULL REFERENCES micho_insumos(id),
  cantidad REAL NOT NULL,
  color TEXT,
  nota TEXT,
  -- Solo para esa variante del producto (3 mosquetones en vez de 10 velcros);
  -- NULL = lo llevan todas.
  variante TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_producto_insumos_slug ON micho_producto_insumos(slug);

-- Micho Store: existencias. Color y variante usan '' en vez de NULL para que
-- el UNIQUE agrupe "sin color" como un solo renglón.
CREATE TABLE IF NOT EXISTS micho_stock_materiales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  insumo_id INTEGER NOT NULL REFERENCES micho_insumos(id),
  color TEXT NOT NULL DEFAULT '',
  cantidad REAL NOT NULL DEFAULT 0,
  minimo REAL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(insumo_id, color)
);

CREATE TABLE IF NOT EXISTS micho_stock_productos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  variante TEXT NOT NULL DEFAULT '',
  cantidad INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(slug, variante)
);

-- Historial de todo cambio de existencias, de materiales o de productos.
CREATE TABLE IF NOT EXISTS micho_movimientos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK(tipo IN ('material','producto')),
  insumo_id INTEGER REFERENCES micho_insumos(id),
  slug TEXT,
  detalle TEXT NOT NULL DEFAULT '',
  delta REAL NOT NULL,
  motivo TEXT NOT NULL,
  nota TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Micho Store: máquinas del taller. La info, las tareas y la bitácora viven
-- en su ficha (micho_product_tasks con slug 'maquina:<slug>').
CREATE TABLE IF NOT EXISTS micho_maquinas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  apodo TEXT,
  tipo TEXT NOT NULL DEFAULT 'Impresora 3D',
  estado TEXT NOT NULL DEFAULT 'Activa',
  -- Consumibles que puede tener cargados a la vez: 4 con AMS, 1 normalmente.
  ranuras INTEGER NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0,
  -- Costo por hora: luz (watts × precio del kWh), desgaste (lo que costó ÷
  -- las horas en que se paga) y refacciones por hora. NULL = no se sabe.
  potencia_w REAL,
  precio_compra REAL,
  vida_horas REAL,
  refacciones_hora REAL,
  -- Insumo tipo Máquina que lleva ese costo por hora al costeo de productos.
  insumo_hora_id INTEGER REFERENCES micho_insumos(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Detalles clave/valor: boquilla, volumen, potencia, área de trabajo...
CREATE TABLE IF NOT EXISTS micho_maquina_detalles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maquina_id INTEGER NOT NULL REFERENCES micho_maquinas(id) ON DELETE CASCADE,
  clave TEXT NOT NULL,
  valor TEXT,
  orden INTEGER NOT NULL DEFAULT 0
);

-- Lo que tiene cargado cada ranura ahora mismo.
CREATE TABLE IF NOT EXISTS micho_maquina_consumibles (
  maquina_id INTEGER NOT NULL REFERENCES micho_maquinas(id) ON DELETE CASCADE,
  ranura INTEGER NOT NULL,
  insumo_id INTEGER REFERENCES micho_insumos(id),
  color TEXT,
  nota TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (maquina_id, ranura)
);

-- Cola de trabajos de cada máquina.
CREATE TABLE IF NOT EXISTS micho_cola (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maquina_id INTEGER NOT NULL REFERENCES micho_maquinas(id) ON DELETE CASCADE,
  producto_slug TEXT,
  descripcion TEXT,
  piezas INTEGER NOT NULL DEFAULT 1,
  estado TEXT NOT NULL DEFAULT 'En cola' CHECK(estado IN ('En cola','En curso','Hecho','Cancelado')),
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_micho_cola_maquina ON micho_cola(maquina_id, estado);

-- Carretes de filamento con lo que les queda, en gramos. Dónde está cada uno
-- lo dice la ranura que lo apunta (micho_maquina_consumibles.carrete_id): uno
-- vivo sin ranura está guardado en la repisa; terminado_at = se acabó.
CREATE TABLE IF NOT EXISTS micho_carretes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  insumo_id INTEGER REFERENCES micho_insumos(id),
  color TEXT,
  gramos REAL NOT NULL,
  gramos_inicial REAL NOT NULL,
  nota TEXT,
  terminado_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Lo que le pasó a cada carrete: alta, carga, descarga, impresión (gramos
-- gastados), ajuste (lo pesaste) o se acabó. delta en gramos.
CREATE TABLE IF NOT EXISTS micho_carrete_movs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  carrete_id INTEGER NOT NULL REFERENCES micho_carretes(id) ON DELETE CASCADE,
  maquina_id INTEGER REFERENCES micho_maquinas(id) ON DELETE SET NULL,
  ranura INTEGER,
  delta REAL NOT NULL DEFAULT 0,
  motivo TEXT NOT NULL,
  trabajo_id INTEGER REFERENCES micho_cola(id) ON DELETE SET NULL,
  producto_slug TEXT,
  piezas INTEGER,
  descripcion TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_carrete_movs_maquina ON micho_carrete_movs(maquina_id, id);
CREATE INDEX IF NOT EXISTS idx_micho_carrete_movs_trabajo ON micho_carrete_movs(trabajo_id);

-- Horas de impresión de cada máquina: una fila por impresión o por tanda
-- ("17 esculturas de 7 h"). `desde` es para lo que se imprimió en varios días
-- (la carga inicial de lo que ya llevaba); un ajuste cuadra el total con el
-- contador de la máquina y no cuenta para el ritmo de horas por día.
CREATE TABLE IF NOT EXISTS micho_maquina_horas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maquina_id INTEGER NOT NULL REFERENCES micho_maquinas(id) ON DELETE CASCADE,
  fecha TEXT NOT NULL,
  desde TEXT,
  horas REAL NOT NULL,
  piezas INTEGER,
  producto_slug TEXT,
  descripcion TEXT,
  trabajo_id INTEGER REFERENCES micho_cola(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL DEFAULT 'impresión' CHECK(tipo IN ('impresión','carga inicial','ajuste')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_maquina_horas ON micho_maquina_horas(maquina_id, fecha);

-- Plan de mantenimiento de cada máquina: qué se hace, cada cuántas horas de
-- impresión y/o cada cuántos días, qué se necesita y de dónde sale el intervalo.
CREATE TABLE IF NOT EXISTS micho_mantenimientos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maquina_id INTEGER NOT NULL REFERENCES micho_maquinas(id) ON DELETE CASCADE,
  tarea TEXT NOT NULL,
  cada_horas REAL,
  cada_dias INTEGER,
  material TEXT,
  fuente TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_mantenimientos ON micho_mantenimientos(maquina_id, orden);

-- Cada vez que se hizo un mantenimiento, con las horas que llevaba la máquina:
-- de ahí se cuenta cuándo vuelve a tocar.
CREATE TABLE IF NOT EXISTS micho_mantenimiento_hechos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mantenimiento_id INTEGER NOT NULL REFERENCES micho_mantenimientos(id) ON DELETE CASCADE,
  fecha TEXT NOT NULL,
  horas_maquina REAL NOT NULL,
  nota TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_mantenimiento_hechos ON micho_mantenimiento_hechos(mantenimiento_id, fecha);

-- Anaqueles del taller con los filamentos abiertos que se usan ahora mismo (no el
-- stock de carretes nuevos). Cada filamento lleva color, material y lo que le
-- queda en % aproximado, sin pesarlo. Quitarlo (se acabó o se fue a una
-- máquina) borra su fila.
CREATE TABLE IF NOT EXISTS micho_anaqueles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nota TEXT,
  orden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS micho_anaquel_filamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anaquel_id INTEGER NOT NULL REFERENCES micho_anaqueles(id) ON DELETE CASCADE,
  color TEXT NOT NULL,
  material TEXT NOT NULL,
  porcentaje INTEGER NOT NULL DEFAULT 100 CHECK(porcentaje BETWEEN 0 AND 100),
  nota TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_anaquel_filamentos ON micho_anaquel_filamentos(anaquel_id);

-- Micho Store: canales de venta con lo que cobran, y el precio de cada
-- producto en cada canal. NULL = todavía no se sabe.
CREATE TABLE IF NOT EXISTS micho_canales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
  comision_pct REAL,
  cargo_fijo REAL,
  envio REAL,
  -- Retenciones de ISR e IVA, en % del precio sin IVA (Mercado Libre: 2.5 y 8).
  retencion_isr_pct REAL,
  retencion_iva_pct REAL,
  -- Liga al simulador de costos del propio canal.
  simulador_url TEXT,
  notas TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS micho_precios (
  slug TEXT NOT NULL,
  canal_id INTEGER NOT NULL REFERENCES micho_canales(id),
  precio REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (slug, canal_id)
);

-- Precio de una variante del producto en un canal, cuando sus variantes llevan
-- cosas distintas y se venden a distinto precio.
CREATE TABLE IF NOT EXISTS micho_precios_variantes (
  slug TEXT NOT NULL,
  variante TEXT NOT NULL COLLATE NOCASE,
  canal_id INTEGER NOT NULL REFERENCES micho_canales(id),
  precio REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (slug, variante, canal_id)
);

-- Ajustes sueltos de Micho Store (margen objetivo, ...).
CREATE TABLE IF NOT EXISTS micho_config (
  clave TEXT PRIMARY KEY,
  valor TEXT
);

-- Temperatura de boquilla probada a cada velocidad (mm/s) para un material.
-- Con dos o más puntos se estima la de cualquier otra velocidad en línea recta.
CREATE TABLE IF NOT EXISTS micho_insumo_temperaturas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  insumo_id INTEGER NOT NULL REFERENCES micho_insumos(id) ON DELETE CASCADE,
  velocidad REAL NOT NULL,
  boquilla REAL NOT NULL,
  UNIQUE(insumo_id, velocidad)
);

-- Micho Store: qué es cada archivo de un producto (el que se fabrica, el original,
-- una prueba...). Por la ruta dentro de su carpeta, para que siga valiendo cuando
-- la carpeta cambia de estado.
CREATE TABLE IF NOT EXISTS micho_producto_archivos (
  slug TEXT NOT NULL,
  archivo TEXT NOT NULL,
  rol TEXT,
  nota TEXT,
  -- Ficha de un modelo: qué pieza del producto es ("Cactus", "Tapón"), cuántas
  -- lleva cada producto y en qué material y color se imprime.
  pieza TEXT,
  cantidad INTEGER,
  material TEXT,
  color TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (slug, archivo)
);

-- Micho Store: cómo se imprime un modelo en un modelo de máquina ("Bambu Lab A1",
-- "Creality K1C" vale para las dos): parámetros del slicer, tiempo y filamento.
-- maquina es el nombre del modelo de máquina, no de una en particular.
CREATE TABLE IF NOT EXISTS micho_modelo_impresion (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  -- El modelo, por su ruta dentro de la carpeta del producto (como micho_producto_archivos).
  archivo TEXT NOT NULL,
  maquina TEXT NOT NULL COLLATE NOCASE,
  -- Perfil de proceso del slicer ("0.20mm Standard @BBL A1").
  perfil TEXT,
  material TEXT,
  capa REAL,
  paredes INTEGER,
  -- Relleno en %.
  relleno REAL,
  patron TEXT,
  soportes TEXT,
  adherencia TEXT,
  -- Temperaturas en °C.
  boquilla REAL,
  cama REAL,
  placa TEXT,
  minutos REAL,
  metros REAL,
  gramos REAL,
  -- El 3mf o gcode de la carpeta que ya está listo para esa máquina.
  archivo_listo TEXT,
  nota TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(slug, archivo, maquina)
);
CREATE INDEX IF NOT EXISTS idx_micho_modelo_impresion_slug ON micho_modelo_impresion(slug);

-- Lo que cuesta enviar un producto por un canal: depende de su caja y su peso,
-- así que manda sobre el envío de siempre del canal.
CREATE TABLE IF NOT EXISTS micho_producto_envios (
  slug TEXT NOT NULL,
  canal_id INTEGER NOT NULL REFERENCES micho_canales(id),
  envio REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (slug, canal_id)
);

-- El paquete de un producto ya empacado, para consultar el envío en cada canal.
-- peso_g es el que se pesó ya empacado; sin él, el paquete pesa lo que el
-- producto sin empacar (peso_producto_g) más su caja.
CREATE TABLE IF NOT EXISTS micho_producto_paquetes (
  slug TEXT PRIMARY KEY,
  peso_g REAL,
  medidas TEXT,
  peso_producto_g REAL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Las medidas del producto sin empacar, cuando se escriben a mano: mandan sobre
-- las de su nombre y las de sus modelos para elegir su caja.
CREATE TABLE IF NOT EXISTS micho_producto_medidas (
  slug TEXT PRIMARY KEY,
  medidas TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Medidas (cm) de cada modelo STL/OBJ, para no leer el archivo en cada visita.
-- Valen mientras el archivo tenga el mismo tamaño y fecha; NULL = no se pudo
-- leer como modelo.
CREATE TABLE IF NOT EXISTS micho_modelo_medidas (
  ruta TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  x REAL,
  y REAL,
  z REAL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Micho Store: productos que se forman de otros (un set, una pareja). Su costo suma
-- el de sus piezas y venderlo descuenta cada pieza del stock. variante fija la de la
-- pieza (un color); NULL = se elige al vender.
CREATE TABLE IF NOT EXISTS micho_producto_piezas (
  slug TEXT NOT NULL,
  pieza_slug TEXT NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 1,
  variante TEXT,
  PRIMARY KEY (slug, pieza_slug)
);

-- Dónde ya está a la venta cada producto validado: Mercado Libre, la tienda propia
-- (Tiendanube) y Cults3D (el STL). Una fila por lugar marcado; desmarcar la borra.
CREATE TABLE IF NOT EXISTS micho_producto_publicaciones (
  slug TEXT NOT NULL,
  canal TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (slug, canal)
);

-- Micho Store: los colores de filamento con que se imprime cada producto. Cada fila
-- es una forma de imprimirlo: los colores que necesita juntos (JSON, en el orden de
-- los filamentos), sacados de uno de sus 3mf (archivo = su ruta dentro de la carpeta
-- del producto) o escritos a mano (archivo NULL). "Cualquiera" = un color que puede
-- ser cualquiera. De aquí sale la búsqueda de qué se puede imprimir con lo cargado.
CREATE TABLE IF NOT EXISTS micho_producto_colores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  colores TEXT NOT NULL,
  archivo TEXT,
  nota TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_micho_producto_colores_slug ON micho_producto_colores(slug);

-- Impresora y filamentos (color, tipo, cuáles usa) de cada 3mf, para no abrir el
-- archivo en cada visita. Valen mientras tenga el mismo tamaño y fecha; datos NULL
-- = no se pudo leer como 3mf.
-- Micho Store: los ajustes de impresión de cada 3mf (impresora, perfil, capa, paredes,
-- relleno, soportes, temperaturas...), leídos una vez mientras el archivo no cambie.
CREATE TABLE IF NOT EXISTS micho_3mf_parametros (
  ruta TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  datos TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS micho_3mf_filamentos (
  ruta TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  datos TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The chat tab: someone talking to a model about this board. Local only, on
-- purpose. A conversation is one person exploring, not project state, and
-- nothing under lib/hartask/sync lists these tables — so they carry no uuid,
-- origin or lamport, and they never leave this machine. What the chat changed
-- on the board did: those writes went through the same tools as any agent's,
-- and their events are what syncs.
CREATE TABLE IF NOT EXISTS chat_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per message in the provider's own shape, so a conversation can be
-- sent back to the model exactly as it happened. A tool call waiting for the
-- user's approval is not a column: it is an assistant row whose calls have no
-- tool row answering them yet.
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant','tool')),
  content TEXT,
  -- Assistant rows: what the model reasoned, kept for the record. It is never
  -- sent back: the presets that would need it have reasoning turned off.
  reasoning TEXT,
  -- Assistant rows: the calls as [{ id, name, arguments }].
  tool_calls_json TEXT,
  -- Tool rows: the call this answers, and how it ended.
  tool_call_id TEXT,
  tool_name TEXT,
  tool_status TEXT CHECK(tool_status IS NULL OR tool_status IN ('ok','error','declined')),
  -- Assistant rows: which model answered, since the setting can change mid-conversation.
  model TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, id);
