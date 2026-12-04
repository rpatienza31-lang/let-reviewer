// Smoke test (Milestone 1): sign up → consent → BSEd English → home → switch to BEEd → sign out → wrong password → sign in.
// Needs the app running against a Supabase with email confirmation OFF (the local stack). Run: npm run e2e:smoke
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || require('os').tmpdir();
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  const email = `e2e${Date.now()}@example.com`;
  const step = (m) => console.log('✓', m);

  await page.goto(BASE + '/');
  await page.screenshot({ path: `${OUT}/1-landing.png`, fullPage: true });
  await page.getByRole('link', { name: 'Create free account' }).click();
  await page.waitForURL('**/signup');
  // consent is required
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  if (!page.url().endsWith('/signup')) throw new Error('form submitted without consent/valid password');
  step('browser blocks submit without consent / short password');
  await page.getByLabel('Password').fill('goodpassword123');
  await page.getByRole('checkbox').check();
  await page.screenshot({ path: `${OUT}/2-signup.png`, fullPage: true });
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/onboarding');
  step('sign-up → onboarding');
  await page.getByText('Choose your major').count() === 0 || (() => { throw new Error('major shown before BSEd'); })();
  await page.getByRole('radio', { name: /BSEd/ }).check();
  await page.getByLabel('Your major', { exact: true }).selectOption({ label: 'English' });
  await page.screenshot({ path: `${OUT}/3-onboarding.png`, fullPage: true });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL('**/home');
  await page.getByText('BSEd · English').waitFor();
  const areas = await page.locator('li').allInnerTexts();
  console.log('  areas:', areas.map(a => a.split('\n')[0]));
  await page.screenshot({ path: `${OUT}/4-home.png`, fullPage: true });
  step('onboarding BSEd English → home');

  await page.goto(BASE + '/login');
  if (!page.url().endsWith('/home')) throw new Error('signed-in user not redirected from /login');
  step('signed-in /login → /home');

  await page.getByRole('link', { name: 'Change exam or major' }).click();
  await page.waitForURL('**/onboarding');
  await page.getByText('Change your exam').waitFor();
  await page.getByRole('radio', { name: /BEEd/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL('**/home');
  await page.getByText('BEEd', { exact: true }).waitFor();
  console.log('  areas:', (await page.locator('li').allInnerTexts()).map(a => a.split('\n')[0]));
  step('change exam to BEEd (major cleared)');

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.waitForURL('**/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(BASE + '/');
  await page.goto(BASE + '/home');
  await page.waitForURL('**/login?next=%2Fhome');
  step('sign out; /home redirects to login');

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('wrongpass1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const alert = page.getByRole('alert').filter({ hasText: /\w/ });
  await alert.waitFor({ timeout: 8000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/fail.png` }); console.log('  url:', page.url(), '| email field:', await page.getByLabel('Email').inputValue()); throw e; });
  console.log('  error shown:', await alert.innerText());
  await page.getByLabel('Password').fill('goodpassword123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/home');
  step('wrong password message, then sign in returns to ?next=/home');
  await page.screenshot({ path: `${OUT}/5-login-error.png` });

  const dark = await browser.newContext({ ...devices['Pixel 7'], colorScheme: 'dark' });
  const dp = await dark.newPage();
  await dp.goto(BASE + '/');
  await dp.screenshot({ path: `${OUT}/6-landing-dark.png`, fullPage: true });
  console.log('console errors:', errors.length ? errors : 'none');
  console.log('EMAIL', email);
  await browser.close();
})().catch(e => { console.error('✗', e.message); process.exit(1); });
