// End-to-end API tests against real server processes and a throwaway database.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'site-test-'));
const env = {
  ...process.env,
  RATE_LIMIT_DIR: join(dir, 'limits'),
  DATABASE_PATH: join(dir, 'db.sqlite'),
  UPLOAD_DIR: join(dir, 'uploads'),
  BACKUP_DIR: join(dir, 'backups'),
  ADMIN_PASSWORD: 'correct-horse-battery-1',
};
const php = process.env.PHP_BIN ?? (existsSync('C:/xampp/php/php.exe') ? 'C:/xampp/php/php.exe' : 'php');
const cli = (...args) => execFileSync(php, ['spark', 'app', ...args], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });

const servers = [];
async function serve(port, extra = {}, folder = 'public') {
  const child = spawn(php, ['-d', 'zend_extension=opcache', '-d', 'opcache.enable=1', '-d', 'opcache.enable_cli=1', '-S', `127.0.0.1:${port}`, '-t', folder, join(folder, 'index.php')], { cwd: root, env: { ...env, ...extra }, stdio: 'ignore' });
  servers.push(child);
  const base = `http://127.0.0.1:${port}/api/v1`;
  for (const end = Date.now() + 60_000; Date.now() < end; ) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) return base;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not start');
}
const stop = () => Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.once('exit', r); s.kill(); })));

let base;
async function call(path, { method = 'GET', body, session, headers = {}, url = base } = {}) {
  const form = body instanceof FormData;
  const res = await fetch(url + path, {
    method,
    headers: {
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
      ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}),
      ...headers,
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
}
async function login(username) {
  const res = await call('/auth/login', { method: 'POST', body: { username, password: env.ADMIN_PASSWORD } });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  return { cookie: cookie.split(';')[0], csrf: res.body.csrfToken };
}

const enquiry = (over = {}) => ({
  name: 'Test Customer', phone: '98765 43210', requirements: 'Please call me about a new project.',
  serviceType: 'Home Shifting', source: 'contact', elapsedMs: 5000, ...over,
});

let owner, ops, editor;
before(async () => {
  cli('seed');
  for (const [name, role] of [['boss', 'owner'], ['ops', 'operations'], ['ed', 'editor']]) cli('admin', 'create', name, role);
  base = await serve(3911, { RATE_LIMIT_SCALE: '100' });
  [owner, ops, editor] = [await login('boss'), await login('ops'), await login('ed')];
});
after(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

test('health reports WAL mode', async () => {
  const res = await call('/health');
  assert.equal(res.body.database.journalMode, env.DB_DRIVER === 'mysql' ? 'mysql' : 'wal');
});

describe('bookings', () => {
  test('rejects invalid input', async () => {
    for (const bad of [{ phone: '123' }, { phone: 'abcdefghij' }, { name: '' }, { email: 'nope' },
      { preferredDate: '2000-01-01' }, { source: 'elsewhere' }, { unexpected: 'field' }]) {
      const res = await call('/bookings', { method: 'POST', body: enquiry(bad) });
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
  });

  test('stores valid enquiries once and discards bots', async () => {
    const first = await call('/bookings', { method: 'POST', body: enquiry() });
    assert.equal(first.status, 201);
    const repeat = await call('/bookings', { method: 'POST', body: enquiry() });
    assert.equal(repeat.body.reference, first.body.reference);
    await call('/bookings', { method: 'POST', body: enquiry({ name: 'Bot', phone: '9000000001', website: 'http://spam' }) });
    await call('/bookings', { method: 'POST', body: enquiry({ name: 'Fast', phone: '9000000002', elapsedMs: 10 }) });
    const list = await call('/admin/bookings', { session: ops });
    assert.equal(list.body.total, 1);
    assert.equal(list.body.items[0].phone, '9876543210');
  });

  test('filters, updates status, records notes and history', async () => {
    const { body } = await call('/admin/bookings?service=Home%20Shifting&status=new&q=Test', { session: ops });
    const id = body.items[0].id;
    assert.equal((await call('/admin/bookings?from=2999-01-01', { session: ops })).body.total, 0);
    const updated = await call(`/admin/bookings/${id}`, { method: 'PATCH', session: ops, body: { status: 'contacted' } });
    assert.equal(updated.body.status, 'contacted');
    const noted = await call(`/admin/bookings/${id}/notes`, { method: 'POST', session: ops, body: { note: 'Called back' } });
    assert.equal(noted.body.notes.length, 1);
    assert.ok(noted.body.history.some((h) => h.action === 'status_change'));
  });

  test('CSV export neutralises spreadsheet formulas', async () => {
    await call('/bookings', { method: 'POST', body: enquiry({ name: '=HYPERLINK("x")', phone: '9123456780' }) });
    const res = await call('/admin/bookings/export.csv', { session: ops });
    assert.match(res.headers.get('content-type'), /text\/csv/);
    assert.match(res.body, /"'=HYPERLINK\(""x""\)"/);
  });
});

describe('authentication and roles', () => {
  test('protects admin routes', async () => {
    assert.equal((await call('/admin/bookings')).status, 401);
    assert.equal((await call('/admin/bookings', { session: editor })).status, 403);
    assert.equal((await call('/admin/blogs', { session: ops })).status, 403);
  });

  test('requires the CSRF token on writes', async () => {
    const res = await call('/admin/blogs/categories', { method: 'POST', session: { ...editor, csrf: 'wrong' }, body: { name: 'Guides' } });
    assert.equal(res.status, 403);
  });

  test('locks an account after repeated wrong passwords', async () => {
    cli('admin', 'create', 'lockme', 'editor');
    for (let i = 0; i < 5; i++) {
      await call('/auth/login', { method: 'POST', body: { username: 'lockme', password: 'wrong-password' } });
    }
    const res = await call('/auth/login', { method: 'POST', body: { username: 'lockme', password: env.ADMIN_PASSWORD } });
    assert.equal(res.status, 401);
  });
});

test('blog: drafts stay private, publishing works, renamed posts redirect, scripts are stripped', async () => {
  const post = { title: 'Packing glass safely', body: '## Glass\n\nWrap it. <script>alert(1)</script>', status: 'draft' };
  const created = await call('/admin/blogs', { method: 'POST', session: editor, body: post });
  assert.equal(created.status, 201);
  assert.equal((await call('/blogs/packing-glass-safely')).status, 404);
  const put = (over) => call(`/admin/blogs/${created.body.id}`, { method: 'PUT', session: editor, body: { ...post, status: 'published', ...over } });
  await put({});
  const live = await call('/blogs/packing-glass-safely');
  assert.equal(live.status, 200);
  assert.ok(!live.body.html.includes('<script'));
  await put({ body: '[x](javascript:alert(1)) ![y](data:text/html,1) <img src=x onerror=alert(1)>\n\n</textarea/><svg onload=alert(1)>\n\n`<b>`' });
  const hostile = (await call('/blogs/packing-glass-safely')).body.html;
  assert.doesNotMatch(hostile, /javascript:|data:|<img|<svg|<\/textarea/);
  await put({ slug: 'packing-glass' });
  const redirects = (await call('/seo/redirects')).body;
  assert.ok(redirects.some((r) => r.from === '/blog/packing-glass-safely/' && r.to === '/blog/packing-glass/'));
  assert.equal((await call(`/admin/blogs/${created.body.id}`, { method: 'DELETE', session: editor })).status, 204);
});

test('reviews appear only after approval', async () => {
  const review = { author: 'A Customer', rating: 5, body: 'Test review text', source: 'Test', status: 'pending' };
  const list = await call('/admin/reviews', { method: 'POST', session: editor, body: review });
  assert.equal((await call('/reviews')).body.length, 0);
  await call(`/admin/reviews/${list.body[0].id}`, { method: 'PUT', session: editor, body: { ...review, status: 'approved' } });
  assert.equal((await call('/reviews')).body.length, 1);
});

test('website reviews wait for approval and keep the email private', async () => {
  const send = (fields, photo) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
    if (photo) form.set('photo', new Blob([photo]), 'me.png');
    return call('/reviews', { method: 'POST', body: form });
  };
  const good = { author: 'Web Customer', rating: 4, body: 'Packing was neat and on time.', city: 'Dewas', email: 'w@example.com', elapsedMs: 9000 };
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#000' } }).png().toBuffer();
  assert.equal((await send(good, png)).status, 201);
  assert.equal((await send({ ...good, rating: 9 })).status, 400);
  assert.equal((await send({ ...good, email: '' })).status, 400);
  assert.equal((await send({ ...good, status: 'approved' })).status, 400);
  assert.equal((await send({ ...good, body: 'Another long enough text' }, Buffer.from('<svg></svg> not an image'))).status, 400);
  const before = (await call('/reviews')).body;
  assert.ok(!before.some((r) => r.author === 'Web Customer'));
  const row = (await call('/admin/reviews', { session: editor })).body.find((r) => r.author === 'Web Customer');
  assert.equal(row.status, 'pending');
  await call(`/admin/reviews/${row.id}`, { method: 'PUT', session: editor, body: { author: row.author, rating: 4, body: row.body, source: row.source, status: 'approved' } });
  const shown = (await call('/reviews')).body.find((r) => r.author === 'Web Customer');
  assert.equal(shown.city, 'Dewas');
  assert.equal(shown.email, undefined);
  assert.equal((await fetch(`${base}/media/file/${shown.photo}`)).status, 200);
});

test('media: verifies content, serves safely and warns before deleting used files', async () => {
  const upload = (buffer, name, alt = 'A blue square') => {
    const form = new FormData();
    form.set('file', new Blob([buffer]), name);
    form.set('alt', alt);
    return call('/admin/media/upload', { method: 'POST', session: editor, body: form });
  };
  assert.equal((await upload(Buffer.from('<?php system($_GET["c"]); ?>'), 'photo.jpg')).status, 400);
  const png = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#0f57ab' } }).png().toBuffer();
  const ok = await upload(png, '../../evil.php.png');
  assert.equal(ok.status, 201);
  assert.match(ok.body.filename, /^[0-9a-f-]{36}\.webp$/);
  const file = await fetch(`${base}/media/file/${ok.body.filename.replace('.webp', '-480.webp')}`);
  assert.equal(file.headers.get('content-type'), 'image/webp');
  assert.equal((await call('/media/file/..%2F..%2Fdb.sqlite')).status, 404);

  await call('/admin/blogs', {
    method: 'POST', session: editor,
    body: { title: 'Uses the image', body: 'Text', status: 'published', featuredMediaId: ok.body.id },
  });
  const blocked = await call(`/admin/media/${ok.body.id}`, { method: 'DELETE', session: editor });
  assert.equal(blocked.status, 409);
  assert.deepEqual(blocked.body.usedBy, ['Uses the image']);
  assert.equal((await call(`/admin/media/${ok.body.id}?force=true`, { method: 'DELETE', session: editor })).status, 204);

  const link = (url) => call('/admin/media/video-link', { method: 'POST', session: editor, body: { url } });
  assert.equal((await link('https://youtu.be/dQw4w9WgXcQ')).status, 201);
  assert.equal((await link('javascript:alert(1)')).status, 400);
});

test('gallery: photos are added, ordered and removed in the admin panel', async () => {
  const list = async () => (await call('/admin/media', { session: editor })).body.filter((m) => m.gallery > 0).sort((a, b) => b.gallery - a.gallery).map((m) => m.id);
  const start = await list();
  const add = async (colour) => {
    const form = new FormData();
    form.set('file', new Blob([await sharp({ create: { width: 600, height: 400, channels: 3, background: colour } }).png().toBuffer()]), 'p.png');
    for (const [k, v] of Object.entries({ alt: 'Packed sofa', caption: 'Packed sofa', gallery: '1' })) form.set(k, v);
    const res = await call('/admin/media/upload', { method: 'POST', session: editor, body: form });
    assert.equal(res.status, 201);
    return res.body.id;
  };
  const a = await add('#ff0000');
  const b = await add('#00ff00');
  assert.deepEqual(await list(), [b, a, ...start]);
  const move = (id, to, session = editor) => call(`/admin/media/${id}/move`, { method: 'POST', session, body: { to } });
  assert.ok((await move(a, 'earlier')).status < 300);
  assert.deepEqual(await list(), [a, b, ...start]);
  assert.ok((await move(a, 'earlier')).status < 300);
  assert.deepEqual(await list(), [a, b, ...start]);
  assert.equal((await move(a, 'sideways')).status, 400);
  assert.equal((await move(a, 'later', ops)).status, 403);
  assert.equal((await call(`/admin/media/${a}`, { method: 'DELETE', session: editor })).status, 409);
  assert.equal((await call(`/admin/media/${a}`, { method: 'PATCH', session: editor, body: { gallery: '0' } })).status, 200);
  assert.equal((await call(`/admin/media/${b}?force=true`, { method: 'DELETE', session: editor })).status, 204);
  assert.deepEqual(await list(), start);
  // Loading the text again must not bring deleted photos back.
  for (const id of start) await call(`/admin/media/${id}?force=true`, { method: 'DELETE', session: editor });
  cli('seed');
  assert.deepEqual(await list(), []);
});

test('services are public only once published', async () => {
  assert.equal((await call('/services/home-shifting')).status, 404);
  cli('service', 'publish', 'home-shifting');
  assert.equal((await call('/services/home-shifting')).status, 200);
});

test('only the owner changes contact details, and every page can read them', async () => {
  assert.deepEqual((await call('/site')).body, {});
  assert.equal((await call('/admin/settings', { session: ops })).status, 403);
  const body = { phone: '098765 00000', whatsapp: '9876500000', mail: 'hello@example.com', address: 'New office, Thane 452001',
    social: [{ name: 'Facebook', url: 'https://facebook.com/example', visible: true }, { name: 'Hidden', url: 'https://example.com/x', visible: false }] };
  for (const bad of [{ phone: '12' }, { mail: 'nope' }, { social: [{ name: 'Bad', url: 'javascript:alert(1)', visible: true }] }]) {
    assert.equal((await call('/admin/settings', { method: 'PUT', session: owner, body: bad })).status, 400, JSON.stringify(bad));
  }
  const saved = await call('/admin/settings', { method: 'PUT', session: owner, body });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.whatsapp, '919876500000');
  const seen = (await call('/site')).body;
  assert.equal(seen.phone, '9876500000');
  assert.deepEqual(seen.social, [{ name: 'Facebook', url: 'https://facebook.com/example' }]);
});

test('an admin changes their own username and password', async () => {
  const session = await login('ed');
  const change = (body) => call('/auth/account', { method: 'POST', session, body });
  assert.equal((await change({ currentPassword: 'wrong password', username: 'ed' })).status, 400);
  assert.equal((await change({ currentPassword: env.ADMIN_PASSWORD, username: 'boss' })).status, 409);
  assert.equal((await change({ currentPassword: env.ADMIN_PASSWORD, username: 'writer', newPassword: 'short' })).status, 400);
  assert.equal((await change({ currentPassword: env.ADMIN_PASSWORD, username: 'writer' })).status, 200);
  assert.equal((await call('/auth/me', { session })).body.username, 'writer');
  assert.equal((await call('/auth/me', { session: editor })).status, 401);
  assert.equal((await change({ currentPassword: env.ADMIN_PASSWORD, username: 'ed' })).status, 200);
});

test('the dashboard shows each role only its own numbers', async () => {
  const forOps = (await call('/admin/dashboard', { session: ops })).body;
  assert.equal(forOps.days.length, 7);
  assert.ok(forOps.bookings >= 1 && !('posts' in forOps));
  const forEditor = (await call('/admin/dashboard', { session: await login('ed') })).body;
  assert.ok('posts' in forEditor && !('recent' in forEditor));
  assert.equal((await call('/admin/dashboard')).status, 401);
  const html = await call('/admin/blogs/render', { method: 'POST', session: owner, body: { body: '## Title <script>x</script>' } });
  assert.match(html.body.html, /<h2>Title &lt;script&gt;/);
});

test('content added on this computer reaches the server with an upload', { skip: env.DB_DRIVER === 'mysql' }, async () => {
  const editor = await login('ed');
  // A server as FTP leaves it: the files, no settings and no database.
  const www = join(dir, 'www');
  const app = join(www, 'site-app');
  mkdirSync(join(app, 'writable', 'cache'), { recursive: true });
  for (const folder of ['logs', 'session']) mkdirSync(join(app, 'writable', folder));
  cpSync(join(root, 'public', 'index.php'), join(www, 'index.php'));
  cpSync(join(root, 'app'), join(app, 'app'), { recursive: true });
  symlinkSync(join(root, 'vendor'), join(app, 'vendor'), 'junction');
  const upload = () => cli('content', www);

  const photo = new FormData();
  photo.set('file', new Blob([await sharp({ create: { width: 600, height: 400, channels: 3, background: '#0000ff' } }).png().toBuffer()]), 'p.png');
  for (const [k, v] of Object.entries({ alt: 'Loaded truck', gallery: '1' })) photo.set(k, v);
  const picture = (await call('/admin/media/upload', { method: 'POST', session: editor, body: photo })).body;
  const post = async (body, id) => (await call(`/admin/blogs${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', session: editor, body: { status: 'published', ...body } })).body;
  const kept = await post({ title: 'Kept post', featuredMediaId: picture.id, body: `![x](http://localhost:4321/api/v1/media/file/${picture.filename}) <?php <b>` });
  const gone = await post({ title: 'Removed post', body: 'Text' });
  await post({ title: 'Secret draft', body: 'Text', status: 'draft' });
  const review = { author: 'Asha', rating: 5, body: 'Good packing', source: 'Google', status: 'approved' };
  assert.equal((await call('/admin/reviews', { method: 'POST', session: editor, body: review })).status, 201);
  upload();
  const data = readFileSync(join(app, 'content-data.php'), 'utf8');
  assert.ok(data.startsWith('<?php exit; ?>') && !data.slice(14).includes('<'));
  assert.ok(!/password|98765 ?43210|Secret draft|"email"/.test(data));

  const clean = Object.fromEntries(['DATABASE_PATH', 'UPLOAD_DIR', 'BACKUP_DIR'].map((k) => [k, undefined]));
  const url = await serve(3914, { ...clean, APP_PRODUCTION: '0', RATE_LIMIT_SCALE: '100' }, www);
  const on = (path, options) => call(path, { ...options, url });
  const titles = async () => (await on('/blogs?limit=100')).body.items.map((p) => p.title);
  // Several first visitors at once.
  const first = await Promise.all(Array.from({ length: 5 }, () => on('/blogs')));
  assert.ok(first.every((r) => r.status === 200));
  assert.deepEqual((await titles()).filter((t) => /post$/.test(t)).sort(), ['Kept post', 'Removed post']);
  const shown = (await on('/blogs/kept-post')).body;
  assert.equal(shown.image, picture.filename);
  assert.ok(shown.html.includes(`src="/api/v1/media/file/${picture.filename}"`));
  assert.equal((await fetch(`${url}/media/file/${picture.filename}`)).status, 200);
  assert.ok((await on('/reviews')).body.some((r) => r.author === 'Asha'));

  // Things that happen on the server stay when the next upload arrives.
  const { databasePath } = JSON.parse(execFileSync(php, ['-r', 'echo json_encode(require $argv[1]);', join(app, 'config.local.php')], { encoding: 'utf8' }));
  const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));
  const sql = (query) => { const d = new DatabaseSync(join(app, databasePath)); try { return d.prepare(query).all(); } finally { d.close(); } };
  const direct = (query) => { const d = new DatabaseSync(join(app, databasePath)); d.exec(query); d.close(); };
  assert.equal((await on('/bookings', { method: 'POST', body: enquiry({ phone: '9333333333' }) })).status, 201);
  if (DatabaseSync) direct("INSERT INTO blogs (title, slug, body_md, status, published_at, created_at, updated_at) VALUES ('Server post', 'server-post', 'x', 'published', '2026-01-01', '2026-01-01', '2026-01-01'); UPDATE reviews SET body = 'Edited on the server' WHERE author = 'Asha'");

  await post({ title: 'Kept post, edited', slug: 'kept-post', body: 'New text' }, kept.id);
  await call(`/admin/blogs/${gone.id}`, { method: 'DELETE', session: editor });
  await post({ title: 'Second post', body: 'Text' });
  await call(`/admin/media/${picture.id}?force=true`, { method: 'DELETE', session: editor });
  upload();
  // Half an upload changes nothing.
  const whole = readFileSync(join(app, 'content-data.php'));
  writeFileSync(join(app, 'content-data.php'), whole.subarray(0, whole.length / 2));
  assert.ok((await titles()).includes('Removed post'));
  writeFileSync(join(app, 'content-data.php'), whole);
  const after = await titles();
  assert.ok(after.includes('Kept post, edited') && after.includes('Second post') && !after.includes('Removed post'));
  assert.equal((await fetch(`${url}/media/file/${picture.filename}`)).status, 404);
  if (DatabaseSync) {
    assert.ok(after.includes('Server post'));
    assert.equal((await on('/reviews')).body.find((r) => r.author === 'Asha').body, 'Edited on the server');
    assert.equal(sql('SELECT * FROM bookings').length, 1);
    assert.equal(sql('SELECT * FROM admins').length, 0);
  }
});

test('backup can be restored', async () => {
  const before = (await call('/admin/bookings', { session: ops })).body.total;
  const folder = cli('backup').match(/Backup written to (.+)/)[1].trim();
  await stop();
  for (const suffix of ['', '-wal', '-shm']) rmSync(env.DATABASE_PATH + suffix, { force: true });
  cli('restore', folder);
  base = await serve(3912, { RATE_LIMIT_SCALE: '100' });
  const session = await login('ops');
  assert.equal((await call('/admin/bookings', { session })).body.total, before);
});

test('rate limits the API and enquiries', async () => {
  const limited = await serve(3913, { RATE_LIMIT_SCALE: '1', INTERNAL_API_KEY: 'test-internal-key', RATE_LIMIT_DIR: join(dir, 'strict-limits') });
  const hit = async (times, path, options) => {
    let last;
    for (let i = 0; i < times; i++) last = await call(path, { ...options, url: limited });
    return last.status;
  };
  const keyed = { headers: { 'X-Internal-Key': 'test-internal-key' } };
  assert.equal(await hit(310, '/services', keyed), 200);
  assert.equal(await hit(310, '/services'), 429);
  assert.equal(await hit(7, '/bookings', { method: 'POST', body: enquiry({ phone: '9222222222' }) }), 429);
});
