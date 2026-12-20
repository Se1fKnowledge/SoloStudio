import type { ReactElement } from 'react';
import { Icon } from './Icon';

type Action = { onClick: () => void; label: string };
export function BackButton({ onClick, label }: Action): ReactElement {
  return (
    <button type="button" className="studio-back" onClick={onClick}>
      <Icon name="back" size={16} />
      {label}
    </button>
  );
}
export function EditButton({
  onClick,
  label,
  compact = false
}: Action & { compact?: boolean }): ReactElement {
  return (
    <button
      type="button"
      className="studio-edit"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon name="edit" size={15} />
      {!compact && 'Изменить'}
    </button>
  );
}
export function AddRow({ onClick, label }: Action): ReactElement {
  return (
    <button type="button" className="studio-add-row" onClick={onClick}>
      <Icon name="plus" size={16} />
      {label}
    </button>
  );
}
export function Arrow({
  forward = false,
  label,
  onClick
}: Action & { forward?: boolean }): ReactElement {
  return (
    <button
      type="button"
      className="studio-arrow"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Icon name={forward ? 'right' : 'left'} size={18} />
    </button>
  );
}
