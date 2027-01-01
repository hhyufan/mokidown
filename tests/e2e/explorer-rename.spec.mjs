import { expect, test } from '@playwright/test';

/** 在真实虚拟列表上操作，目录与改名命令都由内存宿主处理。 */
async function openProject(page) {
  await page.goto('/tests/fixtures/project-explorer.html?features=1');
  const tree = page.getByRole('tree');
  await expect(tree.locator('[data-path="/workspace/demo/src"]')).toBeVisible();
  return tree;
}

test('项目中双击名称重命名文件，后缀独立保留，F2 可取消', async ({ page }) => {
  const tree = await openProject(page);
  await tree.getByRole('treeitem', { name: 'src', exact: true }).click();
  const file = tree.locator('[data-path="/workspace/demo/src/README.md"]');
  await file.locator('.project-tree__name').dblclick();
  const input = tree.locator('.file-tree__name-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('README');
  await input.fill('说明');
  await input.press('Enter');
  const changed = tree.locator('[data-path="/workspace/demo/src/说明.md"]');
  await expect(changed).toBeVisible();
  await changed.press('F2');
  await expect(input).toBeFocused();
  await input.fill('不提交');
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  expect(await page.evaluate(() => window.projectFixture.moves)).toEqual([
    ['/workspace/demo/src/README.md', '/workspace/demo/src/说明.md'],
  ]);
});

test('项目右键改名保留展开链、当前文件和新建目录，目录中的点不拆成后缀', async ({ page }) => {
  const tree = await openProject(page);
  const folder = tree.locator('[data-path="/workspace/demo/src"]');
  await folder.click();
  await tree.getByRole('treeitem', { name: 'nested', exact: true }).click();
  await page.evaluate(() => window.projectFixture.activateFile('/workspace/demo/src/nested/a.md'));
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /重命名文件夹|Rename folder/ }).click();
  const input = tree.locator('.file-tree__name-input');
  await expect(input).toBeFocused();
  await expect(tree.getByRole('combobox')).toHaveCount(0);
  await input.fill('docs');
  await input.press('Enter');
  await expect(input).toHaveValue('docs');
  await input.fill('src.next');
  await input.press('Enter');
  const next = tree.locator('[data-path="/workspace/demo/src.next"]');
  await expect(next).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.locator('[data-path="/workspace/demo/src.next/nested"]')).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => {
    const { useEditorStore, useFileStore } = window.projectFixture;
    return [useEditorStore.getState().activeTabId, useFileStore.getState().projectCreationFolder.path];
  })).toEqual(['/workspace/demo/src.next/nested/a.md', '/workspace/demo/src.next/nested']);
  await next.press('F2');
  await expect(input).toHaveValue('src.next');
  await input.press('Escape');
  await next.click();
  await next.getByText('src.next', { exact: true }).click();
  await expect(input).toBeFocused();
});

test('文件列表右键改名不进入目录，项目根目录改名后继续使用新路径', async ({ page }) => {
  await openProject(page);
  const toggle = page.getByRole('button', { name: 'Toggle mode' });
  await toggle.click();
  const list = page.getByRole('list');
  await list.locator('[data-path="/workspace/demo/src"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /重命名文件夹|Rename folder/ }).click();
  const field = list.locator('.file-tree__name-input');
  await expect(field).toBeFocused();
  await field.click();
  await field.fill('素材.v2');
  await field.press('Enter');
  await expect(list.locator('[data-path="/workspace/demo/素材.v2"]')).toBeVisible();
  await toggle.click();
  const tree = page.getByRole('tree');
  await tree.getByRole('treeitem', { name: 'demo', exact: true }).press('F2');
  const root = tree.locator('.file-tree__name-input');
  await expect(root).toBeFocused();
  await root.fill('new-root');
  await root.press('Enter');
  await expect(tree.locator('[data-path="/workspace/new-root/素材.v2"]')).toBeVisible();
  expect(await page.evaluate(() => window.projectFixture.useFileStore.getState().dirHistory)).toEqual(['/workspace/new-root']);
});
