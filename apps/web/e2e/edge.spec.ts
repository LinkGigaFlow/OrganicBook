import { expect, type Page, test } from '@playwright/test';
import { editor, goTo, newPage, openSidebar, start, titleBox, tree } from './helpers';

test.beforeEach(async ({ page }) => start(page));

/** Contenido guardado de una página (IndexedDB), por título. */
const stored = (page: Page, title: string) =>
  page.evaluate(async (t) => {
    const db = await new Promise<IDBDatabase>((r) => {
      const q = indexedDB.open('cuaderno');
      q.onsuccess = () => r(q.result);
    });
    const all = await new Promise<{ title: string; blocks?: { html?: string }[] }[]>((r) => {
      const q = db.transaction('pages').objectStore('pages').getAll();
      q.onsuccess = () => r(q.result as never);
    });
    db.close();
    const p = all.find((x) => x.title === t);
    return p ? (p.blocks ?? []).map((b) => b.html ?? '').join('|') : null;
  }, title);

test('escribir y cambiar de página de inmediato no pierde lo escrito', async ({ page }) => {
  await newPage(page, 'Rápida');
  await page.keyboard.type('texto escrito justo antes de cambiar');
  // Sin esperar el guardado (350 ms): se cambia de página.
  await goTo(page, 'Proyectos');
  await goTo(page, 'Rápida');
  await expect(editor(page)).toContainText('texto escrito justo antes de cambiar');
});

test('escribir y recargar de inmediato no pierde lo escrito', async ({ page }) => {
  await newPage(page, 'Recarga');
  await page.keyboard.type('se guarda al cerrar');
  await page.reload();
  await expect(titleBox(page)).toBeVisible();
  await openSidebar(page);
  await goTo(page, 'Recarga');
  await expect(editor(page)).toContainText('se guarda al cerrar');
});

test('cambiar el título y salir de inmediato lo guarda', async ({ page }) => {
  await newPage(page, 'Viejo');
  await titleBox(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' y nuevo');
  await goTo(page, 'Proyectos');
  await openSidebar(page);
  await expect(
    tree(page).getByRole('button', { name: 'Viejo y nuevo', exact: true }),
  ).toBeVisible();
});

test('pegar HTML con código no lo ejecuta y deja solo el formato permitido', async ({ page }) => {
  await newPage(page, 'Pegado');
  await page.evaluate(() => ((window as unknown as { pwned: number }).pwned = 0));
  await editor(page).evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData(
      'text/html',
      '<b>negrita</b><img src=x onerror="window.pwned=1"><script>window.pwned=2</script>' +
        '<a href="javascript:window.pwned=3">enlace</a>',
    );
    dt.setData('text/plain', 'negrita enlace');
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { pwned: number }).pwned)).toBe(0);
  await expect(editor(page).locator('img, script')).toHaveCount(0);
  await expect(editor(page).locator('a[href^="javascript"]')).toHaveCount(0);
  const html = await stored(page, 'Pegado');
  expect(html).not.toMatch(/onerror|<script|javascript:/i);
});

test('un título muy largo y una palabra larguísima no desbordan la pantalla', async ({ page }) => {
  await newPage(page, 'L'.repeat(300));
  await page.keyboard.type('x'.repeat(400));
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await openSidebar(page);
  // La fila del árbol corta el texto con "…" en vez de ensanchar la barra.
  const row = tree(page).getByRole('button', { name: 'L'.repeat(300), exact: true });
  const box = (await row.boundingBox())!;
  expect(box.width).toBeLessThan(300);
});

test('pegar 400 líneas de Markdown crea los bloques sin trabarse', async ({ page }) => {
  await newPage(page, 'Larga');
  const md = Array.from({ length: 400 }, (_, i) =>
    i % 4 === 0 ? `## Sección ${i}` : i % 4 === 1 ? `- punto ${i}` : `Línea ${i} con **negrita**`,
  ).join('\n');
  const t0 = Date.now();
  await editor(page).evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, md);
  await expect(editor(page).locator('h2')).toHaveCount(100);
  expect(Date.now() - t0).toBeLessThan(5000);
  await page.reload();
  await expect(titleBox(page)).toBeVisible();
  await goTo(page, 'Larga');
  await expect(editor(page).locator('[data-block="bullet"]')).toHaveCount(100);
});

test('buscar con caracteres especiales no rompe la búsqueda', async ({ page }) => {
  await newPage(page, 'Precio (US$) [ok] *2');
  await openSidebar(page);
  const search = page.getByRole('searchbox', { name: 'Buscar' });
  for (const q of ['(US$)', '[ok]', '*2', '\\', '.*']) {
    await search.fill(q);
    await expect(page.locator('#tree')).toBeVisible();
  }
  await search.fill('(us$)');
  await expect(
    tree(page).getByRole('button', { name: 'Precio (US$) [ok] *2', exact: true }),
  ).toBeVisible();
  await search.fill('');
});

test('eliminar la última página deja una página nueva (nunca queda vacía la app)', async ({
  page,
}) => {
  await openSidebar(page);
  for (const t of ['Bienvenido a Cuaderno', 'Proyectos']) {
    await goTo(page, t);
    await page.getByRole('button', { name: 'Opciones de página' }).click();
    await page.getByRole('menuitem', { name: 'Eliminar página' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(titleBox(page)).not.toHaveText(t); // ya abrió otra página
  }
  // Se abre una página nueva, vacía (no una de las eliminadas).
  await expect(titleBox(page)).toHaveText('');
  await openSidebar(page);
  await expect(tree(page).getByRole('button', { name: 'Sin título', exact: true })).toBeVisible();
});

/** Controles visibles más chicos que 44 px (la casilla de tarea cuenta por su zona táctil). */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'button, [role=button], a[href], input:not(.ck), select, .ck-hit',
      ),
    ]
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      })
      .map((el) => {
        const b = el.getBoundingClientRect();
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30);
        return `${name} ${Math.round(b.width)}×${Math.round(b.height)}`;
      })
      .filter((s) =>
        /(\d+)×(\d+)$/
          .exec(s)!
          .slice(1)
          .some((n) => Number(n) < 44),
      ),
  );

test('en celular todas las zonas táctiles miden al menos 44 px', async ({ page }, info) => {
  test.skip(info.project.name !== 'celular', 'solo con pantalla táctil');
  expect(await smallTargets(page)).toEqual([]);
  await openSidebar(page);
  expect(await smallTargets(page)).toEqual([]);
  await page.getByRole('button', { name: 'Nuevo cuaderno orgánico' }).click();
  await expect(page.locator('.board')).toBeVisible();
  expect(await smallTargets(page)).toEqual([]); // Diario (calendario) y tareas diarias.
  await openSidebar(page);
  await page.getByRole('button', { name: 'Diario', exact: true }).click();
  await expect(page.locator('.cal')).toBeVisible();
  expect(await smallTargets(page)).toEqual([]);
  await openSidebar(page);
  await page.getByRole('button', { name: /^Tareas diarias/ }).click();
  await page.getByRole('textbox', { name: 'Nueva tarea' }).fill('Estudiar');
  await page.keyboard.press('Enter');
  expect(await smallTargets(page)).toEqual([]);
  // Carpeta vacía y diálogo para mover.
  await openSidebar(page);
  await page.getByRole('button', { name: 'Nueva carpeta' }).click();
  await expect(page.locator('.folder')).toBeVisible();
  expect(await smallTargets(page)).toEqual([]);
  await page.getByRole('button', { name: 'Opciones de página' }).click();
  await page.getByRole('menuitem', { name: 'Mover a una carpeta…' }).click();
  expect(await smallTargets(page)).toEqual([]);
  await page.getByRole('button', { name: 'Cancelar' }).click();
  // Editor del centro (imagen, lápiz y texto en un solo menú).
  await openSidebar(page);
  await page.getByRole('button', { name: 'Nuevo cuaderno orgánico' }).click();
  await page.getByTestId('board').getByRole('button', { name: 'Tema central' }).click();
  for (const t of ['Imagen', 'Lápiz', 'Texto']) {
    await page
      .getByRole('radiogroup', { name: 'Qué editar del centro' })
      .getByRole('radio', { name: t })
      .click();
    expect(await smallTargets(page)).toEqual([]);
  }
});
