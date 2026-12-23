import { expect, test, type Page } from '@playwright/test'

// Same values CI seeds the test database with (apps/api/src/prisma/seed.ts,
// SEED_USER_PASSWORD) - see the "Seed users for the Playwright smoke test"
// step in .github/workflows/ci.yml.
const EMAIL = process.env.E2E_PMO_EMAIL ?? 'pmo@kyvera.dev'
const PASSWORD = process.env.E2E_PMO_PASSWORD ?? 'kyvera-dev-password'
// designer2@ is seeded deliberately never a member of anything (ADR 0013).
const DESIGNER2_EMAIL = process.env.E2E_DESIGNER2_EMAIL ?? 'designer2@kyvera.dev'
const DESIGNER2_PASSWORD = process.env.E2E_DESIGNER2_PASSWORD ?? 'kyvera-dev-password'
// pmo2@ is seeded deliberately never a member of anything (ADR 0017's own
// version of designer2@'s proof - PMO is no longer see-all either).
const PMO2_EMAIL = process.env.E2E_PMO2_EMAIL ?? 'pmo2@kyvera.dev'
const PMO2_PASSWORD = process.env.E2E_PMO2_PASSWORD ?? 'kyvera-dev-password'

// The rest of Slice B's Stage 3->5 happy path needs one seeded user per role
// it touches, same indirection as above (CI overrides the password; the
// email always matches seed.ts).
const DESIGNER_EMAIL = process.env.E2E_DESIGNER_EMAIL ?? 'designer@kyvera.dev'
const DESIGNER_PASSWORD = process.env.E2E_DESIGNER_PASSWORD ?? 'kyvera-dev-password'
const ENGINEERING_EMAIL = process.env.E2E_ENGINEERING_EMAIL ?? 'engineering@kyvera.dev'
const ENGINEERING_PASSWORD = process.env.E2E_ENGINEERING_PASSWORD ?? 'kyvera-dev-password'
const MANAGEMENT_EMAIL = process.env.E2E_MANAGEMENT_EMAIL ?? 'management@kyvera.dev'
const MANAGEMENT_PASSWORD = process.env.E2E_MANAGEMENT_PASSWORD ?? 'kyvera-dev-password'
const FINANCE_EMAIL = process.env.E2E_FINANCE_EMAIL ?? 'finance@kyvera.dev'
const FINANCE_PASSWORD = process.env.E2E_FINANCE_PASSWORD ?? 'kyvera-dev-password'
const MERCHANDISER_EMAIL = process.env.E2E_MERCHANDISER_EMAIL ?? 'merchandiser@kyvera.dev'
const MERCHANDISER_PASSWORD = process.env.E2E_MERCHANDISER_PASSWORD ?? 'kyvera-dev-password'
// merchandiser2@ is seeded for this test specifically, unlike designer2@
// above: it IS added as a Project member here, to prove ADR 0015 point 7's
// ownership restriction (a member who isn't the assignee can see a Proto
// Work but not act on it) rather than ADR 0013's "not a member at all".
const MERCHANDISER2_EMAIL = process.env.E2E_MERCHANDISER2_EMAIL ?? 'merchandiser2@kyvera.dev'
const MERCHANDISER2_PASSWORD = process.env.E2E_MERCHANDISER2_PASSWORD ?? 'kyvera-dev-password'
// D1 (ADR 0018)'s own smoke test - Project reopen and the Users page are
// both ADMIN-only.
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@kyvera.dev'
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'kyvera-dev-password'

async function logIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'My tasks', exact: true })).toBeVisible()
}

async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
}

/** PMO/ADMIN's "Add a member" control (ProjectTeam) - opens, picks the
 * candidate by its "Name (role)" option label, submits, and waits for the
 * control to close again (its own signal that the add succeeded). */
async function addProjectMember(page: Page, optionLabel: string) {
  await page.getByRole('button', { name: 'Add a member' }).click()
  await page.getByRole('combobox').selectOption({ label: optionLabel })
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('button', { name: 'Add a member' })).toBeVisible()
}

/**
 * The Merchandiser picker (AssignMerchandiserControl) labels each option
 * "Name (N active)" - the workload count (ADR 0015 step 20) makes the full
 * label unpredictable here, unlike `addProjectMember`'s role-suffixed one,
 * and `selectOption`'s `label` match is an exact string, not a pattern. A
 * substring match on the option's own text (not its label) sidesteps that:
 * "Milo Merchandiser (" matches only that merchandiser's option, never
 * "Milo Merchandiser Two ("'s, because of the word in between.
 */
async function selectMerchandiserByNamePrefix(page: Page, namePrefix: string) {
  const select = page.getByLabel('Merchandiser')
  const value = await select.locator('option', { hasText: `${namePrefix} (` }).first().getAttribute('value')
  await select.selectOption(value!)
}

/**
 * Waits for the page's own `<h1>` to match `codePrefix` (e.g. "TP-") before
 * reading it - a bare `.textContent()` right after a click doesn't wait for
 * the async create-then-navigate it triggered, so it can read the *previous*
 * page's heading instead of the new one's code.
 */
async function waitForHeadingCode(page: Page, codePrefix: string): Promise<string> {
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(new RegExp(`^${codePrefix}`))
  return (await heading.textContent())!.trim()
}

test('pmo@ can log in and reach the Projects page', async ({ page }) => {
  await page.goto('/')

  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()

  // Lands on My tasks (the default route, ADR 0014) once logged in.
  await expect(page.getByRole('heading', { name: 'My tasks', exact: true })).toBeVisible()

  await page.getByRole('link', { name: /^Projects$/ }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

  // ADR 0012: the access token is memory-only, but the httpOnly refresh
  // cookie survives a reload and restores the session silently - no bounce
  // to the login page.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Proto Requests' }).click()

  await expect(page.getByRole('heading', { name: 'Proto Requests', exact: true })).toBeVisible()
})

test('a Project is invisible to a Product Designer who is not a member (ADR 0013)', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'My tasks', exact: true })).toBeVisible()

  await page.getByRole('link', { name: /^Projects$/ }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

  const projectName = `Visibility Smoke ${Date.now()}`
  await page.getByLabel('Name').fill(projectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  // Creating navigates straight to the new Project's own detail page.
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()

  await page.getByRole('button', { name: 'Log out' }).click()

  // designer2@ was never added as a member - PMO creating it doesn't change
  // that; only the creating PMO (and ADMIN/MANAGEMENT, see-all roles - ADR
  // 0017 moved PMO itself off this list) can see it.
  await page.getByLabel('Email').fill(DESIGNER2_EMAIL)
  await page.getByLabel('Password').fill(DESIGNER2_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'My tasks', exact: true })).toBeVisible()

  await page.getByRole('link', { name: /^Projects$/ }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

  await expect(page.getByText(projectName)).not.toBeVisible()
})

test('ADR 0017: PMO is project-scoped - pmo2@ is invisible until added, then the last PMO cannot be removed', async ({
  page,
}) => {
  await page.goto('/')
  await logIn(page, EMAIL, PASSWORD)

  const projectName = `A1 Smoke ${Date.now()}`
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.getByLabel('Name').fill(projectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()
  const projectCode = (await page.locator('dt:text-is("Code") + dd').innerText()).trim()

  // pmo@ has a real task on this brand-new Project (no Tech Pack and no
  // designer member yet) - the thing pmo2@ must *not* see below. Scoped to
  // WAITING_FOR_DESIGN specifically (by link name, not a bare project-code
  // text search) - a Project this fresh also has no designer *or* engineer
  // member yet, so ADD_PRODUCT_DESIGNER/ADD_ENGINEER (ADR 0019) repeat the
  // same code in their own list items too.
  await page.getByRole('link', { name: 'My tasks' }).click()
  await expect(page.getByRole('link', { name: `Waiting for design on ${projectCode}.` })).toBeVisible()

  await logOut(page)

  // pmo2@ was never added as a member - sole creation by pmo@ doesn't
  // change that, same as any other non-see-all role (ADR 0013/0017).
  await logIn(page, PMO2_EMAIL, PMO2_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
  await expect(page.getByText(projectName)).not.toBeVisible()
  // "My tasks" is scoped the same way - pmo@'s own task above never appears.
  await page.getByRole('link', { name: 'My tasks' }).click()
  await expect(page.getByText(projectCode, { exact: false })).not.toBeVisible()

  await logOut(page)

  // pmo@ adds pmo2@ as a second PMO member.
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await addProjectMember(page, 'Priya PMO Two (pmo)')
  const removeButtons = page.getByRole('button', { name: 'Remove' })
  await expect(removeButtons).toHaveCount(2)
  // Two active PMOs now - either one's Remove button is enabled.
  for (const button of await removeButtons.all()) {
    await expect(button).toBeEnabled()
  }

  await logOut(page)

  // pmo2@ now sees and can open the same Project.
  await logIn(page, PMO2_EMAIL, PMO2_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await expect(page.getByText(projectName)).toBeVisible()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()

  await logOut(page)

  // pmo@ leaves - allowed, since pmo2@ remains.
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  // Anchored so "Priya PMO Two" never also matches "Priya PMO".
  const pmoRow = page.getByRole('list').locator('li', { hasText: /^Priya PMO \(pmo\)/ })
  await pmoRow.getByRole('button', { name: 'Remove' }).click()
  await expect(pmoRow).toHaveCount(0)

  await logOut(page)

  // pmo2@ is now the sole PMO - blocked from removing themselves, with an
  // explanation, not a silent disable.
  await logIn(page, PMO2_EMAIL, PMO2_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  const pmo2Row = page.getByRole('list').locator('li', { hasText: /^Priya PMO Two \(pmo\)/ })
  await expect(pmo2Row.getByRole('button', { name: 'Remove' })).toBeDisabled()
  await expect(pmo2Row).toContainText('The only PMO on this Project - add another PMO first.')
})

test('Stage 3->6 happy path: Tech Pack through to a completed, shipped Quality Order, with a second Merchandiser read-only', async ({
  page,
}) => {
  test.setTimeout(180_000) // many login/role switches, now through Stage 6 too; the 30s file default is too tight.

  const projectName = `Stage 4-6 Smoke ${Date.now()}`
  const manufacturerName = `Acme Smoke Fabrication ${Date.now()}`
  const qaResourceName = `Acme Smoke QA Labs ${Date.now()}`

  // --- PMO: create the Project, a Manufacturer, a QA resource (ADR 0020,
  // Stage 6), and add every role this path needs as a Project member (ADR
  // 0013 - none of them but PMO/ADMIN/MANAGEMENT are see-all). ---
  await page.goto('/')
  await logIn(page, EMAIL, PASSWORD)

  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.getByLabel('Name').fill(projectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()

  await addProjectMember(page, 'Deepa Designer (product_designer)')
  await addProjectMember(page, 'Emre Engineering (engineering)')
  await addProjectMember(page, 'Fran Finance (finance)')
  await addProjectMember(page, 'Milo Merchandiser (merchandiser)')
  await addProjectMember(page, 'Milo Merchandiser Two (merchandiser)')

  await page.getByRole('link', { name: 'Manufacturers' }).click()
  // Exact, not the default substring/case-insensitive match - "Contact name
  // (optional)" on the same form would otherwise also match "Name".
  await page.getByLabel('Name', { exact: true }).fill(manufacturerName)
  await page.getByRole('button', { name: 'Create manufacturer' }).click()
  await expect(page.getByText(manufacturerName)).toBeVisible()

  await page.getByRole('link', { name: 'QA Resources' }).click()
  // Explicit wait for the new page to land before filling, same reasoning
  // as the N8 test's own "Initial PMO" comment below: Manufacturers' own
  // "Name" field is still on screen right after the click (client-side
  // routing, no browser navigation event to wait on) - without this,
  // `getByLabel('Name', { exact: true }).fill(...)` can hit that stale
  // field instead of this page's own, leaving the real one blank and the
  // submit button stuck disabled.
  await expect(page.getByRole('heading', { name: 'QA Resources', exact: true })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill(qaResourceName)
  await page.getByRole('button', { name: 'Create QA resource' }).click()
  await expect(page.getByText(qaResourceName)).toBeVisible()

  await logOut(page)

  // --- PRODUCT_DESIGNER: upload v1. ---
  await logIn(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()

  await page.getByLabel('Files').setInputFiles({
    name: 'spec.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('tech pack spec bytes'),
  })
  await page.getByRole('button', { name: 'Create tech pack' }).click()
  const techPackCode = await waitForHeadingCode(page, 'TP-')

  await logOut(page)

  // --- ENGINEERING: confirm v1. ---
  await logIn(page, ENGINEERING_EMAIL, ENGINEERING_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await page.getByRole('link', { name: techPackCode }).click()
  await page.getByRole('button', { name: 'Confirm v1' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText(/Confirmed by Emre Engineering/)).toBeVisible()

  await logOut(page)

  // --- MANAGEMENT: approve - creates the Proto Request. ---
  await logIn(page, MANAGEMENT_EMAIL, MANAGEMENT_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await page.getByRole('link', { name: techPackCode }).click()
  await page.getByRole('radio', { name: 'Approved' }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('link', { name: /^View PR-/ }).click()
  const protoRequestCode = await waitForHeadingCode(page, 'PR-')

  await logOut(page)

  // --- PMO: assign the Manufacturer (Stage 4, steps 15-16). ---
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: 'Proto Requests' }).click()
  await page.locator('tr', { hasText: protoRequestCode }).getByRole('link').first().click()
  await page.getByLabel('Manufacturer').selectOption({ label: manufacturerName })
  await page.getByRole('button', { name: 'Assign' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click()
  // Scoped to the fact itself, not a loose text match - the picker's own
  // <option> for this manufacturer is still in the DOM (just inside a
  // "Reassign manufacturer" form now) and would otherwise double-match.
  await expect(page.locator('dt:text-is("Manufacturer") + dd')).toContainText(manufacturerName)

  await logOut(page)

  // --- FINANCE: upload the PO (step 17) - its first-ever task. ---
  await logIn(page, FINANCE_EMAIL, FINANCE_PASSWORD)
  await page.getByRole('link', { name: 'Proto Requests' }).click()
  await page.locator('tr', { hasText: protoRequestCode }).getByRole('link').first().click()
  await page.getByLabel('File').setInputFiles({
    name: 'po.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('purchase order bytes'),
  })
  await page.getByRole('button', { name: 'Upload PO' }).click()
  await expect(page.getByRole('button', { name: 'po.pdf' })).toBeVisible()

  await logOut(page)

  // --- PMO: confirm (step 19) - creates the Proto Work, releasing it to
  // the Work Queue. ---
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: 'Proto Requests' }).click()
  await page.locator('tr', { hasText: protoRequestCode }).getByRole('link').first().click()
  await page.getByLabel('Agreed delivery date').fill('2027-01-15')
  await page.getByRole('button', { name: 'Confirm Proto Request' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm Proto Request' }).click()
  await page.getByRole('link', { name: /^View PW-/ }).click()
  const protoWorkCode = await waitForHeadingCode(page, 'PW-')

  // --- PMO: assign the Merchandiser from here (step 20) - same control as
  // the Work Queue's, already on this page. ---
  await selectMerchandiserByNamePrefix(page, 'Milo Merchandiser')
  await page.getByRole('button', { name: 'Assign' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click()
  // Scoped for the same reason as the manufacturer check above - the
  // picker's own <option>s (now under "Reassign merchandiser") would
  // otherwise double-match a loose "Milo Merchandiser" text search.
  await expect(page.locator('dt:text-is("Assigned to") + dd')).toContainText('Milo Merchandiser')

  await logOut(page)

  // --- MERCHANDISER (the assignee): reconfirm the delivery date (step 22),
  // post an update (step 21), and complete it (step 23). ---
  await logIn(page, MERCHANDISER_EMAIL, MERCHANDISER_PASSWORD)
  await page.getByRole('link', { name: 'Work Queue' }).click()
  await page.getByRole('tab', { name: 'In progress' }).click()
  await page.locator('tr', { hasText: protoWorkCode }).getByRole('link').first().click()

  await page.getByLabel('Delivery date').fill('2027-02-01')
  await page.getByRole('button', { name: 'Reconfirm' }).click()
  // Scoped - the same date now also appears in the delivery-confirmation
  // history list below, which would double-match a loose text search.
  await expect(page.locator('dt:text-is("Current delivery date") + dd')).toContainText('Feb 1, 2027')

  await page.getByLabel('Add an update').fill('Manufacturer confirmed production start.')
  await page.getByRole('button', { name: 'Post update' }).click()
  await expect(page.getByText('Manufacturer confirmed production start.')).toBeVisible()

  await page.getByRole('button', { name: 'Mark complete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Mark complete' }).click()
  await expect(page.getByText('(completed)')).toBeVisible()

  // --- MERCHANDISER (still the same assignee - ADR 0020 point 4 seeds
  // Stage 6's own ownership from this): follow the auto-created Quality
  // Order's own cross-link, assign the QA resource (step 25), enter a PASS
  // inspection result with a report file (step 26), and submit (step 27). ---
  await page.getByRole('link', { name: /^View QO-/ }).click()
  const qualityOrderCode = await waitForHeadingCode(page, 'QO-')
  await expect(page.getByText('(awaiting QA, round 1)')).toBeVisible()

  await page.getByLabel('QA resource').selectOption({ label: qaResourceName })
  await page.getByRole('button', { name: 'Assign' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click()
  await expect(page.locator('dt:text-is("QA resource") + dd')).toContainText(qaResourceName)

  await page.getByRole('radio', { name: 'Pass' }).click()
  await page.getByLabel('Report file(s) (optional)').setInputFiles({
    name: 'inspection-report.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('inspection report bytes'),
  })
  await page.getByRole('button', { name: 'Save inspection result' }).click()
  await expect(page.getByText('(inspected, round 1)')).toBeVisible()

  await page.getByRole('button', { name: 'Submit for approval' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Submit for approval' }).click()
  await expect(page.getByText('(submitted, round 1)')).toBeVisible()

  await logOut(page)

  // --- PRODUCT_DESIGNER: decide - §13's dual sign-off, first half. ---
  await logIn(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await page.getByRole('link', { name: 'Quality Orders' }).click()
  await page.getByRole('tab', { name: 'Submitted' }).click()
  await page.locator('tr', { hasText: qualityOrderCode }).getByRole('link').first().click()
  await page.getByRole('radio', { name: 'Approved' }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await expect(page.locator('dt:text-is("Product Designer decision") + dd')).toContainText('APPROVED')

  await logOut(page)

  // --- PMO: decide - the second half. Both APPROVED creates Shipping in
  // the same transaction (ADR 0020, §13's hard rule). ---
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: 'Quality Orders' }).click()
  await page.getByRole('tab', { name: 'Submitted' }).click()
  await page.locator('tr', { hasText: qualityOrderCode }).getByRole('link').first().click()
  await page.getByRole('radio', { name: 'Approved' }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('(approved, round 1)')).toBeVisible()
  await page.getByRole('link', { name: /^View SHP-/ }).click()
  const shippingCode = await waitForHeadingCode(page, 'SHP-')
  // PMO can see Shipping (layer A only) but has no ownership here - no
  // carve-in, Shipping has no column of its own (ADR 0020 point 7/4).
  await expect(page.getByRole('heading', { name: 'Complete shipping' })).toHaveCount(0)

  await logOut(page)

  // --- MERCHANDISER (still the assignee, read through the Quality Order's
  // own assignedMerchandiserId): completes shipping (step 29) - courier,
  // tracking, expected delivery date, in one call. "Completed" is a
  // data-entry fact only (point 7) - Sample Review is Slice D's. ---
  await logIn(page, MERCHANDISER_EMAIL, MERCHANDISER_PASSWORD)
  await page.getByRole('link', { name: 'Quality Orders' }).click()
  await page.getByRole('tab', { name: 'Approved' }).click()
  await page.locator('tr', { hasText: qualityOrderCode }).getByRole('link').first().click()
  await page.getByRole('link', { name: /^View SHP-/ }).click()
  await expect(page.getByRole('heading', { name: shippingCode })).toBeVisible()

  await page.getByLabel('Courier').fill('DHL')
  await page.getByLabel('Tracking number').fill('TRACK-SMOKE-1')
  await page.getByLabel('Expected delivery date').fill('2027-03-01')
  await page.getByRole('button', { name: 'Complete shipping' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Complete shipping' }).click()
  await expect(page.getByText('(completed)')).toBeVisible()
  await expect(page.locator('dt:text-is("Courier") + dd')).toContainText('DHL')

  await logOut(page)

  // --- A second Merchandiser, a Project member but not the assignee: sees
  // the whole page (ADR 0015 point 9, layer A only), but none of the three
  // ownership-restricted controls (point 7, revised - no ADMIN carve-in
  // either, but there's no ADMIN in this path to check that part here). ---
  await logIn(page, MERCHANDISER2_EMAIL, MERCHANDISER2_PASSWORD)
  await page.getByRole('link', { name: 'Work Queue' }).click()
  await page.getByRole('tab', { name: 'Completed' }).click()
  await page.locator('tr', { hasText: protoWorkCode }).getByRole('link').first().click()

  await expect(page.getByRole('heading', { name: protoWorkCode })).toBeVisible()
  await expect(page.getByText('(completed)')).toBeVisible()
  await expect(page.locator('dt:text-is("Manufacturer") + dd')).toContainText(manufacturerName)
  await expect(page.locator('dt:text-is("Current delivery date") + dd')).toContainText('Feb 1, 2027')
  await expect(page.getByText('Manufacturer confirmed production start.')).toBeVisible()

  await expect(page.getByRole('heading', { name: 'Reconfirm delivery date' })).toHaveCount(0)
  await expect(page.getByLabel('Add an update')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark complete' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Reassign merchandiser' })).toHaveCount(0)

  // --- The same check, one stage further: sees the completed Quality
  // Order and Shipping read-only too, none of Stage 6's own ownership-
  // restricted controls either (ADR 0020 point 4). ---
  await page.getByRole('link', { name: /^View QO-/ }).click()
  await expect(page.getByRole('heading', { name: qualityOrderCode })).toBeVisible()
  await expect(page.getByText('(approved, round 1)')).toBeVisible()
  await expect(page.locator('dt:text-is("QA resource") + dd')).toContainText(qaResourceName)
  await expect(page.getByRole('heading', { name: 'Reassign merchandiser' })).toHaveCount(0)
  await expect(page.getByLabel('Add an update')).toHaveCount(0)

  await page.getByRole('link', { name: /^View SHP-/ }).click()
  await expect(page.getByRole('heading', { name: shippingCode })).toBeVisible()
  await expect(page.getByText('(completed)')).toBeVisible()
  await expect(page.locator('dt:text-is("Courier") + dd')).toContainText('DHL')
  await expect(page.getByRole('heading', { name: 'Complete shipping' })).toHaveCount(0)
})

test('D1 (ADR 0018): Project cancel/reopen, cancel blocked by an unconfirmed Proto Request, and fresh-record deletes', async ({
  page,
}) => {
  test.setTimeout(120_000) // many login/role switches, same reasoning as the Stage 3->5 test.

  // --- Cancel an empty Project (zero Tech Packs) - PMO cancels, PMO has no
  // Reopen button (ADMIN only, a correction/override not a routine
  // planning action), ADMIN reopens it. ---
  await page.goto('/')
  await logIn(page, EMAIL, PASSWORD)

  const emptyProjectName = `D1 Cancel Smoke ${Date.now()}`
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.getByLabel('Name').fill(emptyProjectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: emptyProjectName })).toBeVisible()

  await page.getByRole('button', { name: 'Cancel project' }).click()
  await page.getByRole('dialog').getByLabel('Reason').fill('No longer needed')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel project' }).click()
  await expect(page.getByText(/Cancelled by Priya PMO/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reopen project' })).toHaveCount(0)

  await logOut(page)
  await logIn(page, ADMIN_EMAIL, ADMIN_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: emptyProjectName }).getByRole('link').first().click()
  await page.getByRole('button', { name: 'Reopen project' }).click()
  await page.getByRole('dialog').getByLabel('Reason').fill('Back on track')
  await page.getByRole('dialog').getByRole('button', { name: 'Reopen project' }).click()
  await expect(page.locator('dt:text-is("Status") + dd')).toContainText('Active')

  // --- Delete a brand-new user, while still ADMIN. ---
  await page.getByRole('link', { name: 'Users' }).click()
  const newUserEmail = `d1-smoke-user-${Date.now()}@kyvera.dev`
  await page.getByLabel('Name', { exact: true }).fill('D1 Smoke User')
  await page.getByLabel('Email').fill(newUserEmail)
  await page.getByRole('button', { name: 'Create user' }).click()
  await expect(page.getByText('D1 Smoke User')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  const newUserRow = page.locator('tr', { hasText: 'D1 Smoke User' })
  await newUserRow.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('D1 Smoke User')).toHaveCount(0)

  await logOut(page)

  // --- A Project with an unconfirmed Proto Request: a remark gets deleted
  // along the way too (fresh, before anything's happened on the version -
  // once Engineering confirms it, a new remark could still be posted but
  // never deleted, ADR 0018's own review-history rule). ---
  await logIn(page, EMAIL, PASSWORD)
  const blockedProjectName = `D1 Blocked Smoke ${Date.now()}`
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.getByLabel('Name').fill(blockedProjectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: blockedProjectName })).toBeVisible()
  await addProjectMember(page, 'Deepa Designer (product_designer)')
  await addProjectMember(page, 'Emre Engineering (engineering)')

  // --- A fresh, unused Manufacturer - created then deleted, while still PMO. ---
  const manufacturerName = `D1 Smoke Fab ${Date.now()}`
  await page.getByRole('link', { name: 'Manufacturers' }).click()
  await page.getByLabel('Name', { exact: true }).fill(manufacturerName)
  await page.getByRole('button', { name: 'Create manufacturer' }).click()
  await expect(page.getByText(manufacturerName)).toBeVisible()
  const manufacturerRow = page.locator('tr', { hasText: manufacturerName })
  await manufacturerRow.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(manufacturerName)).toHaveCount(0)

  await logOut(page)

  await logIn(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: blockedProjectName }).getByRole('link').first().click()
  await page.getByLabel('Files').setInputFiles({
    name: 'spec.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('tech pack spec bytes'),
  })
  await page.getByRole('button', { name: 'Create tech pack' }).click()
  const blockedTechPackCode = await waitForHeadingCode(page, 'TP-')

  await logOut(page)

  await logIn(page, ENGINEERING_EMAIL, ENGINEERING_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: blockedProjectName }).getByRole('link').first().click()
  await page.getByRole('link', { name: blockedTechPackCode }).click()

  await page.getByLabel('Add a remark').fill('needs a tweak')
  await page.getByRole('button', { name: 'Post remark' }).click()
  await expect(page.getByText('needs a tweak')).toBeVisible()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(/^Remark deleted by Emre Engineering/)).toBeVisible()

  await page.getByRole('button', { name: 'Confirm v1' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText(/Confirmed by Emre Engineering/)).toBeVisible()

  await logOut(page)

  await logIn(page, MANAGEMENT_EMAIL, MANAGEMENT_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: blockedProjectName }).getByRole('link').first().click()
  await page.getByRole('link', { name: blockedTechPackCode }).click()
  await page.getByRole('radio', { name: 'Approved' }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
  await page.getByRole('link', { name: /^View PR-/ }).click()
  const blockedProtoRequestCode = await waitForHeadingCode(page, 'PR-')

  await logOut(page)

  // PMO tries to cancel the Project - refused, naming the unconfirmed Proto
  // Request, and the Project is still Active.
  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: blockedProjectName }).getByRole('link').first().click()
  await page.getByRole('button', { name: 'Cancel project' }).click()
  await page.getByRole('dialog').getByLabel('Reason').fill('Trying anyway')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel project' }).click()
  await expect(page.getByRole('alert')).toContainText(blockedProtoRequestCode)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('dt:text-is("Status") + dd')).toContainText('Active')
})

test('N8 (ADR 0019): deactivation is blocked by default, "Deactivate anyway" shows a real link and overrides it', async ({
  page,
}) => {
  await page.goto('/')
  await logIn(page, ADMIN_EMAIL, ADMIN_PASSWORD)

  // A fresh, throwaway PMO - never the seeded pmo@kyvera.dev, which other
  // tests (including re-runs of this one) still need active and able to
  // log in.
  const pmoName = `N8 Smoke PMO ${Date.now()}`
  await page.getByRole('link', { name: 'Users' }).click()
  await page.getByLabel('Name', { exact: true }).fill(pmoName)
  await page.getByLabel('Email').fill(`n8-smoke-pmo-${Date.now()}@kyvera.dev`)
  await page.getByLabel('Role').selectOption('PMO')
  await page.getByRole('button', { name: 'Create user' }).click()
  await page.waitForSelector(`text=${pmoName}`)
  await page.getByRole('button', { name: 'Done' }).click()

  // ADMIN creates a Project with this fresh PMO as its Initial PMO (ADR
  // 0017 point 6) - makes them the Project's sole PMO member without ever
  // having to log in as them.
  const projectName = `N8 Smoke ${Date.now()}`
  await page.getByRole('link', { name: /^Projects$/ }).click()
  // This is the one call site that arrives here straight from the Users
  // page, which has its own "Name" field (NewUserForm) - without waiting
  // for the new page to actually land, `getByLabel('Name').fill(...)` can
  // hit that stale, just-emptied field mid-navigation instead of this
  // page's own, leaving the real one blank and the submit button stuck
  // disabled. Every other project-creation call site in this file arrives
  // here directly, so it never collides with another "Name" field.
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
  await page.getByLabel('Name').fill(projectName)
  // exact: true - ADMIN's "Initial PMO" <select> (rendered only for this
  // actor) picks up its own <option> text as part of its computed
  // accessible name, which can substring-match 'Product' depending on the
  // browser's accname implementation; every other call site here logs in
  // as PMO, where that picker never renders at all.
  await page.getByLabel('Product', { exact: true }).fill('Widget')
  const initialPmoPicker = page.getByLabel('Initial PMO')
  await initialPmoPicker.selectOption({ label: pmoName })
  // The picker's own fetch can still be in flight when selectOption runs;
  // wait for the selection to actually land in state (button-enabled is the
  // same `pmoUserId !== ''` check) rather than clicking straight away and
  // getting a 30s "element is not enabled" timeout with no clue why.
  await expect(initialPmoPicker).not.toHaveValue('')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()
  const projectCode = (await page.locator('dt:text-is("Code") + dd').innerText()).trim()

  // The last-active-PMO block (row 2) fires the instant ADMIN tries to
  // deactivate this fresh PMO - they're its only active member.
  await page.getByRole('link', { name: 'Users' }).click()
  const pmoRow = page.locator('tr', { hasText: pmoName })
  await pmoRow.getByRole('button', { name: 'Deactivate' }).click()

  const firstDialog = page.getByRole('dialog').first()
  await expect(firstDialog).toContainText('signed out everywhere')
  await firstDialog.getByRole('button', { name: 'Deactivate' }).click()

  // Blocked - a second dialog opens with a real link to the affected Project,
  // not just a sentence naming it.
  const secondDialog = page.getByRole('dialog', { name: /anyway/ })
  await expect(secondDialog).toContainText(projectCode)
  const projectLink = secondDialog.getByRole('link', { name: projectCode })
  await expect(projectLink).toHaveAttribute('href', new RegExp(`/projects/`))

  await secondDialog.getByRole('button', { name: 'Deactivate anyway' }).click()
  await expect(pmoRow).toContainText('Inactive')

  // The safety net: ADD_PMO reappears for ADMIN, live-computed, no extra
  // state the override needed to write for this row.
  await page.getByRole('link', { name: 'My tasks' }).click()
  await expect(page.getByText(new RegExp(`Add a PMO to ${projectCode}`))).toBeVisible()
})

test('N8 (ADR 0019): removing the last active Engineering member is blocked, naming the Project', async ({ page }) => {
  await page.goto('/')
  await logIn(page, EMAIL, PASSWORD)

  const projectName = `N8 Engineer Smoke ${Date.now()}`
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.getByLabel('Name').fill(projectName)
  await page.getByLabel('Product').fill('Widget')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible()

  await addProjectMember(page, 'Deepa Designer (product_designer)')
  await addProjectMember(page, 'Emre Engineering (engineering)')

  // Only PRODUCT_DESIGNER/ADMIN can create a Tech Pack - switch to the
  // designer for this one step, then back to PMO to attempt the removal.
  await logOut(page)
  await logIn(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()
  await page.getByLabel('Files').setInputFiles({
    name: 'spec.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('tech pack spec bytes'),
  })
  await page.getByRole('button', { name: 'Create tech pack' }).click()
  await waitForHeadingCode(page, 'TP-')
  await logOut(page)

  await logIn(page, EMAIL, PASSWORD)
  await page.getByRole('link', { name: /^Projects$/ }).click()
  await page.locator('tr', { hasText: projectName }).getByRole('link').first().click()

  // Emre is still the only active Engineering member, and the version just
  // uploaded has no confirmation yet - removal is refused.
  const engineeringRow = page.getByRole('list').locator('li', { hasText: /^Emre Engineering \(engineering\)/ })
  await engineeringRow.getByRole('button', { name: 'Remove' }).click()

  await expect(engineeringRow).toContainText('the only active ENGINEERING')
})
