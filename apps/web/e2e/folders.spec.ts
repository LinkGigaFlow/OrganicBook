import { expect, type Locator, type Page, test } from '@playwright/test';
import { editor, goTo, newPage, openSidebar, start, titleBox, tree, waitForSave } from './helpers';

test.beforeEach(async ({ page }) => start(page));

const row = (page: Page, title: string) =>
  tree(page).getByRole('button', { name: title, exact: true });

/** Arrastra una fila hasta otra: con mouse o manteniendo presionado con el dedo. */
async function dragTo(page: Page, isMobile: boolean, from: Locator, to: () => Locator) {
  const mid = async (el: Locator) => {
    const b = (await el.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const a = await mid(from);
  if (!isMobile) {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 10, a.y + 4, { steps: 3 });
    const b = await mid(to());
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await expect(page.locator('#tree .into')).toHaveCount(1);
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await touch('touchStart', a);
  await expect(page.locator('.rowghost')).toBeVisible();
  const b = await mid(to());
  for (let i = 1; i <= 6; i++)
    await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 });
  await expect(page.locator('#tree .into')).toHaveCount(1);
  await touch('touchEnd');
}

async function newFolder(page: Page, title: string) {
  await openSidebar(page);
  await page.getByRole('button', { name: 'Nueva carpeta' }).click();
  await expect(titleBox(page)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await waitForSave(page);
}

test('crear una carpeta, arrastrar una nota dentro y sacarla', async ({ page, isMobile }) => {
  await newPage(page, 'Apuntes');
  await newFolder(page, 'Universidad');
  await expect(page.locator('.folder')).toContainText('La carpeta está vacía');

  await openSidebar(page);
  await dragTo(page, isMobile, row(page, 'Apuntes'), () => row(page, 'Universidad'));
  await expect(page.locator('#toast')).toContainText('Movida a «Universidad»');
  await expect(tree(page).locator('.row', { hasText: 'Apuntes' })).toHaveCSS(
    'padding-left',
    '16px',
  );
  // Soltar no abre la nota: sigue la carpeta, que ahora la muestra.
  await expect(titleBox(page)).toHaveText('Universidad');
  await expect(page.locator('.folder li')).toHaveCount(1);

  await page.reload();
  await openSidebar(page);
  await dragTo(page, isMobile, row(page, 'Apuntes'), () => page.locator('.toroot'));
  await expect(tree(page).locator('.row', { hasText: 'Apuntes' })).toHaveCSS('padding-left', '0px');
});

test('soltar una nota sobre otra: crear carpeta con las dos', async ({ page, isMobile }) => {
  await newPage(page, 'Uno');
  await newPage(page, 'Dos');
  await openSidebar(page);
  await dragTo(page, isMobile, row(page, 'Dos'), () => row(page, 'Uno'));
  await page.getByRole('button', { name: /Crear una carpeta con las dos/ }).click();
  await expect(titleBox(page)).toBeFocused();
  await page.keyboard.type('Juntas');
  await expect(page.locator('.folder li')).toHaveText([/Uno/, /Dos/]);
  await waitForSave(page);
  await openSidebar(page);
  await expect(row(page, 'Juntas')).toBeVisible();
});

test('soltar una nota sobre otra: fusionarlas, también con el destino abierto', async ({
  page,
  isMobile,
}) => {
  await newPage(page, 'Compras');
  await page.keyboard.type('leche');
  await newPage(page, 'Lista');
  await page.keyboard.type('pan');
  await openSidebar(page);
  await dragTo(page, isMobile, row(page, 'Compras'), () => row(page, 'Lista'));
  await page.getByRole('button', { name: /Fusionarlas en una sola nota/ }).click();
  await expect(titleBox(page)).toHaveText('Lista');
  await expect(editor(page)).toContainText(/pan\s*Compras\s*leche/);
  // Seguir escribiendo no revive el contenido anterior.
  await editor(page).getByText('leche').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' y queso');
  await waitForSave(page);
  await page.reload();
  await expect(editor(page)).toContainText(/pan\s*Compras\s*leche y queso/);
  await openSidebar(page);
  await expect(row(page, 'Compras')).toHaveCount(0);
});

test('mover desde el menú de la página (sin arrastrar)', async ({ page }) => {
  await newFolder(page, 'Casa');
  await newPage(page, 'Cuentas');
  await page.getByRole('button', { name: 'Opciones de página' }).click();
  await page.getByRole('menuitem', { name: 'Mover a una carpeta…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Casa' }).click();
  await expect(page.locator('#toast')).toContainText('Movida a «Casa»');
  await goTo(page, 'Casa');
  await page.locator('.folder li button').click();
  await expect(titleBox(page)).toHaveText('Cuentas');
});
