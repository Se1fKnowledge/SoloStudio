import { useEffect, useState, type ReactElement } from 'react';
import { formatMinor } from '@shared/money';
import { BILLING_MODE_RU, TASK_PRIORITY_RU, TASK_STATUS_RU } from '@shared/ipc-api';
import type { ClientRow, ProjectRow, TaskRow } from '@shared/ipc-api';
import { useCatalog } from '../../store/catalog';
import { ClientForm, ProjectForm, TaskForm } from './forms';

/**
 * Экран каталога: клиенты → проекты → задачи.
 *
 * Milestone M1 просит «простейший интерфейс со списками и формами, без
 * красоты»: задача этого экрана — доказать, что данные доходят до базы и
 * возвращаются оттуда после перезапуска. Канбан-доска, диаграмма Ганта и
 * таймер появятся на M2–M5.
 */

const column = 'flex min-h-0 flex-1 flex-col rounded-app border border-line bg-surface';
const columnHead = 'flex items-center gap-2 border-b border-line px-4 py-3';
const columnTitle = 'text-xs font-semibold uppercase tracking-wider text-ink-3';
const addButton = 'ml-auto rounded-lg border border-line px-2 py-1 text-sm hover:bg-surface-2';
const rowButton = 'rounded px-1.5 py-0.5 text-xs text-ink-3 hover:bg-surface-2 hover:text-ink';

function Empty({ text }: { text: string }): ReactElement {
  return <p className="px-4 py-8 text-center text-sm text-ink-3">{text}</p>;
}

export function CatalogPage(): ReactElement {
  const state = useCatalog();
  const [clientForm, setClientForm] = useState<{ open: boolean; row: ClientRow | null }>({
    open: false,
    row: null
  });
  const [projectForm, setProjectForm] = useState<{ open: boolean; row: ProjectRow | null }>({
    open: false,
    row: null
  });
  const [taskForm, setTaskForm] = useState<{ open: boolean; row: TaskRow | null }>({
    open: false,
    row: null
  });

  useEffect(() => {
    void state.bootstrap();
    // Загружаем один раз при появлении экрана: дальше списки обновляет сам
    // store после каждой записи.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedClient = state.clients.find((client) => client.id === state.clientId) ?? null;
  const selectedProject = state.projects.find((project) => project.id === state.projectId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {state.error !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-danger/10 px-4 py-3 text-sm">
          <span className="flex-1 text-danger">{state.error}</span>
          <button className={rowButton} onClick={state.dismissError}>
            скрыть
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-4">
        {/* ── клиенты ── */}
        <div className={column}>
          <div className={columnHead}>
            <span className={columnTitle}>Клиенты</span>
            <button className={addButton} onClick={() => setClientForm({ open: true, row: null })}>
              + клиент
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {state.clients.length === 0 ? (
              <Empty text="Пока никого. Начните с добавления клиента." />
            ) : (
              state.clients.map((client) => (
                <div
                  key={client.id}
                  onClick={() => void state.selectClient(client.id)}
                  className={`flex cursor-pointer items-center gap-2 border-b border-line px-4 py-3 last:border-b-0 ${
                    client.id === state.clientId ? 'bg-accent-soft' : 'hover:bg-surface-2'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {client.name}
                      {client.archivedAt !== null && (
                        <span className="ml-2 text-xs text-ink-3">в архиве</span>
                      )}
                    </div>
                    {client.contact !== '' && (
                      <div className="truncate text-xs text-ink-3">{client.contact}</div>
                    )}
                  </div>
                  <button
                    className={rowButton}
                    onClick={(event) => {
                      event.stopPropagation();
                      setClientForm({ open: true, row: client });
                    }}
                  >
                    изменить
                  </button>
                  <button
                    className={rowButton}
                    onClick={(event) => {
                      event.stopPropagation();
                      void state.archiveClient(client.id, client.archivedAt === null);
                    }}
                  >
                    {client.archivedAt === null ? 'в архив' : 'вернуть'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* ── проекты ── */}
        <div className={column}>
          <div className={columnHead}>
            <span className={columnTitle}>Проекты</span>
            <button
              className={addButton}
              disabled={state.clientId === null}
              onClick={() => setProjectForm({ open: true, row: null })}
            >
              + проект
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {state.clientId === null ? (
              <Empty text="Выберите клиента" />
            ) : state.projects.length === 0 ? (
              <Empty text={`У «${selectedClient?.name ?? ''}» пока нет проектов`} />
            ) : (
              state.projects.map((project) => (
                <div
                  key={project.id}
                  onClick={() => void state.selectProject(project.id)}
                  className={`flex cursor-pointer items-center gap-2 border-b border-line px-4 py-3 last:border-b-0 ${
                    project.id === state.projectId ? 'bg-accent-soft' : 'hover:bg-surface-2'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {project.name}
                      {project.archivedAt !== null && (
                        <span className="ml-2 text-xs text-ink-3">в архиве</span>
                      )}
                    </div>
                    <div className="truncate text-xs text-ink-3">
                      {BILLING_MODE_RU[project.billingMode]}
                      {project.rateMinorPerHour !== null &&
                        ` · ${formatMinor(project.rateMinorPerHour, project.currency)}/ч`}
                      {project.fixedFeeMinor !== null &&
                        ` · фикс ${formatMinor(project.fixedFeeMinor, project.currency)}`}
                    </div>
                  </div>
                  <button
                    className={rowButton}
                    onClick={(event) => {
                      event.stopPropagation();
                      setProjectForm({ open: true, row: project });
                    }}
                  >
                    изменить
                  </button>
                  <button
                    className={rowButton}
                    onClick={(event) => {
                      event.stopPropagation();
                      void state.archiveProject(project.id, project.archivedAt === null);
                    }}
                  >
                    {project.archivedAt === null ? 'в архив' : 'вернуть'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* ── задачи ── */}
        <div className={column}>
          <div className={columnHead}>
            <span className={columnTitle}>Задачи</span>
            <button
              className={addButton}
              disabled={state.projectId === null}
              onClick={() => setTaskForm({ open: true, row: null })}
            >
              + задача
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {state.projectId === null ? (
              <Empty text="Выберите проект" />
            ) : state.tasks.length === 0 ? (
              <Empty text="В проекте нет задач" />
            ) : (
              state.tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center gap-2 border-b border-line px-4 py-3 last:border-b-0 hover:bg-surface-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {task.title}
                      {task.archivedAt !== null && (
                        <span className="ml-2 text-xs text-ink-3">в архиве</span>
                      )}
                    </div>
                    <div className="truncate text-xs text-ink-3">
                      {TASK_STATUS_RU[task.status]} · {TASK_PRIORITY_RU[task.priority]}
                      {task.estimateMinutes !== null && ` · оценка ${task.estimateMinutes} мин`}
                      {task.fixedPriceMinor !== null &&
                        ` · ${formatMinor(task.fixedPriceMinor, selectedProject?.currency ?? 'RUB')}`}
                      {task.isBillable === 0 && ' · не оплачивается'}
                    </div>
                  </div>
                  <button className={rowButton} onClick={() => setTaskForm({ open: true, row: task })}>
                    изменить
                  </button>
                  <button
                    className={rowButton}
                    onClick={() => void state.archiveTask(task.id, task.archivedAt === null)}
                  >
                    {task.archivedAt === null ? 'в архив' : 'вернуть'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {clientForm.open && (
        <ClientForm initial={clientForm.row} onClose={() => setClientForm({ open: false, row: null })} />
      )}
      {projectForm.open && state.clientId !== null && (
        <ProjectForm
          clientId={state.clientId}
          initial={projectForm.row}
          onClose={() => setProjectForm({ open: false, row: null })}
        />
      )}
      {taskForm.open && state.projectId !== null && (
        <TaskForm
          projectId={state.projectId}
          initial={taskForm.row}
          onClose={() => setTaskForm({ open: false, row: null })}
        />
      )}
    </div>
  );
}
