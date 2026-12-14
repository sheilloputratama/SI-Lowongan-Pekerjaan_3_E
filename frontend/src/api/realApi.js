// Mode REAL: memanggil backend lewat REST API.

const BASE = import.meta.env.VITE_API_URL;
const TOKEN = "lk_token";

async function http(path, { method = "GET", body, form } = {}) {
  const headers = {};
  const token = localStorage.getItem(TOKEN);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Terjadi kesalahan pada server");
  return data;
}
const qs = (o = {}) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined && v !== null)).toString();
const fileForm = (file) => { const f = new FormData(); f.append("file", file); return f; };
const saveSession = (s) => { localStorage.setItem(TOKEN, s.token); return s; };

export const realApi = {
  health: () => http("/health").catch(() => null),
  register: async (p) => saveSession(await http("/auth/register", { method: "POST", body: p })),
  login: async (p) => saveSession(await http("/auth/login", { method: "POST", body: p })),
  me: () => http("/auth/me").catch(() => null),
  logout: () => localStorage.removeItem(TOKEN),
  changePassword: (p) => http("/auth/password", { method: "PUT", body: p }),
  getProfile: () => http("/profile"),
  updateProfile: (p) => http("/profile", { method: "PUT", body: p }),

  listCvs: () => http("/cvs"),
  uploadCv: (file) => http("/cvs", { method: "POST", form: fileForm(file) }),
  deleteCv: (id) => http(`/cvs/${id}`, { method: "DELETE" }),
  downloadCv: async (id, fallbackName = "CV.pdf") => {
    const token = localStorage.getItem(TOKEN);
    const res = await fetch(`${BASE}/cvs/${id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || "Gagal mengunduh berkas CV");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  searchJobs: (f) => http(`/jobs?${qs(f)}`),
  getJob: (id) => http(`/jobs/${id}`),

  listBookmarks: () => http("/bookmarks"),
  addBookmark: (jobId) => http(`/bookmarks/${jobId}`, { method: "POST" }),
  removeBookmark: (jobId) => http(`/bookmarks/${jobId}`, { method: "DELETE" }),

  myJobs: () => http("/company/jobs"),
  getMyJob: (id) => http(`/company/jobs/${id}`),
  createJob: (p) => http("/company/jobs", { method: "POST", body: p }),
  updateJob: (id, p) => http(`/company/jobs/${id}`, { method: "PUT", body: p }),
  deleteJob: (id) => http(`/company/jobs/${id}`, { method: "DELETE" }),

  apply: (jobId, p) => http(`/jobs/${jobId}/apply`, { method: "POST", body: p }),
  myApplications: () => http("/applications/me"),
  jobApplicants: (jobId) => http(`/company/jobs/${jobId}/applicants`),
  updateStatus: (appId, status) => http(`/applications/${appId}/status`, { method: "PATCH", body: { status } }),

  listNotifications: () => http("/notifications"),
  markNotificationsRead: (id) => http("/notifications/read", { method: "PATCH", body: id ? { id } : {} }),

  scanPoster: (file) => http("/poster/scan", { method: "POST", form: fileForm(file) }),
  confirmScan: (scanId, fields) => http(`/poster/scans/${scanId}/confirm`, { method: "POST", body: fields }),
  listScans: () => http("/poster/scans"),
  deleteScan: (id) => http(`/poster/scans/${id}`, { method: "DELETE" }),
};
