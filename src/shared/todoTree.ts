import { TODO_SECTIONS, type Todo, type TodoLayout, type TodoPlace, type TodoSection } from "./ipc";

/** One item in the TODO tree, with the items under it in their order. */
export interface TreeNode<T> {
  item: T;
  children: TreeNode<T>[];
}

/** Where a dragged item is let go: before, after or inside an item, or (target null) at a section's top or end. */
export interface TodoDrop {
  section: TodoSection;
  target: number | null;
  /** Before or after the target among its siblings, or inside it as its last sub-item; with no target, "before" is the section's top. */
  where: "before" | "after" | "inside";
}

/**
 * Builds the tree from a flat list, keeping the list's order among siblings. An item whose parent isn't in the list
 * (done, hidden by a reminder, or deleted) is shown at the top level, so nothing ever goes missing.
 * @param items The items, in order.
 * @returns The top-level nodes.
 */
export function buildForest<T extends { id: number; parentId: number | null }>(items: readonly T[]): TreeNode<T>[] {
  const nodes = new Map(items.map((item) => [item.id, { item, children: [] as TreeNode<T>[] }]));
  const roots: TreeNode<T>[] = [];
  for (const item of items) {
    const node = nodes.get(item.id) as TreeNode<T>;
    const parent = item.parentId === null ? undefined : nodes.get(item.parentId);
    if (parent && parent !== node && !isInside(parent, node)) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

/** One row of the tree as the list draws it: the item, how deep it sits, and how many items are right under it. */
export interface TreeRow<T> {
  item: T;
  depth: number;
  childCount: number;
}

/**
 * The tree as rows top to bottom, leaving out what's under a folded item.
 * @param roots The top-level nodes.
 * @param folded Whether an item is folded shut.
 * @param depth How deep the given nodes sit.
 * @returns The rows.
 */
export function treeRows<T extends { id: number }>(roots: TreeNode<T>[], folded: (id: number) => boolean, depth = 0): TreeRow<T>[] {
  return roots.flatMap((node) => [
    { item: node.item, depth, childCount: node.children.length },
    ...(folded(node.item.id) ? [] : treeRows(node.children, folded, depth + 1)),
  ]);
}

/**
 * The items still to do that the list shows: not done, not waiting on a reminder, and not under an item that is
 * waiting (a branch waits with its top item).
 * @param todos Every item.
 * @param now The time now.
 * @returns Them, in the given order.
 */
export function shownOpen(todos: readonly Todo[], now: number): Todo[] {
  const byId = new Map(todos.map((todo) => [todo.id, todo]));
  return todos.filter((todo) => {
    const seen = new Set<number>();
    for (let at: Todo | undefined = todo; at && !seen.has(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) {
      seen.add(at.id);
      if (at.doneAt !== null || (at.remindAt !== null && at.remindAt > now)) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Every item under an item, at any depth.
 * @param items The items.
 * @param id The item.
 * @returns Their ids.
 */
export function descendantIds(items: readonly { id: number; parentId: number | null }[], id: number): number[] {
  const found: number[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const item of items) {
      if (item.parentId === parent && item.id !== id && !found.includes(item.id)) {
        found.push(item.id);
        queue.push(item.id);
      }
    }
  }
  return found;
}

/**
 * The layout the window sends to save: each section's tree written out top to bottom.
 * @param todos The items shown, in order.
 * @returns The layout.
 */
export function layoutOf(todos: readonly Todo[]): TodoLayout {
  return Object.fromEntries(
    TODO_SECTIONS.map((section) => [section, writeOut(buildForest(todos.filter((todo) => todo.section === section)).map(toPlaces))]),
  ) as TodoLayout;
}

/**
 * The new layout after dragging an item (with everything under it) somewhere. Dropping an item into its own branch
 * does nothing.
 * @param layout The current layout.
 * @param moved The dragged item.
 * @param drop Where it was let go.
 * @returns The new layout, or the same object when nothing moved.
 */
export function moveInLayout(layout: TodoLayout, moved: number, drop: TodoDrop): TodoLayout {
  const forests = Object.fromEntries(TODO_SECTIONS.map((section) => [section, buildForest(layout[section])])) as Record<TodoSection, TreeNode<TodoPlace>[]>;
  const from = TODO_SECTIONS.map((section) => findNode(forests[section], moved)).find((spot) => spot !== null);
  if (!from || drop.target === moved || (drop.target !== null && findNode([from.node], drop.target))) {
    return layout;
  }
  from.siblings.splice(from.siblings.indexOf(from.node), 1);
  const roots = forests[drop.section];
  if (drop.target === null) {
    roots.splice(drop.where === "before" ? 0 : roots.length, 0, from.node);
  } else {
    const to = findNode(roots, drop.target);
    if (!to) {
      return layout;
    }
    if (drop.where === "inside") {
      to.node.children.push(from.node);
    } else {
      to.siblings.splice(to.siblings.indexOf(to.node) + (drop.where === "after" ? 1 : 0), 0, from.node);
    }
  }
  const next = Object.fromEntries(TODO_SECTIONS.map((section) => [section, writeOut(forests[section].map(reparent(null)))])) as TodoLayout;
  return JSON.stringify(next) === JSON.stringify(layout) ? layout : next;
}

/**
 * Whether one node sits somewhere inside another.
 * @param node The node that might be inside.
 * @param outer The node that might hold it.
 * @returns Whether it does.
 */
function isInside<T>(node: TreeNode<T>, outer: TreeNode<T>): boolean {
  return outer.children.some((child) => child === node || isInside(node, child));
}

/**
 * A node of the layout's tree from a node of items.
 * @param node The node.
 * @returns It as places.
 */
function toPlaces(node: TreeNode<Todo>): TreeNode<TodoPlace> {
  return { item: { id: node.item.id, parentId: node.item.parentId }, children: node.children.map(toPlaces) };
}

/**
 * Sets each node's parent to the node it now sits under.
 * @param parentId The parent of the nodes given.
 * @returns A function that does it for one node and those under it.
 */
function reparent(parentId: number | null): (node: TreeNode<TodoPlace>) => TreeNode<TodoPlace> {
  return (node) => ({ item: { id: node.item.id, parentId }, children: node.children.map(reparent(node.item.id)) });
}

/**
 * A tree written out top to bottom, each item before the items under it.
 * @param roots The top-level nodes.
 * @returns The places.
 */
function writeOut(roots: TreeNode<TodoPlace>[]): TodoPlace[] {
  return roots.flatMap((node) => [node.item, ...writeOut(node.children)]);
}

/**
 * Finds an item's node and the list of siblings it sits in.
 * @param roots Where to look.
 * @param id The item.
 * @returns Its node and siblings, or null when it isn't there.
 */
function findNode(roots: TreeNode<TodoPlace>[], id: number): { node: TreeNode<TodoPlace>; siblings: TreeNode<TodoPlace>[] } | null {
  for (const node of roots) {
    if (node.item.id === id) {
      return { node, siblings: roots };
    }
    const inner = findNode(node.children, id);
    if (inner) {
      return inner;
    }
  }
  return null;
}
