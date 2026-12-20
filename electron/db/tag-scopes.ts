import type Database from 'better-sqlite3';
import { newId } from '../services/ids';
import { TAG_SCOPES } from '../../src/shared/ipc-api';

/**
 * В старых базах один ID мог использоваться в разных каталогах. Оригинал
 * остаётся у отрезков времени, для остальных назначений копируется только тег.
 * При повторном запуске и восстановлении новой копии перенос не требуется.
 */
export function splitLegacyTags(db: Database.Database): void {
  const legacy = db.prepare('SELECT id FROM tags WHERE scope IS NULL').all() as { id: string }[];
  if (!legacy.length) return;
  db.transaction(() => {
    const assign = db.prepare('UPDATE tags SET scope = ? WHERE id = ?');
    const copy = db.prepare(
      'INSERT INTO tags(id,scope,name,colour,outlined,created_at) SELECT ?,?,name,colour,outlined,created_at FROM tags WHERE id = ?'
    );
    const links = [...TAG_SCOPES].reverse().map((scope) => ({
      scope,
      used: db.prepare('SELECT 1 FROM ' + scope + '_tags WHERE tag_id = ? LIMIT 1'),
      move: db.prepare('UPDATE ' + scope + '_tags SET tag_id = ? WHERE tag_id = ?')
    }));
    for (const { id } of legacy) {
      const [first, ...others] = links.filter((link) => link.used.get(id));
      assign.run(first?.scope ?? 'task', id);
      for (const link of others) {
        const clone = newId('tag');
        copy.run(clone, link.scope, id);
        link.move.run(clone, id);
      }
    }
  })();
}
