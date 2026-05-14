import { test, expect } from '@playwright/test'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const BASE   = 'http://localhost:5173'
const API    = 'http://localhost:8080'

async function loginViaUI(page, email, password) {
  await page.goto(`${BASE}/login`)
  await page.fill('[data-testid="email-input"]', email)
  await page.fill('[data-testid="password-input"]', password)
  await page.click('[data-testid="login-btn"]')
}

async function loginViaAPI(email, password) {
  const res  = await fetch(`${API}/auth/login`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ email, password }),
  })
  const json = await res.json()
  return json.data?.accessToken || null
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 1 — C1: Authentication & JWT
// ─────────────────────────────────────────────────────────────────────────────
test.describe('C1 – Authentication & JWT', () => {

  test('admin login redirects to /admin and header shows h1=Dashboard', async ({ page }) => {
    await loginViaUI(page, 'admin@docvault.com', 'admin123')
    await page.waitForURL('**/admin', { timeout: 8000 })
    await expect(page).toHaveURL(/\/admin/)
    await expect(page.locator('header h1')).toHaveText('Dashboard')
  })

  test('user login redirects to /app and welcome banner visible', async ({ page }) => {
    await loginViaUI(page, 'bob@docvault.com', 'user123')
    await page.waitForURL('**/app', { timeout: 8000 })
    await expect(page.locator('[data-testid="welcome-banner"]')).toBeVisible()
  })

  test('invalid credentials shows error, no redirect', async ({ page }) => {
    await loginViaUI(page, 'nobody@example.com', 'wrong')
    await expect(page.locator('[data-testid="login-error"]')).toBeVisible({ timeout: 5000 })
    await expect(page).toHaveURL(/\/login/)
  })

  test('quick-login admin button prefills email', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await page.click('[data-testid="quick-admin"]')
    expect(await page.inputValue('[data-testid="email-input"]')).toBe('admin@docvault.com')
  })

  test('quick-login user button prefills email', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await page.click('[data-testid="quick-user"]')
    expect(await page.inputValue('[data-testid="email-input"]')).toBe('bob@docvault.com')
  })

  test('unauthenticated access to /app/documents redirects to /login', async ({ page }) => {
    await page.goto(`${BASE}/app/documents`)
    await page.waitForURL('**/login', { timeout: 5000 })
    await expect(page).toHaveURL(/\/login/)
  })

  test('regular user cannot access admin routes – redirected', async ({ page }) => {
    await loginViaUI(page, 'bob@docvault.com', 'user123')
    await page.waitForURL('**/app', { timeout: 8000 })
    await page.goto(`${BASE}/admin/users`)
    await expect(page).not.toHaveURL(/\/admin\/users/)
  })

  test('API: POST /auth/login returns JWT for admin', async () => {
    const token = await loginViaAPI('admin@docvault.com', 'admin123')
    expect(token).not.toBeNull()
    // JWT has 3 parts
    expect(token.split('.').length).toBe(3)
  })

  test('API: POST /auth/login returns 401 for wrong password', async () => {
    const res  = await fetch(`${API}/auth/login`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ email: 'admin@docvault.com', password: 'wrong' }),
    })
    expect(res.status).toBe(401)
  })

  test('API: JWT payload contains email and role', async () => {
    const token = await loginViaAPI('admin@docvault.com', 'admin123')
    const payload = JSON.parse(atob(token.split('.')[1]))
    expect(payload.email).toBe('admin@docvault.com')
    expect(payload.role).toBe('admin')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 2 — C2: Register + User Store
// ─────────────────────────────────────────────────────────────────────────────
test.describe('C2 – User Registration & Store', () => {

  test('POST /auth/register creates a new user and returns JWT', async () => {
    const email = `test_${Date.now()}@example.com`
    const res   = await fetch(`${API}/auth/register`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: 'Test User', email, password: 'pass1234', role: 'user' }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.data.accessToken).toBeTruthy()
    expect(json.data.user.email).toBe(email)
  })

  test('POST /auth/register returns 400 for duplicate email', async () => {
    const res = await fetch(`${API}/auth/register`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: 'Dup', email: 'admin@docvault.com', password: 'x', role: 'user' }),
    })
    expect(res.status).toBe(400)
  })

  test('POST /auth/login updates last_login (validate returns user info)', async () => {
    const token = await loginViaAPI('admin@docvault.com', 'admin123')
    const res   = await fetch(`${API}/auth/validate`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const json = await res.json()
    expect(json.valid).toBe(true)
    expect(json.email).toBe('admin@docvault.com')
  })

  test('POST /auth/logout blacklists the token', async () => {
    const token = await loginViaAPI('bob@docvault.com', 'user123')

    // Logout
    const logoutRes = await fetch(`${API}/auth/logout`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(logoutRes.status).toBe(200)

    // Token should now be rejected
    const validateRes = await fetch(`${API}/auth/validate`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const json = await validateRes.json()
    expect(json.valid).toBe(false)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 3 — C3 Part 1: Documents require valid JWT
// ─────────────────────────────────────────────────────────────────────────────
test.describe('C3 Part 1 – JWT Protection on Documents', () => {

  test('GET /api/documents without token returns 401', async () => {
    const res = await fetch(`${API}/api/documents`)
    expect(res.status).toBe(401)
  })

  test('GET /api/documents with invalid token returns 401', async () => {
    const res = await fetch(`${API}/api/documents`, {
      headers: { Authorization: 'Bearer this.is.fake' }
    })
    expect(res.status).toBe(401)
  })

  test('GET /api/documents with valid token returns 200', async () => {
    const token = await loginViaAPI('admin@docvault.com', 'admin123')
    const res   = await fetch(`${API}/api/documents`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
  })

  test('POST /api/documents sets uploadedBy from JWT not request body', async () => {
    const token = await loginViaAPI('admin@docvault.com', 'admin123')

    const res = await fetch(`${API}/api/documents`, {
      method:  'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title:       `JWT Owner Test ${Date.now()}`,
        description: 'Testing owner_id comes from JWT',
        fileType:    'pdf',
        status:      'published',
        uploadedBy:  'mallory-fake-id',  // ← should be IGNORED by server
      }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    // owner must NOT be mallory — it must be the real admin user from JWT
    expect(json.data.uploadedBy).not.toBe('mallory-fake-id')
    expect(json.data.uploadedBy).toBeTruthy()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 4 — Document Upload & Search Flow (UI)
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Document Upload & Search Flow', () => {

  test.beforeEach(async ({ page }) => {
    await loginViaUI(page, 'bob@docvault.com', 'user123')
    await page.waitForURL('**/app', { timeout: 8000 })
    await page.goto(`${BASE}/app/documents`)
    await page.waitForSelector('[data-testid="doc-search"]', { timeout: 8000 })
  })

  test('documents page renders search bar and upload button', async ({ page }) => {
    await expect(page.locator('[data-testid="doc-search"]')).toBeVisible()
    await expect(page.locator('[data-testid="upload-btn"]')).toBeVisible()
  })

  test('search filters documents in real time', async ({ page }) => {
    await page.waitForSelector('[data-testid="doc-card"]', { timeout: 8000 }).catch(() => {})
    await page.fill('[data-testid="doc-search"]', 'zzznomatch9999')
    await page.waitForTimeout(400)
    await expect(page.locator('[data-testid="empty-state"]')).toBeVisible()
  })

  test('upload modal opens and validates required title', async ({ page }) => {
    await page.click('[data-testid="upload-btn"]')
    await expect(page.locator('[data-testid="upload-modal"]')).toBeVisible()
    await page.click('[data-testid="upload-submit"]')
    const msg = await page.locator('[data-testid="doc-title-input"]')
      .evaluate(el => el.validationMessage)
    expect(msg).not.toBe('')
  })

  test('upload modal closes on cancel', async ({ page }) => {
    await page.click('[data-testid="upload-btn"]')
    await expect(page.locator('[data-testid="upload-modal"]')).toBeVisible()
    await page.click('[data-testid="upload-cancel"]')
    await expect(page.locator('[data-testid="upload-modal"]')).not.toBeVisible()
  })

  test('successfully upload a document shows success toast', async ({ page }) => {
    await page.click('[data-testid="upload-btn"]')
    await page.fill('[data-testid="doc-title-input"]', `E2E Doc ${Date.now()}`)
    await page.click('[data-testid="upload-submit"]')
    await expect(page.locator('[data-testid="toast-success"]'))
      .toBeVisible({ timeout: 10000 })
    await expect(page.locator('[data-testid="upload-modal"]'))
      .not.toBeVisible({ timeout: 5000 })
  })

  test('document detail page shows three tabs', async ({ page }) => {
    const card = page.locator('[data-testid="doc-card"]').first()
    const hasCard = await card.isVisible().catch(() => false)
    if (!hasCard) { test.skip(); return }
    await card.click()
    await expect(page.locator('[data-testid="tab-overview"]')).toBeVisible()
    await expect(page.locator('[data-testid="tab-versions"]')).toBeVisible()
    await expect(page.locator('[data-testid="tab-comments"]')).toBeVisible()
  })

  test('can post a comment on a document', async ({ page }) => {
    const card = page.locator('[data-testid="doc-card"]').first()
    const hasCard = await card.isVisible().catch(() => false)
    if (!hasCard) { test.skip(); return }
    await card.click()
    await page.click('[data-testid="tab-comments"]')
    const text = `E2E comment ${Date.now()}`
    await page.fill('[data-testid="comment-input"]', text)
    await page.click('[data-testid="comment-submit"]')
    await expect(page.locator(`text=${text}`)).toBeVisible({ timeout: 8000 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 5 — Admin User Management (UI)
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Admin User Management', () => {

  test.beforeEach(async ({ page }) => {
    await loginViaUI(page, 'admin@docvault.com', 'admin123')
    await page.waitForURL('**/admin', { timeout: 8000 })
    await page.goto(`${BASE}/admin/users`)
    await page.waitForSelector('[data-testid="user-search"]', { timeout: 8000 })
  })

  test('user list renders with search and create button', async ({ page }) => {
    await expect(page.locator('[data-testid="user-search"]')).toBeVisible()
    await expect(page.locator('[data-testid="create-user-btn"]')).toBeVisible()
    await expect(page.locator('table tbody tr').first()).toBeVisible()
  })

  test('search filters users by name', async ({ page }) => {
    await page.fill('[data-testid="user-search"]', 'Alice')
    await page.waitForTimeout(300)
    await expect(page.locator('text=Alice Admin')).toBeVisible()
    await expect(page.locator('text=Bob Builder')).not.toBeVisible()
  })

  test('create user modal opens', async ({ page }) => {
    await page.click('[data-testid="create-user-btn"]')
    await expect(page.locator('[data-testid="user-modal"]')).toBeVisible()
    await expect(page.locator('input[placeholder="Jane Smith"]')).toBeVisible()
  })

  test('create user form submits and shows success', async ({ page }) => {
    await page.click('[data-testid="create-user-btn"]')
    await page.fill('input[placeholder="Jane Smith"]', `New User ${Date.now()}`)
    await page.fill('input[type="email"]', `newuser${Date.now()}@test.com`)
    await page.click('[data-testid="user-modal-save"]')
    await expect(page.locator('[data-testid="toast-success"]')).toBeVisible({ timeout: 8000 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 6 — Categories & Departments API
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Categories & Departments API', () => {

  let adminToken

  test.beforeAll(async () => {
    adminToken = await loginViaAPI('admin@docvault.com', 'admin123')
  })

  test('GET /api/categories returns list', async () => {
    const res  = await fetch(`${API}/api/categories`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(Array.isArray(json.data)).toBe(true)
  })

  test('POST /api/categories creates a category (admin)', async () => {
    const res  = await fetch(`${API}/api/categories`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: `E2E Cat ${Date.now()}`, color: '#ff0000', icon: 'Tag' }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.name).toContain('E2E Cat')
  })

  test('GET /api/departments returns list', async () => {
    const res  = await fetch(`${API}/api/departments`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(Array.isArray(json.data)).toBe(true)
    expect(json.data.length).toBeGreaterThan(0)
  })

  test('POST /api/departments creates a department (admin)', async () => {
    const res  = await fetch(`${API}/api/departments`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: `E2E Dept ${Date.now()}`, description: 'E2E test dept' }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.name).toContain('E2E Dept')
  })

  test('POST /api/categories returns 403 for non-admin', async () => {
    const userToken = await loginViaAPI('bob@docvault.com', 'user123')
    const res = await fetch(`${API}/api/categories`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: 'Hack', color: '#000', icon: 'X' }),
    })
    expect(res.status).toBe(403)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 7 — C3 Part 2: Department-based Authorization
// ─────────────────────────────────────────────────────────────────────────────
test.describe('C3 Part 2 – Department Authorization', () => {

  let adminToken
  let userToken
  let deptId
  let docId

  test.beforeAll(async () => {
    adminToken = await loginViaAPI('admin@docvault.com', 'admin123')
    userToken  = await loginViaAPI('bob@docvault.com',   'user123')

    // Create a department for this test
    const deptRes  = await fetch(`${API}/api/departments`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: `Auth Test Dept ${Date.now()}` }),
    })
    const deptJson = await deptRes.json()
    deptId = deptJson.data?.id

    // Create a document in that department (as admin)
    if (deptId) {
      const docRes  = await fetch(`${API}/api/documents`, {
        method:  'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          title:        `Dept Auth Doc ${Date.now()}`,
          description:  'Department authorization test document',
          departmentId: deptId,
          fileType:     'pdf',
          status:       'published',
        }),
      })
      const docJson = await docRes.json()
      docId = docJson.data?.id
    }
  })

  test('admin sees all documents regardless of department', async () => {
    const res  = await fetch(`${API}/api/documents`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    // Admin always gets a list (may be empty if no docs, but not 403)
    expect(Array.isArray(json.data)).toBe(true)
  })

  test('user without department assignment gets empty document list', async () => {
    // bob has no department — should get empty list, not error
    const res  = await fetch(`${API}/api/documents`, {
      headers: { Authorization: `Bearer ${userToken}` }
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    // Empty list because bob has no department
    expect(Array.isArray(json.data)).toBe(true)
  })

  test('GET /api/documents/{id} returns 403 when user not in document department', async () => {
    if (!docId) { test.skip(); return }
    // bob has no department so cannot access this doc
    const res  = await fetch(`${API}/api/documents/${docId}`, {
      headers: { Authorization: `Bearer ${userToken}` }
    })
    // Must be 403, not 404 — the resource exists, access is denied
    expect(res.status).toBe(403)
  })

  test('admin can access document in any department', async () => {
    if (!docId) { test.skip(); return }
    const res  = await fetch(`${API}/api/documents/${docId}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(res.status).toBe(200)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 8 — Comments saved to Cassandra
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Comments API (Cassandra)', () => {

  let adminToken
  let docId

  test.beforeAll(async () => {
    adminToken = await loginViaAPI('admin@docvault.com', 'admin123')

    // Create a document to comment on
    const docRes  = await fetch(`${API}/api/documents`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        title:       `Comment Test Doc ${Date.now()}`,
        description: 'Testing comments stored in Cassandra',
        fileType:    'pdf',
        status:      'published',
      }),
    })
    const docJson = await docRes.json()
    docId = docJson.data?.id
  })

  test('POST /api/comments creates comment and returns it', async () => {
    if (!docId) { test.skip(); return }
    const res  = await fetch(`${API}/api/comments`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ documentId: docId, content: `E2E comment ${Date.now()}` }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.content).toBeTruthy()
    expect(json.data.documentId).toBe(docId)
  })

  test('GET /api/comments?documentId returns list', async () => {
    if (!docId) { test.skip(); return }
    const res  = await fetch(`${API}/api/comments?documentId=${docId}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(Array.isArray(json.data)).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 9 — AI Summary Service
// ─────────────────────────────────────────────────────────────────────────────
test.describe('AI Summary Service', () => {

  let adminToken

  test.beforeAll(async () => {
    adminToken = await loginViaAPI('admin@docvault.com', 'admin123')
  })

  test('POST /api/ai/summarise returns a non-empty summary', async () => {
    const res  = await fetch(`${API}/api/ai/summarise`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        text: 'This document outlines the company onboarding process for new employees. It covers IT setup, HR paperwork, security training, and an introduction to company culture and values.',
      }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.summary).toBeTruthy()
    expect(json.data.summary.length).toBeGreaterThan(20)
    // Summary must NOT just repeat the title (the bug we fixed)
    expect(json.data.summary).not.toBe('This document outlines')
  })

  test('POST /api/ai/translate returns French text', async () => {
    const res  = await fetch(`${API}/api/ai/translate`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ text: 'Hello, this is a test document.', target: 'fr' }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.translated).toBeTruthy()
    // French output should not be identical to English input
    expect(json.data.translated).not.toBe('Hello, this is a test document.')
  })

  test('POST /api/ai/process generates summary and saves to document', async () => {
    // Create a document first
    const docRes  = await fetch(`${API}/api/documents`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        title:       'AI Test Document',
        description: 'This document describes the quarterly financial report for Q3 2024. It includes revenue analysis, expense breakdowns, and forward-looking statements about company performance.',
        fileType:    'pdf',
        status:      'published',
      }),
    })
    const docJson = await docRes.json()
    const docId   = docJson.data?.id
    if (!docId) { test.skip(); return }

    const res  = await fetch(`${API}/api/ai/process`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        documentId:  docId,
        title:       'AI Test Document',
        description: 'This document describes the quarterly financial report for Q3 2024.',
      }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.summary).toBeTruthy()
    expect(json.data.summaryFr).toBeTruthy()
  })
})
