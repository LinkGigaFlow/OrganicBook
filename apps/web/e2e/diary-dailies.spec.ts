import { expect, test } from '@playwright/test';
import { editor, openSidebar, start, titleBox, tree } from './helpers';

test.beforeEach(async ({ page }) => {
  await start(page);
});

const goDiary = async (page: import('@playwright/test').Page) => {
  await openSidebar(page);
  await page.getByRole('button', { name: 'Diario', exact: true }).click();
  await expect(page.locator('.cal')).toBeVisible();
};

test('Diario: calendario del mes; un día se abre como hoja y queda marcado', async ({ page }) => {
  await goDiary(page);
  const today = page.locator('.cal-day.today');
  await expect(today).toHaveCount(1);
  await expect(page.locator('.cal-count')).toHaveText('Sin entradas');
  // El Diario ya no es una página del árbol.
  await openSidebar(page);
  await expect(tree(page).getByRole('button', { name: 'Diario', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Diario', exact: true }).click();

  await today.click();
  await expect(titleBox(page)).toHaveText(/^\p{L}+ \d+ de \p{L}+ de \d{4}$/u);
  await titleBox(page).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('- ');
  await page.keyboard.type('Comprar pan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Llamar a la abuela');
  await expect(editor(page).locator('[data-block="bullet"]')).toHaveCount(2);

  // La miga "📅 Diario" vuelve al calendario, y el día muestra su resumen.
  await page.getByRole('button', { name: '📅 Diario' }).click();
  await expect(page.locator('.cal-count')).toHaveText('1 día escrito');
  await expect(today).toHaveClass(/has/);
  await expect(today.locator('.pv')).toContainText('Comprar pan');

  // Abrir el mismo día de nuevo no crea otra página; lo escrito sigue ahí tras recargar.
  await today.click();
  await page.reload();
  await expect(editor(page)).toContainText('Llamar a la abuela');
  await openSidebar(page);
  await expect(
    tree(page).getByRole('button', { name: /de diciembre|de enero|de \p{L}+ de/u }),
  ).toHaveCount(0);
});

test('Diario: navegar meses y volver a hoy', async ({ page }) => {
  await goDiary(page);
  const title = page.locator('.cal-head h1');
  const now = await title.textContent();
  await page.getByRole('button', { name: 'Mes siguiente' }).click();
  await expect(title).not.toHaveText(now!);
  await expect(page.locator('.cal-day.today:not(.out)')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mes anterior' }).click();
  await page.getByRole('button', { name: 'Mes anterior' }).click();
  await page.getByRole('button', { name: 'Hoy' }).click();
  await expect(title).toHaveText(now!);
});

test('Tareas diarias: agregar, marcar, editar, borrar y reiniciar a la hora elegida', async ({
  page,
}) => {
  await openSidebar(page);
  await page.getByRole('button', { name: /^Tareas diarias/ }).click();
  // Pide elegir la hora del reinicio.
  await expect(page.locator('.dl-banner')).toContainText('hora');
  const input = page.getByRole('textbox', { name: 'Nueva tarea' });
  for (const t of ['Estudiar', 'Lavar la loza', 'Lavar la ropa']) {
    await input.fill(t);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.dl-list li')).toHaveCount(3);
  await page.getByRole('checkbox', { name: 'Hecha: Estudiar' }).check();
  await page.getByRole('checkbox', { name: 'Hecha: Lavar la loza' }).check();
  await expect(page.locator('.dl-progress')).toContainText('2 de 3');
  await openSidebar(page);
  await expect(page.locator('.special .badge')).toHaveText('2/3');
  await page.getByRole('button', { name: /^Tareas diarias/ }).click();

  // Editar el texto y borrar una tarea.
  const ropa = page.getByRole('textbox', { name: 'Tarea 3' });
  await ropa.fill('Lavar la ropa blanca');
  await ropa.press('Enter');
  await page.getByRole('button', { name: 'Quitar la tarea Lavar la loza' }).click();
  await expect(page.locator('.dl-list li')).toHaveCount(2);

  // Elegir la hora: desaparece el aviso y se ve el próximo reinicio.
  await page.getByLabel('Hora del reinicio diario').first().fill('05:00');
  await expect(page.locator('.dl-banner')).toHaveCount(0);
  await expect(page.locator('.dl-settings')).toContainText('a las 05:00');

  // Reiniciar ahora (modo "Desmarcar"): las tareas quedan, sin marcas.
  await page.getByRole('button', { name: 'Reiniciar ahora' }).click();
  await expect(page.getByRole('checkbox', { name: 'Hecha: Estudiar' })).not.toBeChecked();
  await expect(page.locator('.dl-list li')).toHaveCount(2);

  // Simula que pasó la hora: al volver a la app se reinicia sola.
  await page.getByRole('checkbox', { name: 'Hecha: Estudiar' }).check();
  await page.waitForTimeout(500);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open('cuaderno');
      r.onsuccess = () => res(r.result);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction('pages', 'readwrite');
      const st = tx.objectStore('pages');
      const g = st.get('tareas-diarias');
      g.onsuccess = () => {
        st.put({ ...g.result, lastReset: '2020-01-01T00:00:00.000Z' });
      };
      tx.oncomplete = () => res();
    });
  });
  await page.reload();
  // La app recuerda que estaba en las tareas diarias.
  await expect(page.locator('.dailies')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Hecha: Estudiar' })).not.toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Tarea 2' })).toHaveValue('Lavar la ropa blanca');

  // Modo "Borrar la lista": pide confirmación antes de vaciar.
  await page.getByRole('radio', { name: 'Borrar la lista' }).click();
  await page.getByRole('button', { name: 'Reiniciar ahora' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
  await expect(page.locator('.dl-list li')).toHaveCount(0);
});
