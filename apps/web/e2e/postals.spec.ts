import { expect, type Page, test } from '@playwright/test';
import { openSidebar, start, waitForSave } from './helpers';

const board = (page: Page) => page.getByTestId('board');
const card = (page: Page, name: RegExp) => board(page).getByRole('button', { name });

async function photo(page: Page, color: string) {
  const b64 = await page.evaluate((c) => {
    const el = document.createElement('canvas');
    el.width = 600;
    el.height = 400;
    const x = el.getContext('2d')!;
    x.fillStyle = c;
    x.fillRect(0, 0, 600, 400);
    return el.toDataURL('image/png').split(',')[1]!;
  }, color);
  return { name: 'f.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

async function drag(page: Page, isMobile: boolean, from: RegExp, to: RegExp) {
  const mid = async (r: RegExp) => {
    const b = (await card(page, r).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const a = await mid(from);
  const b = await mid(to);
  if (!isMobile) {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
  await expect(board(page).locator('.og.dragging')).toHaveCount(1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [b] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('las imágenes se juntan solo con imágenes y se pasa de postal en postal', async ({
  page,
  isMobile,
}) => {
  await start(page);
  await openSidebar(page);
  await page.getByRole('button', { name: 'Nuevo cuaderno orgánico' }).click();
  const bar = page.getByRole('toolbar', { name: 'Agregar al cuaderno' });
  await bar.getByRole('button', { name: 'Nota' }).click();
  await page.getByRole('textbox', { name: 'Título' }).last().fill('Texto');
  await page.getByRole('button', { name: 'Volver al cuaderno' }).click();
  const chooser = page.waitForEvent('filechooser');
  await bar.getByRole('button', { name: 'Imagen' }).click();
  await (await chooser).setFiles([await photo(page, '#d6336c'), await photo(page, '#0c8599')]);
  await page.getByRole('textbox', { name: 'Descripción de la imagen' }).fill('Playa');
  await page.getByRole('button', { name: 'Volver al cuaderno' }).click();
  await expect(board(page).locator('.og')).toHaveCount(3);

  // Una postal sobre una nota de texto no se junta: queda donde se soltó, suelta.
  await drag(page, isMobile, /^Imagen, nota 2/, /^Texto, nota 1/);
  await expect(page.locator('#toast')).toContainText('solo se juntan con otras imágenes');
  await expect(board(page).locator('.og')).toHaveCount(3);

  // Con otra postal sí.
  await drag(page, isMobile, /^Imagen, nota 3/, /^Imagen, nota 2/);
  await expect(page.locator('#toast')).toContainText('Montón de 2 postales');
  const pile = card(page, /^Montón de 2 postales/);
  await expect(pile.locator('.layer.postal img')).toBeVisible();
  await waitForSave(page);
  await page.reload();
  await pile.click();
  const reader = page.getByRole('dialog');
  await expect(reader.locator('.rpos')).toHaveText('Postal 1 de 2');
  await expect(reader.locator('.rpostal img')).toBeVisible();

  // La postal que sale lleva su foto y su texto, y la animación alcanza a verse.
  await reader.getByRole('button', { name: 'Siguiente' }).click();
  await expect(reader.locator('.pleaf.fwd canvas')).toBeVisible();
  await expect(reader.locator('.pleaf .rcap')).toHaveText('Playa');
  await expect(reader.locator('.pleaf')).toHaveCSS('animation-duration', '0.85s');
  await expect(reader.locator('.rpos')).toHaveText('Postal 2 de 2');
  await expect(reader.locator('.pleaf')).toHaveCount(0, { timeout: 3000 });
  await reader.getByRole('button', { name: 'Anterior' }).click();
  await expect(reader.locator('.pleaf.back')).toBeVisible();
});
