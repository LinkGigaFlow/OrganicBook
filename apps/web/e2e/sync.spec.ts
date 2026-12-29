import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { FakeApi } from './fakeApi';
import { editor, goTo, newPage, openSidebar, start, titleBox, tree } from './helpers';

test.skip(({ isMobile }) => isMobile, 'La prueba ya abre un PC y un celular a la vez');

async function deviceOf(browser: Browser, api: FakeApi, kind: 'pc' | 'cel') {
  const ctx = await browser.newContext(
    kind === 'pc'
      ? { viewport: { width: 1366, height: 900 } }
      : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  );
  await api.attach(ctx);
  const page = await ctx.newPage();
  await start(page);
  return { ctx, page };
}

const footer = (page: Page) => page.locator('.side-foot.sync');

async function account(page: Page, action: 'Crear cuenta' | 'Entrar') {
  await openSidebar(page);
  await footer(page).click();
  const dialog = page.getByRole('dialog', { name: 'Sincronizar entre dispositivos' });
  await dialog.getByLabel('Correo').fill('marta@ejemplo.cl');
  await dialog.getByLabel('Contraseña').fill('clave-segura');
  await dialog.getByRole('button', { name: action }).click();
  const done = page.getByRole('dialog', { name: 'Cuenta' });
  await expect(done).toContainText('marta@ejemplo.cl');
  await expect(done.getByRole('status')).toHaveText(/^Sincronizado/);
  await page.keyboard.press('Escape');
}

/** Sincroniza ya (como al volver a la app) en vez de esperar los 60 s. */
const refresh = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

/** Pendientes en la cola local (IndexedDB). */
const outboxCount = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => {
      const q = indexedDB.open('cuaderno');
      q.onsuccess = () => r(q.result);
    });
    const n = await new Promise<number>((r) => {
      const q = db.transaction('outbox').objectStore('outbox').count();
      q.onsuccess = () => r(q.result);
    });
    db.close();
    return n;
  });

/** Espera a que el editor guarde y la cola se suba entera. */
async function settled(page: Page) {
  await page.waitForTimeout(700); // el editor guarda con 350 ms de espera
  await refresh(page);
  await expect.poll(() => outboxCount(page), { timeout: 10_000 }).toBe(0);
  await openSidebar(page);
  await expect(footer(page)).toContainText(/Sincronizado/, { timeout: 10_000 });
}

async function closeDrawer(page: Page) {
  if (await page.locator('.app.drawer').count()) {
    await page.locator('.scrim').click({ position: { x: 370, y: 400 } });
  }
}

let ctxs: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(ctxs.map((c) => c.close()));
  ctxs = [];
});

test('editar en el PC y verlo en el celular; editar sin red y que se sincronice al volver', async ({
  browser,
}) => {
  const api = new FakeApi();
  const pc = await deviceOf(browser, api, 'pc');
  const cel = await deviceOf(browser, api, 'cel');
  ctxs = [pc.ctx, cel.ctx];

  // PC: crea la cuenta (sus páginas suben) y una página nueva.
  await account(pc.page, 'Crear cuenta');
  await newPage(pc.page, 'Desde el PC');
  await pc.page.keyboard.type('Escrito en el escritorio');
  await settled(pc.page);

  // Celular: entra a la misma cuenta y ve la página (sin duplicar las de ejemplo).
  await account(cel.page, 'Entrar');
  await openSidebar(cel.page);
  await expect(
    tree(cel.page).getByRole('button', { name: 'Desde el PC', exact: true }),
  ).toBeVisible();
  await expect(
    tree(cel.page).getByRole('button', { name: 'Bienvenido a Cuaderno', exact: true }),
  ).toHaveCount(1);
  await goTo(cel.page, 'Desde el PC');
  await expect(editor(cel.page)).toHaveText('Escrito en el escritorio');

  // El PC sigue escribiendo; el celular, con la página abierta, recibe el cambio.
  await editor(pc.page).click();
  await pc.page.keyboard.press('Control+End');
  await pc.page.keyboard.type(' y un poco más');
  await settled(pc.page);
  await refresh(cel.page);
  await expect(editor(cel.page)).toHaveText('Escrito en el escritorio y un poco más');

  // El celular se queda sin red y edita: queda pendiente.
  await cel.ctx.setOffline(true);
  api.offline.add(cel.ctx);
  await editor(cel.page).click();
  await cel.page.keyboard.press('End');
  await cel.page.keyboard.press('Enter');
  await cel.page.keyboard.type('Sin red en el metro');
  await openSidebar(cel.page);
  await expect(footer(cel.page)).toContainText('Sin conexión', { timeout: 10_000 });
  await expect(footer(cel.page)).toContainText('1 cambio pendiente');
  await closeDrawer(cel.page);

  // Vuelve la red: se sube solo y el PC lo ve.
  api.offline.delete(cel.ctx);
  await cel.ctx.setOffline(false);
  await settled(cel.page);
  await refresh(pc.page);
  await expect(editor(pc.page)).toContainText('Sin red en el metro');
  await expect(titleBox(pc.page)).toHaveText('Desde el PC');
});

test('cambios a la vez en bloques distintos se combinan (409)', async ({ browser }) => {
  const api = new FakeApi();
  const pc = await deviceOf(browser, api, 'pc');
  const cel = await deviceOf(browser, api, 'cel');
  ctxs = [pc.ctx, cel.ctx];
  await account(pc.page, 'Crear cuenta');
  await newPage(pc.page, 'Compartida');
  await pc.page.keyboard.type('primero');
  await pc.page.keyboard.press('Enter');
  await pc.page.keyboard.type('segundo');
  await settled(pc.page);
  await account(cel.page, 'Entrar');
  await goTo(cel.page, 'Compartida');
  await closeDrawer(cel.page);

  // Los dos editan sin conexión entre ellos.
  api.offline.add(cel.ctx);
  await editor(cel.page).locator('p').nth(1).click();
  await cel.page.keyboard.press('End');
  await cel.page.keyboard.type(' (celular)');
  await pc.page.waitForTimeout(500);
  await editor(pc.page).locator('p').first().click();
  await pc.page.keyboard.press('End');
  await pc.page.keyboard.type(' (PC)');
  await settled(pc.page);

  api.offline.delete(cel.ctx);
  await refresh(cel.page);
  await settled(cel.page);
  await expect(editor(cel.page)).toContainText('primero (PC)');
  await expect(editor(cel.page)).toContainText('segundo (celular)');
  await refresh(pc.page);
  await expect(editor(pc.page)).toContainText('segundo (celular)');
});

test('un audio subido se transcribe en el servidor', async ({ browser }) => {
  const api = new FakeApi();
  const pc = await deviceOf(browser, api, 'pc');
  ctxs = [pc.ctx];
  await account(pc.page, 'Crear cuenta');
  await openSidebar(pc.page);
  await pc.page.getByRole('button', { name: 'Nuevo cuaderno orgánico' }).click();
  await expect(titleBox(pc.page)).toBeFocused();
  await pc.page.keyboard.type('Voces');
  await pc.page.keyboard.press('Enter');
  await pc.page
    .getByRole('toolbar', { name: 'Agregar al cuaderno' })
    .getByRole('button', { name: 'Voz' })
    .click();
  // WAV mínimo (encabezado + silencio).
  const wav = Buffer.alloc(44 + 1600);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + 1600, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(1600, 40);
  await pc.page
    .getByLabel('Archivo de audio')
    .setInputFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer: wav });
  await pc.page.getByRole('button', { name: 'Transcribir con el servidor' }).click();
  await expect(pc.page.getByRole('textbox', { name: 'Transcripción' })).toHaveValue(
    'Hola, esto lo dijo el audio',
  );
});
