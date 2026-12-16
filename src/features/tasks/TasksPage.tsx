import type { ReactElement } from 'react';
import { BoardPage } from '../board/BoardPage';

/** Оба представления используют один набор данных и одни фильтры. */
export function TasksPage(): ReactElement {
  return <BoardPage />;
}
