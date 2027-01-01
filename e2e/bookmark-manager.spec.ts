import type { Locator, Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

async function setupBookmarks(background: Worker) {
  return await background.evaluate(async () => {
    const [root] = await chrome.bookmarks.getTree();
    const bar = root?.children?.find((x) => x.folderType === "bookmarks-bar");
    if (!bar) {
      throw new Error("bookmarks bar is not found");
    }
    const work = await chrome.bookmarks.create({
      parentId: bar.id,
      title: "work",
    });
    await chrome.bookmarks.create({
      parentId: work.id,
      title: "docs",
      url: "https://example.com/docs",
    });
    for (const title of ["a", "b", "c", "d"]) {
      await chrome.bookmarks.create({
        parentId: bar.id,
        title,
        url: `https://example.com/${title}`,
      });
    }
    return bar.id;
  });
}

async function getChildTitles(background: Worker, parentId: string) {
  return await background.evaluate(
    async (id) => (await chrome.bookmarks.getChildren(id)).map((x) => x.title),
    parentId,
  );
}

async function getChildren(background: Worker, parentId: string) {
  return await background.evaluate(
    async (id) =>
      (await chrome.bookmarks.getChildren(id)).map(({ title, url }) =>
        url === undefined ? { title } : { title, url },
      ),
    parentId,
  );
}

async function getFolderChildTitles(
  background: Worker,
  { parentId, title }: { parentId: string; title: string },
) {
  return await background.evaluate(
    async ({ parentId, title }) => {
      const folder = (await chrome.bookmarks.getChildren(parentId)).find(
        (x) => x.title === title,
      );
      if (!folder) {
        throw new Error(`${title} is not found`);
      }
      return (await chrome.bookmarks.getChildren(folder.id)).map(
        (x) => x.title,
      );
    },
    { parentId, title },
  );
}

function bookmarkList(page: Page) {
  return page.getByRole("list", { name: "Bookmarks" });
}

function row(page: Page, title: string) {
  return bookmarkList(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(title, { exact: true }) });
}

function selectedRows(page: Page) {
  return bookmarkList(page).locator('[data-selected="true"]');
}

function treeFolder(page: Page, title: string) {
  return page
    .getByRole("navigation", { name: "Folders" })
    .getByRole("link", { name: title, exact: true });
}

async function scrollTop(page: Page) {
  return await page.getByRole("main").evaluate((x) => x.scrollTop);
}

async function dragTo({
  source,
  target,
  ratio,
}: {
  source: Locator;
  target: Locator;
  ratio: number;
}) {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error("target is not visible");
  }
  await source.dragTo(target, {
    targetPosition: { x: box.width / 2, y: box.height * ratio },
  });
}

test.describe("bookmark manager", () => {
  let barId: string;

  test.beforeEach(async ({ background, extensionId, page }) => {
    barId = await setupBookmarks(background);
    await page.goto(`chrome-extension://${extensionId}/bookmark-manager.html`);
    await expect(row(page, "d")).toBeVisible();
  });

  test("shows bookmarks bar by default", async ({ background }) => {
    expect(await getChildTitles(background, barId)).toEqual([
      "work",
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  test("opens folder by stable path", async ({ page }) => {
    await row(page, "work").getByRole("link").click();

    await expect(row(page, "docs")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("#bookmarks-bar/work");
  });

  test("reorders forward", async ({ page, background }) => {
    await dragTo({
      source: row(page, "a"),
      target: row(page, "c"),
      ratio: 0.9,
    });

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "b", "c", "a", "d"]);
  });

  test("reorders backward", async ({ page, background }) => {
    await dragTo({
      source: row(page, "d"),
      target: row(page, "work"),
      ratio: 0.1,
    });

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["d", "work", "a", "b", "c"]);
  });

  test("moves to top by dropping above list", async ({ page, background }) => {
    await row(page, "c").dragTo(page.getByRole("heading", { level: 2 }));

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["c", "work", "a", "b", "d"]);
  });

  test("moves to top by dropping on page header", async ({
    page,
    background,
  }) => {
    await row(page, "c").dragTo(
      page.getByRole("heading", { name: "Bookmarks", level: 1 }),
    );

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["c", "work", "a", "b", "d"]);
  });

  test("moves to bottom by dropping below list", async ({
    page,
    background,
  }) => {
    const box = await bookmarkList(page).boundingBox();
    if (!box) {
      throw new Error("list is not visible");
    }
    await row(page, "a").hover();
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + box.height + 50, { steps: 5 });
    await page.mouse.move(box.x + 10, box.y + box.height + 60);
    await page.mouse.up();

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "b", "c", "d", "a"]);
  });

  test("reorders by dropping beside row", async ({ page, background }) => {
    const box = await row(page, "c").boundingBox();
    if (!box) {
      throw new Error("row is not visible");
    }
    await row(page, "a").hover();
    await page.mouse.down();
    await page.mouse.move(box.x - 5, box.y + box.height * 0.9, { steps: 5 });
    await page.mouse.move(box.x - 6, box.y + box.height * 0.9);
    await page.mouse.up();

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "b", "c", "a", "d"]);
  });

  test("does not drop on rows hidden under sticky header", async ({
    page,
    background,
  }) => {
    await background.evaluate(async (parentId) => {
      for (let i = 0; i < 30; i++) {
        await chrome.bookmarks.create({
          parentId,
          title: `extra${i}`,
          url: `https://example.com/extra${i}`,
        });
      }
    }, barId);
    await page.setViewportSize({ width: 1000, height: 200 });
    const before = await getChildTitles(background, barId);

    const heading = page.getByRole("heading", { level: 2 });
    await row(page, "extra29").hover();
    await page.mouse.down();
    await heading.hover();
    await heading.hover({ position: { x: 10, y: 10 } });
    await page.mouse.up();

    expect(await scrollTop(page)).toBeGreaterThan(0);
    expect(await getChildTitles(background, barId)).toEqual(before);
  });

  test("scrolls up while dragging above list and drops at top", async ({
    page,
    background,
  }) => {
    await page.setViewportSize({ width: 1000, height: 200 });
    const title = page.getByRole("heading", { name: "Bookmarks", level: 1 });
    await row(page, "d").hover();
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);

    await page.mouse.down();
    await title.hover();
    await title.hover({ position: { x: 10, y: 10 } });
    await expect.poll(() => scrollTop(page)).toBe(0);
    // dragover after scrolling updates the drop target
    await title.hover({ position: { x: 11, y: 10 } });
    await page.mouse.up();

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["d", "work", "a", "b", "c"]);
  });

  test("scrolls down while dragging at bottom edge", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 200 });
    const box = await row(page, "work").boundingBox();
    if (!box) {
      throw new Error("row is not visible");
    }
    await row(page, "work").hover();
    await page.mouse.down();
    await page.mouse.move(box.x + 10, 180, { steps: 5 });
    await page.mouse.move(box.x + 11, 180);

    await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
    await expect(row(page, "d")).toBeInViewport();
    await page.mouse.up();
  });

  test("moves to top of folder", async ({ page, background }) => {
    await dragTo({
      source: row(page, "b"),
      target: row(page, "work"),
      ratio: 0.5,
    });

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "c", "d"]);
    expect(
      await getFolderChildTitles(background, {
        parentId: barId,
        title: "work",
      }),
    ).toEqual(["b", "docs"]);
  });

  test("deletes from menu and undoes", async ({ page, background }) => {
    await row(page, "c").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    await expect(page.getByText('Deleted "c"')).toBeVisible();
    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "b", "d"]);

    await page.getByRole("button", { name: "Undo" }).click();

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "b", "c", "d"]);
  });

  test("edits from menu", async ({ page, background }) => {
    await row(page, "a").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();

    const dialog = page.getByRole("dialog", { name: "Edit bookmark" });
    await dialog.getByLabel("Name").fill("renamed");
    await dialog.getByLabel("URL").fill("example.com/renamed");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(dialog).toBeHidden();
    await expect
      .poll(() => getChildren(background, barId))
      .toContainEqual({ title: "renamed", url: "https://example.com/renamed" });
  });

  test("adds bookmark and folder", async ({ page, background }) => {
    await page.getByRole("button", { name: "Add bookmark" }).click();
    const bookmarkDialog = page.getByRole("dialog", { name: "Add bookmark" });
    await bookmarkDialog.getByLabel("Name").fill("new");
    await bookmarkDialog.getByLabel("URL").fill("example.com/new");
    await bookmarkDialog.getByRole("button", { name: "Save" }).click();
    await expect(bookmarkDialog).toBeHidden();

    await page.getByRole("button", { name: "Add folder" }).click();
    const folderDialog = page.getByRole("dialog", { name: "Add folder" });
    await expect(folderDialog.getByLabel("URL")).toHaveCount(0);
    await folderDialog.getByLabel("Name").fill("new folder");
    await folderDialog.getByRole("button", { name: "Save" }).click();
    await expect(folderDialog).toBeHidden();

    await expect
      .poll(async () => (await getChildren(background, barId)).slice(-2))
      .toEqual([
        { title: "new", url: "https://example.com/new" },
        { title: "new folder" },
      ]);
    await expect(row(page, "new folder")).toBeVisible();
  });

  for (const name of ["Add bookmark", "Add folder"]) {
    test(`closes ${name} dialog by clicking outside`, async ({ page }) => {
      await page.getByRole("button", { name }).click();
      const dialog = page.getByRole("dialog", { name });
      const box = await dialog.boundingBox();
      if (!box) {
        throw new Error("dialog is not visible");
      }

      // inside padding
      await page.mouse.click(box.x + 5, box.y + 5);
      await expect(dialog).toBeVisible();

      // e.g. selecting text beyond the dialog
      await dialog.getByLabel("Name").hover();
      await page.mouse.down();
      await page.mouse.move(box.x - 20, box.y + 5);
      await page.mouse.up();
      await expect(dialog).toBeVisible();

      await page.mouse.click(box.x - 20, box.y + 5);
      await expect(dialog).toBeHidden();

      // can be opened again
      await page.getByRole("button", { name }).click();
      await expect(dialog).toBeVisible();
    });
  }

  test("deletes from row context menu", async ({ page, background }) => {
    await row(page, "b").click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Edit",
      "Copy URL",
      "Delete",
    ]);
    await menu.getByRole("menuitem", { name: "Delete" }).click();

    await expect(menu).toBeHidden();
    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "c", "d"]);
  });

  test("adds folder from context menu outside rows", async ({
    page,
    background,
  }) => {
    const list = await bookmarkList(page).boundingBox();
    if (!list) {
      throw new Error("list is not visible");
    }
    await page.mouse.click(list.x + list.width / 2, list.y + list.height + 40, {
      button: "right",
    });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Add bookmark",
      "Add folder",
    ]);
    await menu.getByRole("menuitem", { name: "Add folder" }).click();

    const dialog = page.getByRole("dialog", { name: "Add folder" });
    await dialog.getByLabel("Name").fill("new folder");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect
      .poll(async () => (await getChildren(background, barId)).at(-1))
      .toEqual({ title: "new folder" });
  });

  test("closes context menu by Escape", async ({ page }) => {
    await row(page, "a").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
  });

  test("does not show context menu after gesture", async ({ page }) => {
    const b = await row(page, "b").boundingBox();
    if (!b) {
      throw new Error("row is not visible");
    }
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 100, {
      steps: 5,
    });
    await page.mouse.up({ button: "right" });

    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("selects by rect and deletes by keyboard", async ({
    page,
    background,
  }) => {
    const list = await bookmarkList(page).boundingBox();
    const b = await row(page, "b").boundingBox();
    if (!list || !b) {
      throw new Error("list is not visible");
    }
    // drag from empty area below the list up to "b"
    await page.mouse.move(list.x + list.width / 2, list.y + list.height + 40);
    await page.mouse.down();
    await page.mouse.move(list.x + list.width / 3, b.y + b.height / 2, {
      steps: 5,
    });
    await page.mouse.up();

    await expect(selectedRows(page)).toHaveCount(3);

    await page.keyboard.press("Delete");

    await expect(page.getByText("Deleted 3 items")).toBeVisible();
    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a"]);

    await page.keyboard.press("Control+z");

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "b", "c", "d"]);
  });

  test("deletes selected bookmarks by button", async ({ page, background }) => {
    const deleteButton = page.getByRole("button", { name: /^Delete/ });
    await expect(deleteButton).toBeHidden();

    await page.keyboard.press("Control+a");
    await deleteButton.click();

    await expect(page.getByText("Deleted 5 items")).toBeVisible();
    await expect.poll(() => getChildTitles(background, barId)).toEqual([]);
    await expect(deleteButton).toBeHidden();
  });

  test("moves selected bookmarks together", async ({ page, background }) => {
    const list = await bookmarkList(page).boundingBox();
    const c = await row(page, "c").boundingBox();
    if (!list || !c) {
      throw new Error("list is not visible");
    }
    await page.mouse.move(list.x + list.width / 2, list.y + list.height + 40);
    await page.mouse.down();
    await page.mouse.move(list.x + list.width / 3, c.y + c.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await expect(selectedRows(page)).toHaveCount(2);

    await dragTo({
      source: row(page, "d"),
      target: row(page, "work"),
      ratio: 0.5,
    });

    await expect
      .poll(() => getChildTitles(background, barId))
      .toEqual(["work", "a", "b"]);
    expect(
      await getFolderChildTitles(background, {
        parentId: barId,
        title: "work",
      }),
    ).toEqual(["c", "d", "docs"]);
    await row(page, "work").getByRole("link").click();
    await expect(row(page, "c")).toBeVisible();
    await expect(row(page, "d")).toBeVisible();
  });

  test("selects all and clears selection by keyboard", async ({ page }) => {
    const selected = selectedRows(page);

    await page.keyboard.press("Control+a");
    await expect(selected).toHaveCount(5);

    await page.keyboard.press("Escape");
    await expect(selected).toHaveCount(0);
  });

  test("focuses search by slash", async ({ page }) => {
    await page.keyboard.press("/");
    await page.keyboard.type("docs");

    await expect(row(page, "docs")).toBeVisible();
    await expect(row(page, "a")).toBeHidden();
  });

  test("updates search results on delete and undo", async ({ page }) => {
    await page.getByPlaceholder(/Search bookmarks/).fill("example.com");
    await expect(row(page, "c")).toBeVisible();

    await row(page, "c").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    await expect(page.getByText('Deleted "c"')).toBeVisible();
    await expect(row(page, "c")).toBeHidden();
    await expect(row(page, "a")).toBeVisible();

    await page.getByRole("button", { name: "Undo" }).click();

    await expect(row(page, "c")).toBeVisible();
  });

  test("updates search results on edit", async ({ page }) => {
    await page.getByPlaceholder(/Search bookmarks/).fill("example.com");
    await expect(row(page, "a")).toBeVisible();

    await row(page, "a").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit bookmark" });
    await dialog.getByLabel("Name").fill("renamed");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(dialog).toBeHidden();
    await expect(row(page, "renamed")).toBeVisible();
    await expect(row(page, "a")).toBeHidden();
  });

  test("shows shallow folders in tree by default", async ({ page }) => {
    await expect(treeFolder(page, "work")).toBeVisible();
  });

  test("opens folder by clicking anywhere in tree row except toggle", async ({
    page,
  }) => {
    // "work" has no child folders, so its list item has no nested list and is just the row
    const treeRow = page
      .getByRole("navigation", { name: "Folders" })
      .getByRole("listitem")
      .filter({
        has: page.getByRole("link", { name: "work", exact: true }),
        hasNot: page.getByRole("list"),
      });
    const box = await treeRow.boundingBox();
    if (!box) {
      throw new Error("tree row is not visible");
    }

    // top edge and right end, outside of the folder name
    await treeRow.click({ position: { x: box.width - 16, y: 2 } });

    await expect(row(page, "docs")).toBeVisible();
  });

  test("toggles tree folder by double click", async ({ page }) => {
    const bar = treeFolder(page, "Bookmarks bar");
    const work = treeFolder(page, "work");
    await expect(work).toBeVisible();

    await bar.dblclick();
    await expect(work).toBeHidden();

    await bar.dblclick();
    await expect(work).toBeVisible();

    // double click on toggle button toggles only by its clicks
    await page
      .getByRole("button", { name: "Collapse Bookmarks bar" })
      .dblclick();
    await expect(work).toBeVisible();
  });

  test("expands tree folder hovered while dragging", async ({
    page,
    background,
  }) => {
    const innerId = await background.evaluate(async (parentId) => {
      const work = (await chrome.bookmarks.getChildren(parentId)).find(
        (x) => x.title === "work",
      );
      if (!work) {
        throw new Error("work is not found");
      }
      return (
        await chrome.bookmarks.create({ parentId: work.id, title: "inner" })
      ).id;
    }, barId);
    const inner = treeFolder(page, "inner");
    await expect(
      page.getByRole("button", { name: "Expand work" }),
    ).toBeVisible();
    await expect(inner).toBeHidden();

    await row(page, "a").hover();
    await page.mouse.down();
    await treeFolder(page, "work").hover();
    // keep hovering so that dragover fires until the folder expands
    await expect(async () => {
      await treeFolder(page, "work").hover({ position: { x: 10, y: 10 } });
      await expect(inner).toBeVisible({ timeout: 100 });
    }).toPass();
    await inner.hover();
    await inner.hover({ position: { x: 10, y: 10 } });
    await page.mouse.up();

    await expect.poll(() => getChildTitles(background, innerId)).toEqual(["a"]);
  });

  test("aligns search box center with list center", async ({ page }) => {
    const search = await page
      .getByPlaceholder(/Search bookmarks/)
      .boundingBox();
    const list = await bookmarkList(page).boundingBox();
    if (!search || !list) {
      throw new Error("not visible");
    }
    expect(
      Math.abs(search.x + search.width / 2 - (list.x + list.width / 2)),
    ).toBeLessThanOrEqual(1);
  });
});
