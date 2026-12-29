/* global indexedDB */
// Verifica dentro de la app nativa (Android con Capacitor o escritorio con Tauri) que el lápiz,
// el arrastre de notas y el dictado funcionen. Se conecta a la vista web por CDP:
//   Android: adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
//   Windows (Tauri): WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
// Uso: node scripts/native-check.mjs <http://127.0.0.1:9222 | android:app.cuaderno.notas> [touch|mouse] [servidor]
import { _android, chromium } from '@playwright/test';

const endpoint = process.argv[2] ?? 'http://127.0.0.1:9222';
const input = process.argv[3] ?? 'mouse';
const results = [];
const check = (ok, what, extra = '') => {
  results.push({ ok, what });
  console.log(`${ok ? '✔' : '✘'} ${what}${extra ? ` — ${extra}` : ''}`);
};

// "android:<paquete>" usa la API de Android de Playwright (adb); si no, CDP directo.
let browser = null;
let page = null;
let device = null;
if (endpoint.startsWith('android:')) {
  [device] = await _android.devices();
  if (!device) throw new Error('No hay ningún dispositivo Android conectado (adb devices)');
  const webview = await device.webView({ pkg: endpoint.slice('android:'.length) });
  page = await webview.page();
} else {
  browser = await chromium.connectOverCDP(endpoint);
  page =
    browser
      .contexts()[0]
      .pages()
      .find((p) => !p.url().startsWith('devtools')) ?? null;
}
if (!page) throw new Error('No encontré la vista web de la app');
const cdp = await page.context().newCDPSession(page);
console.log('App:', page.url(), '·', await page.evaluate(() => navigator.userAgent));

const box = async (sel) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`No veo ${sel}`);
  return b;
};
const wait = (ms) => page.waitForTimeout(ms);

/** Trazo o arrastre con el tipo de puntero pedido (dedo, mouse o lápiz con presión). */
async function gesture(kind, from, to, { hold = 0, steps = 12 } = {}) {
  if (kind === 'touch') {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    if (hold) await wait(hold);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return;
  }
  const pointerType = kind === 'pen' ? 'pen' : 'mouse';
  const ev = (type, p, force) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x: p.x,
      y: p.y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      pointerType,
      force,
    });
  await ev('mousePressed', from, 0.25);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await ev(
      'mouseMoved',
      { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t },
      0.25 + t * 0.7,
    );
  }
  await ev('mouseReleased', to, 0);
}

const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

// 1. Abrir un cuaderno orgánico nuevo con dos notas.
await page
  .getByRole('button', { name: 'Abrir páginas' })
  .click({ timeout: 2000 })
  .catch(() => {});
await page.getByRole('button', { name: 'Nuevo cuaderno orgánico' }).click();
await wait(400);
await page.keyboard.type('Prueba nativa');
await page.keyboard.press('Enter');
for (const k of ['Nota', 'Lápiz']) {
  await page
    .getByRole('toolbar', { name: 'Agregar al cuaderno' })
    .getByRole('button', { name: k })
    .click();
  await wait(400);
  await page.getByRole('button', { name: 'Volver al cuaderno' }).click();
  await wait(300);
}
check((await page.locator('.og').count()) === 2, 'cuaderno con dos notas');

// 2. Arrastre libre (con el dedo: mantener 240 ms) y apilar.
const card = page.locator('.og').first();
const before = await card.boundingBox();
const board = await box('[data-testid="board"]');
const target = { x: board.x + board.width * 0.3, y: board.y + board.height * 0.8 };
await gesture(input, center(before), target, { hold: input === 'touch' ? 320 : 0 });
await wait(400);
const after = await card.boundingBox();
check(
  Math.hypot(after.x - before.x, after.y - before.y) > 40,
  'arrastrar una nota',
  `${Math.round(before.x)},${Math.round(before.y)} → ${Math.round(after.x)},${Math.round(after.y)}`,
);
const second = await page.locator('.og').nth(1).boundingBox();
await gesture(input, center(second), center(after), { hold: input === 'touch' ? 320 : 0 });
await wait(500);
check((await page.locator('.og.pile').count()) === 1, 'soltar sobre otra la apila');

// 3. Lápiz con presión en una nota a lápiz.
await page.locator('.og.pile').click();
await wait(500);
let pad = page.locator('.rbody .pad canvas');
if (!(await pad.count())) {
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await wait(700);
  pad = page.locator('.rbody .pad canvas');
}
const pb = await pad.boundingBox();
await gesture('pen', { x: pb.x + 40, y: pb.y + 40 }, { x: pb.x + pb.width * 0.7, y: pb.y + 90 });
await wait(400);
const strokes = await pad.getAttribute('data-strokes');
check(strokes === '1', 'dibujar con el lápiz', `${strokes} trazo(s)`);
await wait(500);
const pressures = await page.evaluate(async () => {
  const db = await new Promise((r) => {
    const q = indexedDB.open('cuaderno');
    q.onsuccess = () => r(q.result);
  });
  const all = await new Promise((r) => {
    const q = db.transaction('pages').objectStore('pages').getAll();
    q.onsuccess = () => r(q.result);
  });
  db.close();
  const p = all.find((x) => x.title === 'Prueba nativa');
  const n = p?.notes?.find((x) => x.kind === 'draw');
  return (n?.strokes?.[0]?.pts ?? []).map((q) => q[2]);
});
check(
  pressures.length > 2 && Math.max(...pressures) > Math.min(...pressures),
  'el lápiz guarda la presión',
  pressures.slice(0, 6).join(', '),
);
await page.getByRole('button', { name: 'Volver al cuaderno' }).click();

// (Opcional) Entrar a una cuenta nueva: el dictado del escritorio transcribe en el servidor.
const server = process.argv[4];
if (server) {
  await page
    .getByRole('button', { name: 'Abrir páginas' })
    .click({ timeout: 2000 })
    .catch(() => {});
  await page.locator('.side-foot.sync').click();
  const dialog = page.getByRole('dialog', { name: 'Sincronizar entre dispositivos' });
  if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
    await dialog.getByText('Servidor').click();
    await dialog.getByLabel('Dirección de la API').fill(server);
    await dialog.getByLabel('Correo').fill(`app-${Date.now()}@ejemplo.cl`);
    await dialog.getByLabel('Contraseña').fill('clave-segura');
    await dialog.getByRole('button', { name: 'Crear cuenta' }).click();
  } else {
    // Ya había una sesión abierta: se sincroniza de nuevo.
    await page
      .getByRole('dialog', { name: 'Cuenta' })
      .getByRole('button', { name: 'Sincronizar ahora' })
      .click();
  }
  const status = page.getByRole('dialog', { name: 'Cuenta' }).getByRole('status');
  let ok = '';
  for (let i = 0; i < 30 && !ok.startsWith('Sincronizado'); i++) {
    await wait(500);
    ok = (await status.textContent().catch(() => '')) ?? '';
  }
  check(ok.startsWith('Sincronizado'), 'cuenta y sincronización con el servidor', ok);
  await page.keyboard.press('Escape');
}

// 4. Dictado: abrir una página, tocar el micrófono y ver qué motor responde.
await page
  .getByRole('button', { name: 'Abrir páginas' })
  .click({ timeout: 2000 })
  .catch(() => {});
await page.getByRole('button', { name: 'Nueva página' }).click();
await wait(400);
await page.keyboard.type('Dictado');
await page.keyboard.press('Enter');
await page.locator('#micBtn').click();
await wait(2500);
const bubble = await page
  .locator('.vbub')
  .textContent()
  .catch(() => null);
const toast = await page
  .locator('#toast')
  .textContent()
  .catch(() => '');
check(!!bubble, 'el dictado empieza a escuchar', bubble ?? toast ?? '');
if (bubble) {
  await page.locator('#micBtn').click();
  // Con grabación (escritorio), al detener se transcribe en el servidor.
  await wait(8000);
  const text = await page.locator('.blocks').textContent();
  const msg = await page
    .locator('#toast')
    .textContent()
    .catch(() => '');
  console.log('  después de detener:', JSON.stringify({ texto: text?.slice(0, 80), aviso: msg }));
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} comprobaciones bien`);
await browser?.close();
await device?.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
