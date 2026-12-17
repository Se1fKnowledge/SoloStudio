import type { ReactElement } from 'react';
import { BoardPage } from '../board/BoardPage';

/** У доски и списка общие задачи и независимые условия отбора. */
export function TasksPage(): ReactElement {
  return <BoardPage />;
}
