// ─────────────────────────────────────────────────────────────────────────────
// DocVault API service
// When VITE_API_BASE_URL is set → talks to Spring Boot Gateway with JWT
// Otherwise                    → talks to json-server (local dev fallback)
// ─────────────────────────────────────────────────────────────────────────────

const GATEWAY    = import.meta.env.VITE_API_BASE_URL || ''
const USE_BACKEND = Boolean(import.meta.env.VITE_API_BASE_URL)

// ── Token store ───────────────────────────────────────────────────────────────
const TOKEN_KEY = 'docvault_token'
export const tokenStore = {
  get:     ()      => localStorage.getItem(TOKEN_KEY),
  set:     (t)     => localStorage.setItem(TOKEN_KEY, t),
  clear:   ()      => localStorage.removeItem(TOKEN_KEY),
  headers: () => {
    const t = localStorage.getItem(TOKEN_KEY)
    return t ? { Authorization: `Bearer ${t}` } : {}
  }
}

register: async (name, email, password, role) => {
  const res = await fetch(`${GATEWAY}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password, role }),
  })

  const json = await res.json()
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Register failed')
  }

  return json.data
}

// ── Core fetchers ─────────────────────────────────────────────────────────────
async function gatewayReq(path, options = {}) {
  const res = await fetch(`${GATEWAY}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...tokenStore.headers(),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  if (res.status === 401) { tokenStore.clear(); window.location.href = '/login'; throw new Error('Session expired') }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.message || `API error ${res.status}`)
  }
  if (res.status === 204) return null
  const json = await res.json()
  return json.data !== undefined ? json.data : json
}

async function jsonReq(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  if (!res.ok) throw new Error(`API error ${res.status}`)
  if (res.status === 204) return null
  return res.json()
}

function qs(p) {
  const s = Object.entries(p)
    .filter(([, v]) => v !== undefined && v !== '' && v !== null)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  return s ? `?${s}` : ''
}

// ── S3 direct upload helper ───────────────────────────────────────────────────
// 1. Get pre-signed PUT URL from backend
// 2. PUT file directly to S3 from browser
// 3. Return the s3Key for saving in document record
export async function uploadFileToS3(file, documentId) {
  if (!USE_BACKEND) {
    // Local dev: simulate S3 upload
    console.log('[S3] Simulated upload for', file.name)
    return `documents/${documentId || 'local'}/${file.name}`
  }

  // Step 1: get pre-signed upload URL
  const presigned = await gatewayReq('/api/presigned/upload', {
    method: 'POST',
    body: {
      documentId: documentId || crypto.randomUUID(),
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
    }
  })

  // Step 2: PUT file directly to S3 (no auth headers — pre-signed URL handles auth)
  const uploadRes = await fetch(presigned.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  })

  if (!uploadRes.ok) throw new Error(`S3 upload failed: ${uploadRes.status}`)
  console.log('[S3] File uploaded to key:', presigned.s3Key)
  return presigned.s3Key
}

// ─────────────────────────────────────────────────────────────────────────────
// API NAMESPACE
// ─────────────────────────────────────────────────────────────────────────────
export const api = {

  // ── AUTH ────────────────────────────────────────────────────────────────────
  auth: {
    login: async (email, password) => {
      if (!USE_BACKEND) {
        const users = await jsonReq(`/users?email=${email}`)
        const user  = users.find(u => u.email === email && u.password === password)
        if (!user) throw new Error('Invalid credentials')
        if (user.status === 'suspended') throw new Error('Account suspended')
        return user
      }
      const res  = await fetch(`${GATEWAY}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Login failed')
      tokenStore.set(json.data.accessToken)
      return json.data.user
    },

    logout: async () => {
      if (USE_BACKEND) {
        try { await gatewayReq('/auth/logout', { method: 'POST' }) } catch (_) {}
      }
      tokenStore.clear()
    },
  },

  // ── USERS ───────────────────────────────────────────────────────────────────
  users: USE_BACKEND ? {
    list:   (p={}) => gatewayReq(`/api/users${qs(p)}`),
    get:    (id)   => gatewayReq(`/api/users/${id}`),
    create: (d)    => gatewayReq('/api/users',     { method:'POST',   body:d }),
    update: (id,d) => gatewayReq(`/api/users/${id}`,{ method:'PATCH',  body:d }),
    delete: (id)   => gatewayReq(`/api/users/${id}`,{ method:'DELETE'        }),
  } : {
    list:   (p={}) => jsonReq(`/users${qs(p)}`),
    get:    (id)   => jsonReq(`/users/${id}`),
    create: (d)    => jsonReq('/users',     { method:'POST',  body:d }),
    update: (id,d) => jsonReq(`/users/${id}`,{ method:'PATCH', body:d }),
    delete: (id)   => jsonReq(`/users/${id}`,{ method:'DELETE'      }),
  },

  // ── DEPARTMENTS ─────────────────────────────────────────────────────────────
  departments: USE_BACKEND ? {
    list:   ()     => gatewayReq('/api/departments'),
    get:    (id)   => gatewayReq(`/api/departments/${id}`),
    create: (d)    => gatewayReq('/api/departments',      { method:'POST',   body:d }),
    update: (id,d) => gatewayReq(`/api/departments/${id}`,{ method:'PATCH',  body:d }),
    delete: (id)   => gatewayReq(`/api/departments/${id}`,{ method:'DELETE'        }),
  } : {
    list:   ()     => jsonReq('/departments'),
    get:    (id)   => jsonReq(`/departments/${id}`),
    create: (d)    => jsonReq('/departments',      { method:'POST',  body:d }),
    update: (id,d) => jsonReq(`/departments/${id}`,{ method:'PATCH', body:d }),
    delete: (id)   => jsonReq(`/departments/${id}`,{ method:'DELETE'      }),
  },

  // ── CATEGORIES ──────────────────────────────────────────────────────────────
  categories: USE_BACKEND ? {
    list:   ()     => gatewayReq('/api/categories'),
    get:    (id)   => gatewayReq(`/api/categories/${id}`),
    create: (d)    => gatewayReq('/api/categories',      { method:'POST',   body:d }),
    update: (id,d) => gatewayReq(`/api/categories/${id}`,{ method:'PATCH',  body:d }),
    delete: (id)   => gatewayReq(`/api/categories/${id}`,{ method:'DELETE'        }),
  } : {
    list:   ()     => jsonReq('/categories'),
    get:    (id)   => jsonReq(`/categories/${id}`),
    create: (d)    => jsonReq('/categories',      { method:'POST',  body:d }),
    update: (id,d) => jsonReq(`/categories/${id}`,{ method:'PATCH', body:d }),
    delete: (id)   => jsonReq(`/categories/${id}`,{ method:'DELETE'      }),
  },

  // ── DOCUMENTS ───────────────────────────────────────────────────────────────
  documents: USE_BACKEND ? {
    list:        (p={}) => gatewayReq(`/api/documents${qs(p)}`),
    get:         (id)   => gatewayReq(`/api/documents/${id}`),
    create:      (d)    => gatewayReq('/api/documents',       { method:'POST',   body:d }),
    update:      (id,d) => gatewayReq(`/api/documents/${id}`, { method:'PATCH',  body:d }),
    delete:      (id)   => gatewayReq(`/api/documents/${id}`, { method:'DELETE'        }),
    downloadUrl: (id)   => gatewayReq(`/api/documents/${id}/download`),
  } : {
    list:        (p={}) => jsonReq(`/documents${qs(p)}`),
    get:         (id)   => jsonReq(`/documents/${id}`),
    create:      (d)    => jsonReq('/documents',       { method:'POST',  body:d }),
    update:      (id,d) => jsonReq(`/documents/${id}`, { method:'PATCH', body:d }),
    delete:      (id)   => jsonReq(`/documents/${id}`, { method:'DELETE'      }),
    downloadUrl: ()     => Promise.resolve({ downloadUrl:'#' }),
  },

  // ── VERSIONS ────────────────────────────────────────────────────────────────
  versions: USE_BACKEND ? {
    list:   (p={}) => gatewayReq(`/api/versions${qs(p)}`),
    create: (d)    => gatewayReq(`/api/versions?documentId=${d.documentId}`,{ method:'POST', body:d }),
  } : {
    list:   (p={}) => jsonReq(`/versions${qs(p)}`),
    create: (d)    => jsonReq('/versions', { method:'POST', body:d }),
  },

  // ── COMMENTS ────────────────────────────────────────────────────────────────
  comments: USE_BACKEND ? {
    list:   (p={})       => gatewayReq(`/api/comments${qs(p)}`),
    create: (d)          => gatewayReq('/api/comments', { method:'POST', body:d }),
    update: (id,d,docId) => gatewayReq(`/api/comments/${docId}/${id}`, { method:'PATCH',  body:d }),
    delete: (id,docId)   => gatewayReq(`/api/comments/${docId}/${id}`, { method:'DELETE'       }),
  } : {
    list:   (p={})   => jsonReq(`/comments${qs(p)}`),
    create: (d)      => jsonReq('/comments', { method:'POST',  body:d }),
    update: (id,d)   => jsonReq(`/comments/${id}`, { method:'PATCH', body:d }),
    delete: (id)     => jsonReq(`/comments/${id}`, { method:'DELETE'      }),
  },

  // ── AI SUMMARY ──────────────────────────────────────────────────────────────
  ai: {
    // Trigger on-demand AI summary for a document (calls Python AI service via Gateway)
    processDocument: (documentId, title, description) => {
      if (!USE_BACKEND) {
        return Promise.resolve({
          summary: `AI Summary: ${title}. ${description?.substring(0, 100) || ''}`,
          summaryFr: `Résumé IA: ${title}.`
        })
      }
      return gatewayReq('/api/ai/process', {
        method: 'POST',
        body: { documentId, title, description }
      })
    },

    // Direct summarise endpoint
    summarise: (text) => {
      if (!USE_BACKEND) return Promise.resolve({ summary: text.substring(0, 150) })
      return gatewayReq('/api/ai/summarise', { method:'POST', body:{ text } })
    },

    // Direct translate endpoint
    translate: (text, target = 'fr') => {
      if (!USE_BACKEND) return Promise.resolve({ translated: `[${target}] ${text}` })
      return gatewayReq('/api/ai/translate', { method:'POST', body:{ text, target } })
    },
  },

  // ── NOTIFICATIONS ────────────────────────────────────────────────────────────
  notifications: USE_BACKEND ? {
    list:   (p={}) => gatewayReq(`/api/notifications${qs(p)}`),
    update: (id,d) => gatewayReq(`/api/notifications/${id}`,{ method:'PATCH', body:d }),
  } : {
    list:   (p={}) => jsonReq(`/notifications${qs(p)}`),
    update: (id,d) => jsonReq(`/notifications/${id}`,{ method:'PATCH', body:d }),
  },

  // ── AUDIT LOG ────────────────────────────────────────────────────────────────
  audit: {
    list:       (p={}) => USE_BACKEND
      ? gatewayReq(`/api/events/audit${qs(p)}`)
      : jsonReq(`/activityLog${qs(p)}`),
    byDocument: (id)   => USE_BACKEND
      ? gatewayReq(`/api/events/audit/document/${id}`)
      : jsonReq(`/activityLog?resourceId=${id}`),
  },

  // ── ACTIVITY LOG (json-server compat alias) ──────────────────────────────────
  activityLog: {
    list:   (p={}) => USE_BACKEND
      ? gatewayReq(`/api/events/audit${qs(p)}`)
      : jsonReq(`/activityLog${qs(p)}`),
    create: (d)    => USE_BACKEND
      ? Promise.resolve(d)
      : jsonReq('/activityLog', { method:'POST', body:d }),
  },
}
