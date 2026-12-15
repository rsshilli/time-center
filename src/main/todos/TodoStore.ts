import type { DatabaseSync } from "node:sqlite";
import { withSend } from "../../shared/sends";
import { type NewTodo, TODO_SECTIONS, type Todo, type TodoLayout, type TodoSent } from "../../shared/ipc";
import { descendantIds, shownOpen } from "../../shared/todoTree";

/**
 * The todos table (migrations 13, 16, 22 and the TODO tree's): your TODO list, a tree. Each item sits under
 * another (parent_id) or at the top level of its section (Work or Personal); items beside each other keep your
 * order (position). Done items sort after the rest, most recently done first. An item with a reminder
 * (remind_at) is hidden until it's due, with everything under it.
 */
export class TodoStore {
  /** @param db The open database. */
  constructor(private readonly db: DatabaseSync) {}

  /**
   * The whole list.
   * @returns Items to do in your order, then done items, most recently done first.
   */
  listTodos(): Todo[] {
    const rows = this.db
      .prepare("SELECT * FROM todos ORDER BY done_at IS NOT NULL, done_at DESC, position, id")
      .all() as Record<string, unknown>[];
    return rows.map(toTodo);
  }

  /**
   * One item.
   * @param id The item.
   * @returns It, or null when there's no such item.
   */
  getTodo(id: number): Todo | null {
    const row = this.db.prepare("SELECT * FROM todos WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? toTodo(row) : null;
  }

  /**
   * Adds an item at the top of the list.
   * @param todo Its text and the call it came from.
   * @param now When it was added.
   * @returns Its id.
   */
  addTodo(todo: NewTodo, now: number): number {
    const parent = todo.parentId === undefined || todo.parentId === null ? null : this.getTodo(todo.parentId);
    if (parent && parent.doneAt !== null) {
      throw new Error("The item to put it under is done.");
    }
    if (todo.parentId !== undefined && todo.parentId !== null && !parent) {
      throw new Error("The item to put it under is no longer on your list.");
    }
    const result = this.db
      .prepare(
        `INSERT INTO todos (markdown, section, parent_id, position, created_at, source_recording_id, source_title, source_said_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        todo.markdown,
        parent?.section ?? todo.section,
        parent?.id ?? null,
        this.topPosition() - 1,
        new Date(now).toISOString(),
        todo.source?.recordingId ?? null,
        todo.source?.title ?? null,
        todo.source ? new Date(todo.source.saidAt).toISOString() : null,
      );
    return Number(result.lastInsertRowid);
  }

  /**
   * Replaces an item's text.
   * @param id The item.
   * @param markdown The new text.
   */
  updateTodo(id: number, markdown: string): void {
    this.assertChanged(this.db.prepare("UPDATE todos SET markdown = ? WHERE id = ?").run(markdown, id).changes);
  }

  /**
   * Ticks or unticks an item. Ticking one takes everything still to do under it to Done with it. Unticking brings
   * back the items that went with it (not ones you'd ticked before) to the top of where it sat; if the item it was
   * under is done, it comes back at the top level.
   * @param id The item.
   * @param done Whether it's done.
   * @param now When.
   */
  setDone(id: number, done: boolean, now: number): void {
    const todo = this.getTodo(id);
    if (!todo) {
      throw new Error("That item is no longer on your list.");
    }
    if (done && todo.doneAt !== null) {
      // Ticking again would give it a new done time, and unticking it would then leave behind what went with it.
      return;
    }
    const all = this.listTodos();
    const branch = descendantIds(all, id).map((childId) => all.find((item) => item.id === childId) as Todo);
    this.inTransaction(() => {
      if (done) {
        const at = new Date(now).toISOString();
        this.db.prepare("UPDATE todos SET done_at = ?, remind_at = NULL WHERE id = ?").run(at, id);
        // Items going along with it keep their own reminders, so unticking the branch brings them back as they were.
        const tickInside = this.db.prepare("UPDATE todos SET done_at = ? WHERE id = ?");
        branch.filter((item) => item.doneAt === null).forEach((item) => tickInside.run(at, item.id));
        return;
      }
      const wentWith = branch.filter((item) => item.doneAt !== null && item.doneAt === todo.doneAt);
      wentWith.forEach((item) => this.db.prepare("UPDATE todos SET done_at = NULL WHERE id = ?").run(item.id));
      this.db.prepare("UPDATE todos SET done_at = NULL WHERE id = ?").run(id);
      this.putBack(id);
    });
  }

  /**
   * Saves the tree of items still to do, as dragged: each item's section, the item it's under and its order.
   * @param layout Every item showing, each once, each after the item it's under (in the same section).
   * @param now The time now, to tell which items are hidden waiting on a reminder (those may be left out).
   */
  arrange(layout: TodoLayout, now: number): void {
    const places = TODO_SECTIONS.flatMap((section) => layout[section].map((place) => ({ ...place, section })));
    const ids = places.map((place) => place.id);
    const all = this.listTodos();
    const openIds = all.filter((todo) => todo.doneAt === null).map((todo) => todo.id);
    const shown = shownOpen(all, now).map((todo) => todo.id);
    const parentsFirst = TODO_SECTIONS.every((section) =>
      layout[section].every((place, index) => place.parentId === null || layout[section].slice(0, index).some((earlier) => earlier.id === place.parentId)),
    );
    const same = new Set(ids).size === ids.length && ids.every((id) => openIds.includes(id)) && shown.every((id) => ids.includes(id));
    if (!same || !parentsFirst) {
      throw new Error("The list changed while you were dragging; try again.");
    }
    const update = this.db.prepare("UPDATE todos SET section = ?, parent_id = ?, position = ? WHERE id = ?");
    this.inTransaction(() => {
      for (const section of TODO_SECTIONS) {
        layout[section].forEach((place, index) => update.run(section, place.parentId, index, place.id));
      }
      this.followParents();
    });
  }

  /**
   * Deletes an item. Anything under it moves up to where it sat, so deleting a project never deletes its work.
   * @param id The item.
   */
  deleteTodo(id: number): void {
    const todo = this.getTodo(id);
    if (!todo) {
      throw new Error("That item is no longer on your list.");
    }
    this.inTransaction(() => {
      this.db.prepare("UPDATE todos SET parent_id = ? WHERE parent_id = ?").run(todo.parentId, id);
      this.db.prepare("DELETE FROM todos WHERE id = ?").run(id);
    });
  }

  /** Deletes every done item. */
  clearDone(): void {
    this.db.prepare("DELETE FROM todos WHERE done_at IS NOT NULL").run();
  }

  /**
   * Records where an item was sent, such as the Jira ticket made from it. Sending again to the same place
   * replaces the earlier entry, so each place shows once.
   * @param id The item.
   * @param sent Where it went.
   */
  addSent(id: number, sent: TodoSent): void {
    const todo = this.getTodo(id);
    if (!todo) {
      throw new Error("That item is no longer on your list.");
    }
    this.db.prepare("UPDATE todos SET sent = ? WHERE id = ?").run(JSON.stringify(withSend(todo.sent, sent)), id);
  }

  /**
   * Sets when "Remind me later" brings an item back, or (at null) brings it back now, to the top of its section.
   * @param id The item.
   * @param at When, or null.
   */
  setReminder(id: number, at: number | null): void {
    const changes =
      at === null
        ? this.db.prepare("UPDATE todos SET remind_at = NULL WHERE id = ? AND done_at IS NULL").run(id).changes
        : this.db.prepare("UPDATE todos SET remind_at = ? WHERE id = ? AND done_at IS NULL").run(new Date(at).toISOString(), id).changes;
    this.assertChanged(changes);
    if (at === null) {
      this.putBack(id);
    }
  }

  /**
   * Brings back every item whose reminder is due: clears the reminder and puts it at the top of its section.
   * @param now The time now.
   * @returns The items brought back, as they are now.
   */
  bringBackDue(now: number): Todo[] {
    const due = (this.db.prepare("SELECT id, remind_at FROM todos WHERE done_at IS NULL AND remind_at IS NOT NULL").all() as { id: number; remind_at: string }[])
      .filter((row) => Date.parse(row.remind_at) <= now)
      .map((row) => Number(row.id));
    for (const id of due) {
      this.setReminder(id, null);
    }
    return due.map((id) => this.getTodo(id)).filter((todo): todo is Todo => todo !== null);
  }

  /**
   * Puts an item that's showing again at the top of the items beside it. If the item it was under is done or gone,
   * it moves to the top level; otherwise it takes that item's section (which may have changed while it was away).
   * @param id The item.
   */
  private putBack(id: number): void {
    const todo = this.getTodo(id) as Todo;
    const parent = todo.parentId === null ? null : this.getTodo(todo.parentId);
    const keep = parent !== null && parent.doneAt === null;
    this.db
      .prepare("UPDATE todos SET position = ?, parent_id = ?, section = ? WHERE id = ?")
      .run(this.topPosition() - 1, keep ? parent.id : null, keep ? parent.section : todo.section, id);
    this.followParents();
  }

  /**
   * Gives every item still to do the section of the item it's under, so a branch moves as one, including items
   * hidden waiting on a reminder that a drag couldn't name.
   */
  private followParents(): void {
    for (let pass = 0; pass < 100; pass++) {
      const moved = this.db
        .prepare(
          `UPDATE todos SET section = (SELECT parent.section FROM todos parent WHERE parent.id = todos.parent_id)
            WHERE parent_id IS NOT NULL AND done_at IS NULL
              AND section <> (SELECT parent.section FROM todos parent WHERE parent.id = todos.parent_id)`,
        )
        .run().changes;
      if (Number(moved) === 0) {
        return;
      }
    }
  }

  /**
   * Runs changes so they all happen or none do.
   * @param change The changes.
   */
  private inTransaction(change: () => void): void {
    this.db.exec("BEGIN");
    try {
      change();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * The smallest position in use, so a new item can go above it.
   * @returns It, or 0 when the list is empty.
   */
  private topPosition(): number {
    const row = this.db.prepare("SELECT MIN(position) AS top FROM todos").get() as { top: number | null };
    return row.top === null ? 0 : Number(row.top);
  }

  /**
   * Fails when a change touched no item, so a stale window hears the item is gone.
   * @param changes Rows changed.
   */
  private assertChanged(changes: number | bigint): void {
    if (Number(changes) === 0) {
      throw new Error("That item is no longer on your list.");
    }
  }
}

/**
 * Turns a row into an item.
 * @param row The row.
 * @returns The item.
 */
function toTodo(row: Record<string, unknown>): Todo {
  return {
    id: Number(row.id),
    markdown: String(row.markdown),
    section: row.section === "personal" ? "personal" : "work",
    parentId: row.parent_id === null || row.parent_id === undefined ? null : Number(row.parent_id),
    createdAt: Date.parse(String(row.created_at)),
    doneAt: row.done_at === null ? null : Date.parse(String(row.done_at)),
    source:
      row.source_title === null
        ? null
        : {
            recordingId: row.source_recording_id === null ? null : Number(row.source_recording_id),
            title: String(row.source_title),
            saidAt: Date.parse(String(row.source_said_at)),
          },
    sent: parseSent(String(row.sent)),
    remindAt: row.remind_at === null || row.remind_at === undefined ? null : Date.parse(String(row.remind_at)),
  };
}

/**
 * Reads the saved list of places an item was sent, treating a damaged one as empty.
 * @param json The column's text.
 * @returns The list.
 */
function parseSent(json: string): TodoSent[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as TodoSent[]) : [];
  } catch {
    return [];
  }
}
