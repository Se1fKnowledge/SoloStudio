import { create } from 'zustand';

/**
 * Помним выбор до закрытия окна. В памяти остаются только параметры экрана,
 * а записи перечитываются при возвращении на вкладку. Для вложенных экранов
 * ключом служит проект, поэтому их выбор не влияет на общий список.
 */
export function createScreenState<T>(initial: T) {
  const useValues = create<Record<string, T>>(() => ({}));
  return function useScreenState(key = 'global') {
    const value = useValues((values) => values[key] ?? initial);
    return [value, (next: T, target = key) => useValues.setState({ [target]: next })] as const;
  };
}
