import { MoneyInput } from '@shared/ui/MoneyInput';
import { laneKey, projectBoards } from '@shared/boards';
import { RecordActions } from './Archive';
import { DateField } from '@shared/ui/Calendar';
import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import {
  Field,
  inputClass,
  plainButton,
  smallButton,
  primaryButton,
  ghostButton
} from '@shared/ui/Field';
import {
  outsideProject,
  taskPayment,
  taskPaymentNames,
  type TaskPayment
} from '@shared/project-billing';
import { toInputValue } from '@shared/money';
import {
  BILLING_MODES,
  BILLING_MODE_RU,
  TASK_PRIORITIES,
  TASK_PRIORITY_RU,
  type BillingMode,
  type ClientInput,
  type ClientRow,
  type ProjectRow,
  type ProjectPickerRow,
  type TaskPriority,
  type TaskRow,
  type TaskStatus
} from '@shared/ipc-api';
import { CURRENCY_CODES } from '@shared/money';
import { useCatalog } from '../../store/catalog';
import { TagPicker } from '../tags/TagPicker';
import { useTimer } from '../../store/timer';
import { Avatar } from '@shared/ui/Avatar';
import { contactRows, linkRows } from '@shared/client-profile';
import { prepareAvatar } from '../clients/avatar';
import { ProjectLogo } from '../projects/ProjectLogo';
import { ContactFields, ResourceFields } from '../clients/ProfileFields';

/**
 * Закрывать окно можно только после успешного сохранения: иначе при ошибке
 * (например, не заполнено название) пользователь потерял бы введённое.
 */
async function save(action: () => Promise<void>, onClose: () => void): Promise<void> {
  await action();
  if (useCatalog.getState().error === null) onClose();
}

const actionsRow = 'form-actions mt-5 flex justify-end gap-2';

function FormError(): ReactElement | null {
  const error = useCatalog((state) => state.error);
  useEffect(() => {
    useCatalog.getState().dismissError();
  }, []);
  return error ? (
    <p role="alert" className="my-3 text-sm text-danger">
      {error}
    </p>
  ) : null;
}

export function ClientForm({
  initial,
  initialTagIds = [],
  onRemoved,
  onCreated,
  onClose
}: {
  initial: ClientRow | null;
  /** Теги клиента приходят снаружи: в строке списка их уже загрузили. */
  initialTagIds?: string[];
  onCreated?: (name: string, tags: string[]) => void;
  onRemoved?: () => void;
  onClose: () => void;
}): ReactElement {
  const saveClient = useCatalog((state) => state.saveClient);
  const busy = useCatalog((state) => state.busy);
  const [name, setName] = useState(initial?.name ?? '');
  const [contact, setContact] = useState<ClientInput['contact']>(
    initial?.contacts ?? initial?.contact ?? []
  );
  const [note, setNote] = useState(initial?.note ?? '');
  const [avatar, setAvatar] = useState<string | null>(initial?.avatar ?? null);
  const [links, setLinks] = useState<ClientInput['links']>(
    initial?.resources ?? initial?.links ?? []
  );
  const [tagIds, setTagIds] = useState<string[]>(initialTagIds);
  const [tagPending, setTagPending] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const pending = busy || tagPending || preparing;

  async function chooseAvatar(file: File): Promise<void> {
    setPreparing(true);
    setAvatarError(null);
    try {
      setAvatar(await prepareAvatar(file));
    } catch {
      setAvatarError('Не удалось прочитать фото. Попробуйте другое изображение.');
    } finally {
      setPreparing(false);
    }
  }

  return (
    <Modal title={initial === null ? 'Новый клиент' : 'Клиент'} onClose={onClose}>
      <form
        onInvalid={(event) => {
          const invalid = event.currentTarget.querySelector(':invalid');
          if (invalid === event.target) invalid.scrollIntoView({ block: 'center' });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          void save(
            () =>
              saveClient(initial?.id ?? null, {
                name,
                contact,
                note: initial ? undefined : note,
                avatar,
                links,
                tagIds
              }),
            () => {
              if (initial === null) onCreated?.(name, tagIds);
              onClose();
            }
          );
        }}
      >
        <div className="mb-3 flex items-center gap-3">
          <Avatar name={name} avatar={avatar} size={56} />
          <div className="flex flex-col gap-1">
            <label
              className={
                plainButton + ' cursor-pointer text-xs focus-within:ring-2 focus-within:ring-accent'
              }
            >
              {preparing ? 'Обработка фото…' : 'Выбрать фото'}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                disabled={pending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void chooseAvatar(file);
                }}
              />
            </label>
            {avatar !== null && (
              <button
                type="button"
                className={smallButton}
                disabled={pending}
                onClick={() => {
                  setAvatar(null);
                  setAvatarError(null);
                }}
              >
                Убрать фото
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 text-xs text-ink-3">
            {avatarError ? (
              <span role="alert" className="text-danger">
                {avatarError}
              </span>
            ) : (
              'Большое фото уменьшится автоматически. Оригинал сохранится без изменений.'
            )}
          </div>
        </div>

        <Field label="Название">
          <input
            className={inputClass}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <ContactFields rows={contactRows(contact)} onChange={setContact} />
        <ResourceFields
          rows={linkRows(links)}
          previous={linkRows(initial?.resources ?? initial?.links ?? '')}
          onChange={setLinks}
        />
        <TagPicker
          scope="client"
          onPending={setTagPending}
          selected={tagIds}
          onChange={setTagIds}
        />
        {initial === null && (
          <Field label="Заметка">
            <textarea
              className={inputClass}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        )}
        <div className={actionsRow + ' items-center'}>
          {initial && (
            <RecordActions
              kind="client"
              id={initial.id}
              name={initial.name}
              onDone={onRemoved ?? onClose}
            />
          )}
          <FormError />
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={pending}>
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ProjectForm({
  clientId,
  initial,
  onRemoved,
  onCreated,
  onClose
}: {
  /** null — проект заводят вне карточки клиента, и его надо выбрать. */
  clientId: string | null;
  initial: (ProjectRow & { tags?: { id: string }[] }) | null;
  onRemoved?: () => void;
  onCreated?: (name: string, tags: string[]) => void;
  onClose: () => void;
}): ReactElement {
  const saveProject = useCatalog((state) => state.saveProject);
  const busy = useCatalog((state) => state.busy);
  const [client, setClient] = useState(initial?.clientId ?? clientId ?? '');
  const [tagPending, setTagPending] = useState(false);
  const [tagIds, setTagIds] = useState(() => initial?.tags?.map((tag) => tag.id) ?? []);
  const [newClient, setNewClient] = useState(false);
  const defaults = useTimer((state) => state.settings);
  const [clientOptions, setClientOptions] = useState<ClientRow[]>([]);

  useEffect(() => {
    if (clientId !== null || initial !== null || newClient) return;
    void api()
      .clients.list()
      .then((list) => setClientOptions(list.filter((row) => row.archivedAt === null)))
      .catch(() => setClientOptions([]));
  }, [clientId, initial, newClient]);
  const [name, setName] = useState(initial?.name ?? '');
  const [logo, setLogo] = useState<string | null>(initial?.logo ?? null);
  const [logoError, setLogoError] = useState('');
  const [preparingLogo, setPreparingLogo] = useState(false);
  const pending = busy || tagPending || preparingLogo;
  async function loadLogo(file: File) {
    setPreparingLogo(true);
    setLogoError('');
    try {
      setLogo(await prepareAvatar(file, 'contain'));
    } catch {
      setLogoError(
        file.size > 16 * 1024 * 1024
          ? 'Выберите файл до 16 МБ.'
          : 'Не удалось открыть логотип. Попробуйте другое изображение.'
      );
    } finally {
      setPreparingLogo(false);
    }
  }
  const [note, setNote] = useState(initial?.note ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? defaults?.defaultCurrency ?? 'RUB');
  const [billingMode, setBillingMode] = useState<BillingMode>(initial?.billingMode ?? 'hourly');
  const [rate, setRate] = useState(toInputValue(initial?.rateMinorPerHour, currency));
  const [fixedFee, setFixedFee] = useState(toInputValue(initial?.fixedFeeMinor, currency));
  const [hours, setHours] = useState(
    initial?.plannedMinutes ? String(initial.plannedMinutes / 60) : ''
  );
  const [budget, setBudget] = useState(toInputValue(initial?.budgetMinor, currency));
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? '');

  return (
    <Modal title={initial === null ? 'Новый проект' : 'Проект'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          void save(
            () =>
              saveProject(initial?.id ?? null, {
                clientId: client,
                logo,
                tagIds,
                name,
                note,
                currency,
                billingMode,
                rate,
                fixedFee,
                budget,
                plannedMinutes: hours ? Math.round(Number(hours.replace(',', '.')) * 60) : null,
                startsOn: startsOn || null,
                endsOn: endsOn || null
              }),
            () => {
              if (initial === null) onCreated?.(name, tagIds);
              onClose();
            }
          );
        }}
      >
        {clientId === null && initial === null && (
          <>
            <Field label="Клиент">
              <select
                required
                className={inputClass}
                value={client}
                onChange={(e) => setClient(e.target.value)}
              >
                <option value="">— выберите клиента —</option>
                {clientOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              className="mb-3 text-sm text-accent"
              onClick={() => setNewClient(true)}
            >
              + Создать клиента
            </button>
          </>
        )}

        <div className="project-logo-editor">
          <ProjectLogo name={name} logo={logo} size={50} />
          <div>
            <label
              className={
                plainButton +
                ' inline-flex cursor-pointer text-xs focus-within:ring-2 focus-within:ring-accent'
              }
            >
              {preparingLogo ? 'Обработка…' : logo ? 'Заменить логотип' : 'Выбрать логотип'}
              <input
                type="file"
                accept="image/*"
                aria-label="Файл логотипа проекта"
                className="sr-only"
                disabled={pending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void loadLogo(file);
                }}
              />
            </label>
            {logo && (
              <button
                type="button"
                className={smallButton}
                disabled={pending}
                onClick={() => {
                  setLogo(null);
                  setLogoError('');
                }}
              >
                Убрать логотип
              </button>
            )}
            {logoError ? (
              <p role="alert" className="mt-1 text-xs text-danger">
                {logoError}
              </p>
            ) : (
              <p className="mt-1 text-xs text-ink-3">
                Файл на компьютере. Без логотипа будут инициалы.
              </p>
            )}
          </div>
        </div>
        <Field label="Название">
          <input
            className={inputClass}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Валюта">
            <select
              className={inputClass}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Способ расчёта">
            <select
              className={inputClass}
              aria-label="Способ расчёта"
              value={billingMode}
              onChange={(e) => setBillingMode(e.target.value as BillingMode)}
            >
              {BILLING_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {BILLING_MODE_RU[mode]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-x-3">
          {billingMode !== 'hourly' && (
            <Field
              label={billingMode === 'mixed' ? 'Базовая стоимость' : 'Стоимость проекта'}
              hint="При завершении проекта"
            >
              <MoneyInput
                code={currency}
                value={fixedFee}
                onChange={setFixedFee}
                required={billingMode === 'fixed'}
              />
            </Field>
          )}
          {billingMode === 'fixed' ? (
            <Field label="План работы, ч" hint="Необязательно">
              <input
                className={inputClass}
                inputMode="decimal"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            </Field>
          ) : (
            <>
              <Field
                label={billingMode === 'mixed' ? 'Ставка за доп. час' : 'Ставка за час'}
                hint="Если пусто, из настроек"
              >
                <MoneyInput code={currency} value={rate} onChange={setRate} />
              </Field>
              <Field label="Предел бюджета" hint="Общий, без остановки работ">
                <MoneyInput code={currency} value={budget} onChange={setBudget} />
              </Field>
            </>
          )}
        </div>
        {billingMode !== 'hourly' && (
          <p className="mb-3 text-xs text-ink-2">
            {billingMode === 'fixed'
              ? 'Часы по всем задачам входят в стоимость проекта.'
              : 'Укажите для каждой задачи, входит ли она в базовую стоимость. Время без задачи оплачивается по ставке.'}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Начало">
            <DateField label="Начало проекта" value={startsOn} onChange={setStartsOn} optional />
          </Field>
          <Field label="Срок">
            <DateField
              label="Срок проекта"
              value={endsOn}
              onChange={setEndsOn}
              optional
              min={startsOn}
            />
          </Field>
        </div>

        <TagPicker
          scope="project"
          selected={tagIds}
          onChange={setTagIds}
          onPending={setTagPending}
        />
        <Field label="Заметка">
          <textarea
            className={inputClass}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>

        <FormError />
        <div className={actionsRow}>
          {initial && (
            <RecordActions
              kind="project"
              id={initial.id}
              name={initial.name}
              onDone={onRemoved ?? onClose}
            />
          )}
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={pending}>
            Сохранить
          </button>
        </div>
      </form>
      {newClient && (
        <ClientForm
          initial={null}
          onClose={() => {
            setNewClient(false);
            const id = useCatalog.getState().clientId;
            if (id && !clientOptions.some((row) => row.id === id)) setClient(id);
          }}
        />
      )}
    </Modal>
  );
}

export function TaskForm({
  projectId: defaultProject,
  initial,
  defaultStatus = 'todo',
  defaultBoardId = 'main',
  defaultLaneId,
  defaultTag,
  allowProjectChoice = false,
  onSaved,
  onCreated,
  onClose
}: {
  projectId: string | null;
  defaultStatus?: TaskStatus;
  defaultBoardId?: string;
  defaultLaneId?: string;
  defaultTag?: string | null;
  allowProjectChoice?: boolean;
  onCreated?: (task: TaskRow) => void;
  onSaved?: (input: {
    boardId: string;
    status: TaskStatus;
    plannedFrom: string | null;
    projectId: string;
    tagIds?: string[];
    isBillable: boolean;
    title: string;
  }) => void;
  initial: TaskRow | null;
  onClose: () => void;
}): ReactElement {
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [projectId, setProjectId] = useState(defaultProject ?? '');
  const [tagPending, setTagPending] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [tagIds, setTagIds] = useState<string[] | undefined>(() => {
    if (initial === null) return defaultTag ? [defaultTag] : [];
    if ('tags' in initial && Array.isArray(initial.tags))
      return initial.tags.map((t: { id: string }) => t.id);
    return undefined;
  });
  const chooseProject = initial === null && allowProjectChoice;
  useEffect(() => {
    if (newProject) return;
    let active = true;
    void api()
      .projects.listAll()
      .then((rows) => {
        if (!active) return;
        setProjects(rows);
        setProjectError('');
        setProjectId((id) =>
          rows.some((row) => row.id === id) ? id : rows.length === 1 ? rows[0]!.id : ''
        );
      })
      .catch(() => {
        if (active) setProjectError('Не удалось получить проекты. Откройте форму ещё раз.');
      });
    return () => {
      active = false;
    };
  }, [newProject]);
  const saveTask = useCatalog((state) => state.saveTask);
  const busy = useCatalog((state) => state.busy);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [boardId, selectBoard] = useState(initial?.boardId ?? defaultBoardId);
  const [laneId, selectLane] = useState(
    initial ? laneKey(initial) : (defaultLaneId ?? defaultStatus)
  );
  const [priority, setPriority] = useState<TaskPriority>(initial?.priority ?? 'normal');
  const project = projects.find((row) => row.id === projectId);
  const boards = projectBoards(project?.boards);
  const board = boards.find((b) => b.id === boardId) ?? boards[0]!;
  const lane =
    board.lanes.find((l) => l.id === laneId) ??
    board.lanes.find((l) => l.id === (initial?.status ?? defaultStatus))!;
  const status = lane.status;
  const [selection, setSelection] = useState<TaskPayment | null>(null);
  const mode = project?.billingMode ?? 'hourly';
  const choices: TaskPayment[] =
    mode === 'mixed'
      ? ['included', 'hourly', 'fixed', 'free']
      : mode === 'fixed'
        ? ['included', 'free']
        : ['hourly', 'free'];
  const payment =
    selection ??
    (initial
      ? taskPayment(mode, initial)
      : mode === 'fixed' || (mode === 'mixed' && project?.fixedFeeMinor)
        ? 'included'
        : 'hourly');
  const isBillable = payment !== 'free';
  const [estimate, setEstimate] = useState(
    initial?.estimateMinutes === null || initial?.estimateMinutes === undefined
      ? ''
      : String(initial.estimateMinutes)
  );
  const [fixedPrice, setFixedPrice] = useState(toInputValue(initial?.fixedPriceMinor));
  const [plannedFrom, setPlannedFrom] = useState(initial?.plannedFrom ?? '');
  const [plannedTo, setPlannedTo] = useState(initial?.plannedTo ?? '');

  return (
    <Modal title={initial === null ? 'Новая задача' : 'Задача'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || tagPending) return;
          void save(
            () =>
              saveTask(
                initial?.id ?? null,
                {
                  projectId,
                  tagIds,
                  title,
                  description,
                  status,
                  boardId: board.id,
                  laneId: lane.id,
                  priority,
                  isBillable,
                  estimateMinutes: estimate.trim() === '' ? null : Number(estimate),
                  fixedPrice: payment === 'fixed' ? fixedPrice : '',
                  includedInFee: payment === 'included',
                  plannedFrom: plannedFrom || null,
                  plannedTo: plannedTo || null
                },
                onCreated
              ),
            () => {
              onSaved?.({
                status,
                boardId: board.id,
                projectId,
                tagIds,
                isBillable,
                title,
                plannedFrom: plannedFrom || null
              });
              onClose();
            }
          );
        }}
      >
        <Field label="Название">
          <input
            required
            placeholder="Что нужно сделать?"
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </Field>

        {chooseProject && (
          <div className="mb-3">
            <Field label="Проект">
              <select
                required
                value={projectId}
                className={inputClass}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  selectBoard('main');
                  selectLane(defaultStatus);
                  setSelection(null);
                  setFixedPrice('');
                }}
              >
                <option value="">
                  {projects.length ? 'Выберите проект' : 'Сначала создайте проект'}
                </option>
                {projects.map((row) => (
                  <option value={row.id} key={row.id}>
                    {row.clientName} · {row.name}
                  </option>
                ))}
              </select>
            </Field>
            {projectError && (
              <p role="alert" className="text-sm text-danger">
                {projectError}
              </p>
            )}
            <button
              type="button"
              className="text-sm text-accent"
              onClick={() => setNewProject(true)}
            >
              + Создать проект
            </button>
          </div>
        )}
        {boards.length > 1 && (
          <Field label="Доска">
            <select
              className={inputClass}
              aria-label="Доска задачи"
              value={board.id}
              onChange={(event) => {
                selectBoard(event.target.value);
                selectLane(status);
              }}
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Статус">
            <select
              className={inputClass}
              aria-label="Колонка задачи"
              value={lane.id}
              onChange={(e) => selectLane(e.target.value)}
            >
              {board.lanes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Приоритет">
            <select
              className={inputClass}
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
            >
              {TASK_PRIORITIES.map((value) => (
                <option key={value} value={value}>
                  {TASK_PRIORITY_RU[value]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {project && (
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Field label="Оплата задачи">
              <select
                aria-label="Оплата задачи"
                className={inputClass}
                value={payment}
                onChange={(event) => setSelection(event.target.value as TaskPayment)}
              >
                {choices.map((option) => (
                  <option key={option} value={option}>
                    {taskPaymentNames[option]}
                  </option>
                ))}
              </select>
            </Field>
            {payment === 'fixed' ? (
              <Field
                label={`Цена задачи, ${project.currency}`}
                hint="Начисляется один раз в «Готово»"
              >
                <MoneyInput
                  code={project.currency}
                  value={fixedPrice}
                  onChange={setFixedPrice}
                  required
                />
              </Field>
            ) : (
              <p className="self-center text-xs text-ink-2">
                {payment === 'included'
                  ? 'Время учитывается без доплаты.'
                  : payment === 'free'
                    ? 'Учитывается только время.'
                    : 'Начисление за каждый оплачиваемый отрезок.'}
              </p>
            )}
          </div>
        )}
        <details className="task-details" open={initial !== null}>
          <summary>Оценка и даты плана</summary>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Оценка, минут">
              <input
                type="number"
                min={0}
                className={inputClass}
                value={estimate}
                onChange={(e) => setEstimate(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="План с" hint="заполните обе даты или оставьте их пустыми">
              <DateField
                label="Начало задачи"
                value={plannedFrom}
                onChange={setPlannedFrom}
                optional
              />
            </Field>
            <Field label="План по">
              <DateField
                label="Окончание задачи"
                value={plannedTo}
                onChange={setPlannedTo}
                optional
                min={plannedFrom}
              />
            </Field>
          </div>
        </details>
        {project && outsideProject(project.startsOn, project.endsOn, plannedFrom, plannedTo) && (
          <p className="mb-3 text-xs text-danger">
            Даты задачи выходят за сроки проекта. Можно сохранить.
          </p>
        )}
        {tagIds !== undefined && (
          <TagPicker
            scope="task"
            onPending={setTagPending}
            selected={tagIds}
            onChange={setTagIds}
          />
        )}
        <Field label="Описание">
          <textarea
            className={inputClass}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        <FormError />
        <div className={actionsRow}>
          {initial && (
            <RecordActions kind="task" id={initial.id} name={initial.title} onDone={onClose} />
          )}
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={busy || tagPending || !project}>
            Сохранить
          </button>
        </div>
      </form>
      {newProject && (
        <ProjectForm
          initial={null}
          clientId={null}
          onClose={() => {
            setNewProject(false);
            const id = useCatalog.getState().projectId;
            if (id && !projects.some((row) => row.id === id)) setProjectId(id);
          }}
        />
      )}
    </Modal>
  );
}
