import type { Todo, TodoLayout } from "../../src/shared/ipc";
import { buildForest, descendantIds, layoutOf, moveInLayout, shownOpen, treeRows } from "../../src/shared/todoTree";

/**
 * An item with only what the tree reads.
 * @param id Its id.
 * @param parentId The item it's under.
 * @param extra Anything else to set.
 * @returns The item.
 */
function todo(id: number, parentId: number | null, extra: Partial<Todo> = {}): Todo {
  return { id, parentId, markdown: `item ${id}`, section: "work", createdAt: 0, doneAt: null, source: null, sent: [], remindAt: null, ...extra };
}

/**
 * The tree as nested ids, easy to compare.
 * @param items The items.
 * @returns [id, children] pairs.
 */
function shape(items: Todo[]): unknown[] {
  const draw = (nodes: ReturnType<typeof buildForest<Todo>>): unknown[] => nodes.map((node) => (node.children.length ? [node.item.id, draw(node.children)] : node.item.id));
  return draw(buildForest(items));
}

describe("buildForest", () => {
  it("should nest items under their parent in the list's order", () => {
    expect(shape([todo(1, null), todo(2, 1), todo(3, null), todo(4, 1), todo(5, 4)])).toEqual([[1, [2, [4, [5]]]], 3]);
  });

  it("should show an item whose parent isn't in the list at the top level", () => {
    expect(shape([todo(2, 1), todo(3, null)])).toEqual([2, 3]);
  });

  it("should never loop when two items claim each other as parent", () => {
    expect(shape([todo(1, 2), todo(2, 1)])).toEqual([[2, [1]]]);
  });
});

describe("treeRows", () => {
  it("should list rows top to bottom with their depth and child count, skipping what's under a folded item", () => {
    const forest = buildForest([todo(1, null), todo(2, 1), todo(3, 2), todo(4, null)]);
    expect(treeRows(forest, () => false).map((row) => [row.item.id, row.depth, row.childCount])).toEqual([
      [1, 0, 1],
      [2, 1, 1],
      [3, 2, 0],
      [4, 0, 0],
    ]);
    expect(treeRows(forest, (id) => id === 2).map((row) => row.item.id)).toEqual([1, 2, 4]);
  });
});

describe("shownOpen", () => {
  it("should leave out done items, waiting items and everything under a waiting item", () => {
    const items = [todo(1, null, { remindAt: 2000 }), todo(2, 1), todo(3, null, { doneAt: 5 }), todo(4, null), todo(5, 4, { remindAt: 500 })];
    expect(shownOpen(items, 1000).map((item) => item.id)).toEqual([4, 5]);
  });
});

describe("descendantIds", () => {
  it("should find every item under an item, at any depth, and nothing else", () => {
    expect(descendantIds([todo(1, null), todo(2, 1), todo(3, 2), todo(4, null)], 1)).toEqual([2, 3]);
  });
});

describe("layoutOf", () => {
  it("should write each section's tree out with every item after its parent", () => {
    const items = [todo(3, 1), todo(1, null), todo(2, null), todo(9, null, { section: "personal" })];
    expect(layoutOf(items)).toEqual({
      work: [
        { id: 1, parentId: null },
        { id: 3, parentId: 1 },
        { id: 2, parentId: null },
      ],
      personal: [{ id: 9, parentId: null }],
    });
  });
});

describe("moveInLayout", () => {
  // work: 1 > (2 > 3), 4 ; personal: 7
  const layout: TodoLayout = {
    work: [
      { id: 1, parentId: null },
      { id: 2, parentId: 1 },
      { id: 3, parentId: 2 },
      { id: 4, parentId: null },
    ],
    personal: [{ id: 7, parentId: null }],
  };

  it("should nest an item, with its own sub-items, as the last item inside the one it's dropped on", () => {
    expect(moveInLayout(layout, 2, { section: "work", target: 4, where: "inside" }).work).toEqual([
      { id: 1, parentId: null },
      { id: 4, parentId: null },
      { id: 2, parentId: 4 },
      { id: 3, parentId: 2 },
    ]);
  });

  it("should put an item before or after another as its sibling, taking it out of its old parent", () => {
    expect(moveInLayout(layout, 3, { section: "work", target: 1, where: "before" }).work.slice(0, 2)).toEqual([
      { id: 3, parentId: null },
      { id: 1, parentId: null },
    ]);
    expect(moveInLayout(layout, 4, { section: "work", target: 2, where: "after" }).work).toEqual([
      { id: 1, parentId: null },
      { id: 2, parentId: 1 },
      { id: 3, parentId: 2 },
      { id: 4, parentId: 1 },
    ]);
  });

  it("should move a whole branch to the other section's top or end", () => {
    expect(moveInLayout(layout, 1, { section: "personal", target: null, where: "after" })).toEqual({
      work: [{ id: 4, parentId: null }],
      personal: [
        { id: 7, parentId: null },
        { id: 1, parentId: null },
        { id: 2, parentId: 1 },
        { id: 3, parentId: 2 },
      ],
    });
    expect(moveInLayout(layout, 4, { section: "personal", target: null, where: "before" }).personal[0]).toEqual({ id: 4, parentId: null });
  });

  it("should give back the same layout when an item is dropped on itself, inside its own branch, or nothing moves", () => {
    expect(moveInLayout(layout, 1, { section: "work", target: 3, where: "inside" })).toBe(layout);
    expect(moveInLayout(layout, 2, { section: "work", target: 2, where: "after" })).toBe(layout);
    expect(moveInLayout(layout, 3, { section: "work", target: 2, where: "inside" })).toBe(layout);
    expect(moveInLayout(layout, 99, { section: "work", target: 1, where: "before" })).toBe(layout);
  });
});
