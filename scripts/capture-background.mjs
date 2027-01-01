/** 统一文档截图的壁纸、主题透明度与编辑字号，图片只写入隔离浏览器。 */
export async function applyNoteBackground(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    // 复用当前页面带 Vite 热更新参数的模块，避免配置写入另一份 store。
    const storeUrl = performance
      .getEntriesByType('resource')
      .findLast((entry) => new URL(entry.name).pathname === '/src/store/useConfigStore.js')?.name;
    const config = (await import(/* @vite-ignore */ storeUrl || '/src/store/useConfigStore.js'))
      .default;
    const name = '昼夜双生的星光书页.png';
    const image = await fetch('/src/assets/characters/' + encodeURIComponent(name)).then((res) =>
      res.blob(),
    );
    if (!image.type.startsWith('image/')) throw Error(image.type);
    const id = await (await import('/src/utils/backgroundImage.js')).saveBackgroundImage(image);
    config.getState().loadConfig({
      language: 'zh',
      autoSave: false,
      fontSize: 15,
      previewFontSize: 16,
      backgroundImage: id,
      backgroundImageName: name,
      backgroundEnabled: true,
      defaultBackgroundEnabled: false,
      backgroundTransparency: { light: 89, dark: 88 },
    });
  });
  await page.locator('body.moki-has-background').waitFor({ state: 'attached', timeout: 5000 });
  await page.waitForTimeout(600);
}
