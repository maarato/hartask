import { CHAT_PRESETS, chatPreset } from '@/lib/hartask/chat/presets';
import { resolveChatSettings } from '@/lib/hartask/chat/settings';
import { configPath, syncSettings } from '@/lib/hartask/config';
import { listSettings, type SettingView } from '@/lib/hartask/settings';
import { ensureProject } from '@/lib/hartask/repositories/projects';
import { listOrigins } from '@/lib/hartask/sync/identity';
import { lastSync, type LastSync } from '@/lib/hartask/sync/run';
import { saveChatSettingsAction, saveSettingsAction, syncNowAction } from './actions';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Configuración · Hartask' };

/**
 * An environment variable beats the file, so a value that is overridden would
 * save and appear to do nothing. The page still says so, because silently
 * ignoring what someone typed is worse than a note — but it says it quietly
 * and without echoing the value back: this page renders a sync token, and a
 * value printed to be helpful is a value that leaks.
 */
function OverrideNote({ override }: { override: NonNullable<SettingView['override']> }) {
  return (
    <span className="muted small">
      Viene de <code>{override.name}</code>. Lo que guardes aquí queda escrito, pero no tendrá
      efecto mientras esa variable siga puesta.
    </span>
  );
}

/**
 * What the last sync did.
 *
 * A refusal is the guard doing its job — it stops this board from being folded
 * into another project — so it reads as a instruction with a way out, not as a
 * breakage. A transport failure is the opposite: nothing here is wrong, the
 * other side could not be reached.
 */
function LastSyncNotice({ outcome }: { outcome: LastSync }) {
  if (outcome.kind === 'completed') {
    return (
      <p className="muted small">
        Última sincronización: {outcome.at}
      </p>
    );
  }

  const configured = (outcome.detail as { configured?: string } | null)?.configured;

  return (
    <div className="card notice stack">
      <span>
        <strong>
          {outcome.kind === 'refused'
            ? 'La sincronización se detuvo sola'
            : 'No se pudo sincronizar'}
        </strong>
        <div className="muted small">{outcome.at}</div>
      </span>

      {outcome.kind === 'refused' ? (
        <span>
          El id de proyecto configurado
          {configured ? (
            <>
              {' '}
              (<code>{configured}</code>)
            </>
          ) : null}{' '}
          es de otro board, y este ya tiene tasks propias. Seguir habría fundido los dos
          en un solo proyecto, y ninguna sincronización posterior los puede separar.
          <div className="muted small">
            Si este es un proyecto nuevo, quita <code>HARTASK_SYNC_PROJECT_ID</code>: esa
            variable es solo para una segunda máquina que se une a un proyecto que ya
            existe en el almacén. Si de verdad quieres mover este board, sincroniza una
            vez con <code>{'{"action":"sync","adopt_project":true}'}</code> contra{' '}
            <code>POST /api/sync</code>. El detalle está en <code>docs/SYNC.md</code>.
          </div>
        </span>
      ) : (
        <span>
          {outcome.summary}
          <div className="muted small">
            No hay nada mal en este board: no se pudo llegar al otro lado. Revisa la URL,
            el secreto y la conexión, y vuelve a intentarlo.
          </div>
        </span>
      )}
    </div>
  );
}

/**
 * The chat's settings, in a form of their own.
 *
 * Saying where the board goes is the point of the card: picking a provider
 * means the board is read by someone else's model, and the page says so before
 * anyone saves rather than after.
 */
function ChatSettings({ byKey }: { byKey: Map<string, SettingView> }) {
  const provider = byKey.get('chatProvider')!;
  const baseUrl = byKey.get('chatBaseUrl')!;
  const model = byKey.get('chatModel')!;
  const key = byKey.get('chatApiKey')!;
  const writes = byKey.get('chatWrites')!;
  const resolved = resolveChatSettings();
  const preset = chatPreset(String(provider.value));

  return (
    <article className="card stack" id="chat">
      <header className="section-head">
        <h2>Chat con IA</h2>
        <p className="muted small">
          {resolved.ready
            ? `Listo: ${resolved.preset?.label} con ${resolved.model}.`
            : (resolved.reason ?? '')}
        </p>
      </header>

      <p className="muted small">
        El chat de la pestaña <em>Chat</em> usa un modelo de este proveedor y solo las tools de
        Hartask. Lo que lee del board —tasks, notas, documentos, checkpoints— se envía al
        proveedor para responder; con Ollama o LM Studio no sale de esta máquina.
      </p>

      <form action={saveChatSettingsAction} className="stack form">
        <label className="stack field">
          <span>{provider.label}</span>
          <select name="chatProvider" defaultValue={String(provider.value)}>
            <option value="">Apagado</option>
            {CHAT_PRESETS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          {preset?.note ? <span className="muted small">{preset.note}</span> : null}
          {provider.override ? <OverrideNote override={provider.override} /> : null}
        </label>

        <label className="stack field">
          <span>{model.label}</span>
          <input
            name="chatModel"
            defaultValue={String(model.value)}
            placeholder={preset?.models[0] ?? 'nombre-del-modelo'}
            list="chat-models"
          />
          <datalist id="chat-models">
            {(preset?.models ?? []).map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <span className="muted small">
            Tiene que ser un modelo que sepa usar tools.
            {preset?.models.length
              ? ` Vacío usa ${preset.models[0]}.`
              : ' Guarda el proveedor para ver sugerencias.'}
          </span>
          {model.override ? <OverrideNote override={model.override} /> : null}
        </label>

        <label className="stack field">
          <span>{key.label}</span>
          <input
            name="chatApiKey"
            type="password"
            placeholder={
              resolved.keySource
                ? `Configurada (${resolved.keySource}) — escribe una nueva para reemplazarla`
                : 'Sin configurar'
            }
            autoComplete="new-password"
          />
          <span className="muted small">
            No se muestra nunca; dejarlo vacío conserva la actual.
            {preset?.keyEnv && preset.requiresKey
              ? ` También se lee de ${preset.keyEnv} o HARTASK_CHAT_API_KEY, que es mejor sitio que el archivo si este se versiona.`
              : null}
          </span>
          {resolved.keySource === 'HARTASK_CHAT_API_KEY' ? (
            <span className="muted small">
              Esta clave no es de un proveedor concreto: va al que esté elegido aquí, y la URL
              base que la recibe es <code>{resolved.baseUrl}</code>.
            </span>
          ) : null}
          {key.override ? <OverrideNote override={key.override} /> : null}
        </label>
        <label className="row checkbox">
          <input type="checkbox" name="clearChatApiKey" />
          <span>Olvidar la clave guardada en el archivo</span>
        </label>

        <label className="stack field">
          <span>{writes.label}</span>
          <select name="chatWrites" defaultValue={String(writes.value)}>
            <option value="ask">Pedir aprobación antes de cada cambio</option>
            <option value="auto">Cambiar el board sin preguntar</option>
            <option value="read">Solo lectura</option>
          </select>
          <span className="muted small">
            El chat nunca sincroniza ni toma prompts de la cola, sea cual sea el modo.
          </span>
          {writes.override ? <OverrideNote override={writes.override} /> : null}
        </label>

        <details>
          <summary className="small">URL base</summary>
          <label className="stack field">
            <span>{baseUrl.label}</span>
            <input
              name="chatBaseUrl"
              type="url"
              defaultValue={String(baseUrl.value)}
              placeholder={preset?.baseUrl || 'https://.../v1'}
            />
            <span className="muted small">
              Vacío usa la del proveedor. Para un proxy o un servidor propio compatible con OpenAI.
            </span>
            {baseUrl.override ? <OverrideNote override={baseUrl.override} /> : null}
          </label>
        </details>

        <button type="submit">Guardar el chat</button>
      </form>
    </article>
  );
}

function ReadOnlyRow({ setting }: { setting: SettingView }) {
  return (
    <>
      <dt>{setting.label}</dt>
      <dd>
        <code>{String(setting.value)}</code>
        {setting.note ? <div className="muted small">{setting.note}</div> : null}
        {setting.override ? <OverrideNote override={setting.override} /> : null}
      </dd>
    </>
  );
}

export default function SettingsPage() {
  const settings = listSettings();
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const port = byKey.get('port')!;
  const projectName = byKey.get('projectName')!;
  const threshold = byKey.get('archiveReminderThreshold')!;
  const sync = byKey.get('syncUrl')!;
  const token = byKey.get('syncToken')!;
  const autoArchive = byKey.get('autoArchive')!;
  const projectId = byKey.get('syncProjectId')!;
  const readOnly = settings.filter((setting) => !setting.editable);
  const remote = syncSettings();
  const origins = listOrigins();
  const project = ensureProject();
  const syncState = lastSync();
  // Empty on the original machine, which syncs under the project's own uuid.
  const joinedProjectId = String(projectId.value ?? '');
  const effectiveProjectId = joinedProjectId || project.uuid;

  return (
    <section className="stack sections">
      <h1>Configuración</h1>

      <article className="card stack">
        <header className="section-head">
          <h2>Ajustes</h2>
          <p className="muted small">Cambios que tienen efecto de inmediato.</p>
        </header>

        <form action={saveSettingsAction} className="stack form">
          <label className="stack field">
            <span>{projectName.label}</span>
            <input name="projectName" defaultValue={String(projectName.value)} required />
            {projectName.override ? <OverrideNote override={projectName.override} /> : null}
          </label>

          <label className="stack field">
            <span>{port.label}</span>
            <input
              name="port"
              type="number"
              min={1024}
              max={65535}
              defaultValue={String(port.value)}
              required
            />
            <span className="muted small">{port.note}</span>
            {port.override ? <OverrideNote override={port.override} /> : null}
          </label>

          <label className="stack field">
            <span>{threshold.label}</span>
            <input
              name="archiveReminderThreshold"
              type="number"
              min={0}
              defaultValue={String(threshold.value)}
              required
            />
            <span className="muted small">
              El board avisa cuando las tasks archivables raíz superan este número.
            </span>
            {threshold.override ? <OverrideNote override={threshold.override} /> : null}
          </label>

          <label className="row checkbox">
            {/* An unchecked box sends nothing, so a marker says the form did
                include the field and the absence is a real "off". */}
            <input type="hidden" name="autoArchiveSubmitted" value="1" />
            <input type="checkbox" name="autoArchive" defaultChecked={autoArchive.value === true} />
            <span>
              {autoArchive.label}
              <div className="muted small">
                Al pasar el umbral se archivan solas, sin preguntar. Quedan en{' '}
                <em>Archivadas</em> y los eventos las atribuyen a{' '}
                <code>auto-archive</code>.
              </div>
            </span>
            {autoArchive.override ? <OverrideNote override={autoArchive.override} /> : null}
          </label>

          <label className="stack field">
            <span>{sync.label}</span>
            <input
              name="syncUrl"
              type="url"
              defaultValue={String(sync.value)}
              placeholder="https://hartask.example.com"
            />
            <span className="muted small">
              El remoto es otra instancia de Hartask, no una base suelta.
            </span>
            {sync.override ? <OverrideNote override={sync.override} /> : null}
          </label>

          <label className="stack field">
            <span>{token.label}</span>
            <input
              name="syncToken"
              type="password"
              placeholder={
                remote.token ? 'Configurado — escribe uno nuevo para reemplazarlo' : 'Sin configurar'
              }
              autoComplete="new-password"
            />
            <span className="muted small">
              Ambos lados deben usar el mismo secreto. Sin él la sincronización queda cerrada. No se
              muestra nunca; dejarlo vacío conserva el actual.
            </span>
            {token.override ? <OverrideNote override={token.override} /> : null}
          </label>

          {/* The id this instance syncs under is a fact worth reading, so it
              shows as a value rather than as a ghost placeholder that looked
              like one. Editing is behind a disclosure, open when nothing is
              configured yet — that is the case where the field is the point. */}
          <div className="stack field">
            <span>{projectId.label}</span>
            <code>{effectiveProjectId}</code>
            <span className="muted small">
              {joinedProjectId
                ? 'Esta máquina se une a un proyecto que ya existe en el almacén.'
                : 'Es el id propio de este proyecto, con el que se sincroniza. Déjalo así en la máquina original; en una segunda máquina, pega aquí el id del proyecto para unirte al que ya existe en el almacén.'}
            </span>
            {projectId.override ? <OverrideNote override={projectId.override} /> : null}
            <details open={!effectiveProjectId}>
              <summary>Editar</summary>
              <input
                name="syncProjectId"
                defaultValue={joinedProjectId}
                placeholder="Id del proyecto en el almacén"
              />
            </details>
          </div>

          <button type="submit">Guardar</button>
        </form>
      </article>

      <ChatSettings byKey={byKey} />

      <article className="card stack">
        <header className="section-head">
          <h2>Sincronización</h2>
          <p className="muted small">
            {remote.url && remote.token
              ? `Lista contra ${remote.url}`
              : 'Falta la URL o el secreto.'}
          </p>
        </header>

        <dl className="handoff">
          <dt>Id de este proyecto</dt>
          <dd>
            <code>{project.uuid}</code>
            <div className="muted small">
              Cópialo en la otra máquina para que sincronice contra este mismo proyecto.
            </div>
          </dd>
          {origins.map((origin) => (
            <div key={origin.id} style={{ display: 'contents' }}>
              <dt>{origin.is_local ? 'Este origen' : origin.label}</dt>
              <dd>
                reloj {origin.lamport} · ids{' '}
                <code>TASK-{origin.public_id_prefix}NNN</code>
              </dd>
            </div>
          ))}
        </dl>

        {syncState ? <LastSyncNotice outcome={syncState} /> : null}

        {remote.url && remote.token ? (
          <form action={syncNowAction}>
            <button type="submit">Sincronizar ahora</button>
          </form>
        ) : null}
      </article>

      <article className="card stack">
        <header className="section-head">
          <h2>Solo lectura</h2>
          <p className="muted small">Se leen al arrancar el proceso.</p>
        </header>
        <dl className="handoff">
          {readOnly.map((setting) => (
            <ReadOnlyRow key={setting.key} setting={setting} />
          ))}
        </dl>
      </article>

      <article className="card stack">
        <header className="section-head">
          <h2>Dónde se guarda</h2>
        </header>
        <p>
          Los ajustes se escriben en <code>{configPath()}</code>.
        </p>
        <p className="muted">
          El orden de resolución es variable de entorno, luego el archivo, luego los valores por
          defecto. Un agente puede leerlos con <code>GET /api/settings</code>.
        </p>
      </article>
    </section>
  );
}
